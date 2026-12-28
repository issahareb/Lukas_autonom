// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import {fixtureReview,withReview} from "./reviewed-connector.mjs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { withPostgres, runInFixture, privateUrl } from "./postgres.mjs";
const config = {
  version: 1,
  server: "grocer",
  url: "https://shop.example.invalid/mcp",
  merchant: "store-17",
  account: "buyer-1",
  tool: "order",
  statusTool: "get_order_status",
};
const order = { sku: "juice", quantity: 12, unit: "bottle", amountMinor: 1560, currency: "EUR", memo: "desk" };
if (!process.argv[2]) {
  await withPostgres(async (_db, url) =>
    console.log(
      runInFixture(url, ["--import", "tsx", fileURLToPath(import.meta.url), "worker"], {
        flags: { LUKAS_PURCHASE_ADAPTER: JSON.stringify(config) },
      })
        .trim()
        .split("\n")
        .at(-1),
    ),
  );
} else {
  privateUrl(process.env.DATABASE_URL);
  const { pool } = await import("@workspace/db");
  const { checkPolicy: policyGate } = await import("../../src/lib/policy.ts");
  const connectorFixture = fixtureReview("grocer", "order");
  const checkPolicy = withReview(policyGate, connectorFixture);
  const { mitAktionsbuch: dispatch } = await import("../../src/lib/action-ledger.ts");
  const { submitOrder, checkOutcome } = await import("../../src/lib/order-resolution.ts");
  const q = (sql, args) => pool.query(sql, args);
  const tool = "mcp__grocer__order",
    effects = new Map(),
    posts = [],
    lookups = [];
  const request = (id) => checkPolicy(tool, { ...order, sku: order.sku + id }, id);
  const approve = async (id) => {
    const draft = await request(id);
    assert.ok(!draft.allow && draft.approvalId, "Expected an exact purchase proposal");
    await q("UPDATE lukas_approvals SET status='allowed', decided_at=now() WHERE id=$1", [draft.approvalId]);
    const decision = await request(id);
    assert.ok(decision.allow && decision.authorization);
    return decision.authorization;
  };
  const submit = async (id, disconnect, auth = undefined) => {
    let action;
    const grant = auth ?? (await approve(id));
    const result = await dispatch(
      tool,
      { ...order, sku: order.sku + id },
      id,
      async (ref) => {
        action = ref.actionId;
        return submitOrder(ref, async (channel, name, args) => {
          assert.equal(channel.url, config.url);
          assert.equal(name, "order");
          posts.push(args);
          assert.equal(args.memo, "desk");
          if (disconnect === "before") throw Error("ETIMEDOUT");
          assert.ok(!effects.has(args.providerKey), "Duplicate provider effect");
          const proof = { ...args, status: "applied", reference: "PO-" + id, final: true, observedAt: Date.now() };
          effects.set(args.providerKey, proof);
          if (disconnect === "after") throw Error("ETIMEDOUT");
          return proof;
        });
      },
      undefined,
      grant,
    );
    return { action, result };
  };
  const lookup = async (channel, name, args) => {
    assert.deepEqual(channel, config);
    assert.equal(name, "get_order_status", "A status check can never issue the write tool");
    lookups.push(args);
    const previous = posts.find((p) => p.attemptId === args.attemptId);
    return effects.get(args.providerKey) ?? { ...previous, status: "absent", final: true, observedAt: Date.now() };
  };
  const read = async (id) =>
    (
      await q(
        "SELECT a.status,t.outcome,t.lookups,t.proof_ref,t.ordinal,t.intent_id,t.id FROM lukas_action_attempts t JOIN lukas_aktionen a ON a.id=t.action_id WHERE t.action_id=$1",
        [id],
      )
    ).rows[0];
  try {
    await q("INSERT INTO lukas_conversations(id,title) SELECT n,'fixture' FROM generate_series(1,10)n");
    const first = await submit(1, "after");
    assert.equal((await read(first.action)).status, "unklar");
    const claims = await Promise.all(Array.from({ length: 10 }, () => checkOutcome(first.action, lookup)));
    assert.equal(lookups.length, 1);
    assert.ok(claims.some((c) => c.status === "applied"));
    assert.equal((await read(first.action)).status, "erfolgreich");
    assert.equal((await read(first.action)).proof_ref, "PO-1");
    await checkOutcome(first.action, lookup);
    assert.equal(lookups.length, 1, "Final proof never results in a second poll");
    const oldAuth = await approve(2);
    const second = await submit(2, "before", oldAuth);
    assert.equal((await checkOutcome(second.action, lookup)).status, "absent");
    assert.equal(effects.size, 1);
    assert.equal(posts.length, 2, "A status poll cannot cause a retry");
    await submit(2, null, oldAuth);
    assert.equal(posts.length, 2, "The consumed approval cannot retry even after definitive absence");
    const third = await submit(2, null);
    assert.equal(posts.length, 3);
    assert.equal(posts[1].providerKey, posts[2].providerKey);
    assert.equal(posts[1].intentId, posts[2].intentId);
    assert.notEqual(posts[1].attemptId, posts[2].attemptId);
    assert.equal((await read(third.action)).ordinal, 2);
    assert.equal((await read(third.action)).status, "erfolgreich");
    assert.equal(effects.size, 2);

    const disputed = await submit(3, "after");
    const different = await checkOutcome(disputed.action, async (...args) => ({
      ...(await lookup(...args)),
      currency: "USD",
    }));
    assert.equal(different.status, "disputed");
    assert.equal((await read(disputed.action)).status, "unklar");
    assert.equal((await request(3)).allow, false);
    await checkOutcome(disputed.action, lookup);
    assert.equal((await read(disputed.action)).outcome, "disputed", "A conflict requires a human");
    const stale = await submit(4, "before");
    for (let i = 0; i < 5; i++)
      await checkOutcome(stale.action, async (...args) => ({ ...(await lookup(...args)), observedAt: 1 }));
    assert.equal((await read(stale.action)).outcome, "manual");
    assert.equal((await read(stale.action)).lookups, 3);
    assert.equal((await read(stale.action)).status, "unklar");
    const changed = await submit(5, "after");
    process.env.LUKAS_PURCHASE_ADAPTER = JSON.stringify({ ...config, merchant: "new-merchant" });
    let leaks = 0;
    await checkOutcome(changed.action, async () => {
      leaks++;
    });
    assert.equal(leaks, 0, "A different merchant must not see the original query");
    assert.equal((await read(changed.action)).status, "unklar");
    process.env.LUKAS_PURCHASE_ADAPTER = JSON.stringify(config);
    const raced = await submit(6, "after");
    let signal, release;
    const acquired = new Promise((r) => {
        signal = r;
      }),
      wait = new Promise((r) => {
        release = r;
      });
    const old = checkOutcome(raced.action, async (...args) => {
      signal();
      await wait;
      return { ...(await lookup(...args)), status: "absent", reference: undefined };
    });
    await acquired;
    await q("UPDATE lukas_action_attempts SET lease_until=now()-interval '1 second' WHERE action_id=$1", [
      raced.action,
    ]);
    assert.equal((await checkOutcome(raced.action, lookup)).status, "applied");
    release();
    assert.equal((await old).status, "superseded");
    assert.equal((await read(raced.action)).outcome, "applied");
    assert.equal(effects.size, 5);
    const auth = await approve(7);
    let invocations = 0;
    await dispatch(
      tool,
      { ...order, sku: order.sku + 7 },
      7,
      async (ref) => {
        const callback = async () => {
          invocations++;
          throw Error("Lost response");
        };
        const tries = await Promise.allSettled([submitOrder(ref, callback), submitOrder(ref, callback)]);
        return tries.find((t) => t.status === "fulfilled").value;
      },
      undefined,
      auth,
    );
    assert.equal(invocations, 1, "The same reserved attempt cannot post twice");
    const changedAuth = await approve(8);
    await dispatch(
      tool,
      { ...order, sku: order.sku + 8 },
      8,
      async (ref) => {
        await q(
          "UPDATE lukas_approvals SET arguments_preview=replace(arguments_preview,'juice8','banana8') WHERE id=$1",
          [changedAuth.approvalId],
        );
        return submitOrder(ref, async () => {
          invocations++;
        });
      },
      undefined,
      changedAuth,
    ).catch(() => {});
    assert.equal(invocations, 1, "The exact approved payload must still match at handoff");
    const pending = await submit(9, "after");
    await q(
      "UPDATE lukas_approvals SET arguments_preview=replace(arguments_preview,'juice9','banana9') WHERE conversation_id=9",
    );
    await checkOutcome(pending.action, async () => {
      invocations++;
    });
    assert.equal(invocations, 1, "Changed facts must prevent a lookup as well");
    const review = (await q("SELECT arguments_preview FROM lukas_approvals WHERE conversation_id=9")).rows[0]
      .arguments_preview;
    for (const visible of [config.url, config.account, config.merchant]) assert.ok(review.includes(visible));
    console.log(
      "PASS pre/post acceptance, one exact reauthorization, idempotency, lookup race, stale and conflicting proof, account change and fencing",
    );
  } finally {
    await pool.end();
  }
}

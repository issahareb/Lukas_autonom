// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import {fixtureReview,withReview} from "./reviewed-connector.mjs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { withPostgres, runInFixture, privateUrl } from "./postgres.mjs";

if (process.argv[2] !== "worker") {
  const zones=process.argv.includes("--zones") ? ["UTC","Europe/Berlin","America/New_York"] : [null];
  for (const zone of zones) {
    await withPostgres(async (db,url) => {
      if(zone) {
        const name=privateUrl(url).pathname.slice(1);
        await db.query(`ALTER DATABASE "${name}" SET timezone TO '${zone}'`);
      }
      console.log(zone ?? "default", runInFixture(url,
        ["--import","tsx",fileURLToPath(import.meta.url),"worker"]).trim().split("\n").at(-1));
    });
  }
} else {
  privateUrl(process.env.DATABASE_URL);
  const { pool } = await import("@workspace/db");
  const { checkPolicy: policyGate, setMcpRiskTiers, riskFor } = await import("../../src/lib/policy.ts");
  const connectorFixture = fixtureReview("shop", "place_order");
  const checkPolicy = withReview(policyGate, connectorFixture);
  const { mitAktionsbuch: dispatch, klaereAktion: review } = await import("../../src/lib/action-ledger.ts");
  const q = (sql, args) => pool.query(sql, args);
  const tool = "mcp__shop__place_order",
    input = { sku: "juice", qty: 12, memo: "Order A" };
  const request = (payload = input, id = 1, message) => checkPolicy(tool, payload, id, message);
  const approve = async (payload = input, id = 1) => {
    const draft = await request(payload, id);
    assert.ok(!draft.allow && draft.approvalId);
    await q("UPDATE lukas_approvals SET status='allowed', decided_at=now() WHERE id=$1", [draft.approvalId]);
    const decision = await request(payload, id);
    assert.ok(decision.allow && decision.authorization);
    return decision.authorization;
  };
  let effects = 0;
  const perform = (auth, payload = input, id = 1, timeout = false) =>
    dispatch(
      tool,
      payload,
      id,
      async () => {
        effects++;
        if (timeout) throw Error("ETIMEDOUT");
        return "accepted";
      },
      undefined,
      auth,
    );
  try {
    await q("INSERT INTO lukas_conversations(id,title) VALUES(1,'one'),(2,'two')");
    setMcpRiskTiers([{ slug: "shop", riskTier: "R1" }]);
    assert.equal(
      riskFor(tool, input, 1),
      "R3",
      "Purchases must require single-use approval regardless of server default",
    );
    assert.equal(riskFor("mcp_call", { server: "shop", tool: "order", args: input }, 1), "R3");
    assert.equal(riskFor("mcp__shop__list_orders", {}, 1), "R1");
    assert.equal((await checkPolicy(tool, input)).allow, false);
    const draft = await request();
    assert.equal((await request(input, 1, "ja")).allow, false);
    assert.equal(
      (await q("SELECT count(*)::int AS n FROM lukas_action_intents WHERE approval_id=$1", [draft.approvalId]))
        .rows[0].n,
      1,
    );
    const auth = await approve();
    for (const bad of [
      { ...input, memo: "edited" },
      { ...input, qty: 13 },
      { ...input, intent_id: "invented" },
    ])
      await perform(auth, bad);
    await perform(auth, input, 2);
    await perform(undefined);
    assert.equal(effects, 0, "Only the exact approved content, actor and task can dispatch");
    await assert.rejects(perform(auth, input, 1, true), /ETIMEDOUT/);
    const row = (
      await q(
        "SELECT i.*, t.id attempt_id, t.action_id FROM lukas_action_intents i JOIN lukas_action_attempts t ON t.intent_id=i.id",
      )
    ).rows[0];
    assert.equal(new Set([row.id, row.attempt_id, row.provider_key]).size, 3);
    assert.ok(row.id && row.attempt_id && row.provider_key);
    await perform(auth);
    const notes = { ...input, memo: "Order A again" };
    const larger = { ...input, qty: 15 };
    for (const payload of [notes, larger]) {
      const proposed = await request(payload);
      assert.ok(!proposed.allow && !proposed.approvalId, "No replacement approval before reviewing exposure");
    }
    assert.equal(effects, 1);
    assert.equal(await review(row.action_id), true);
    await perform(auth);
    assert.equal(effects, 1, "Review cannot revive old authority");
    const updated = await approve(larger);
    await Promise.all(Array.from({ length: 8 }, () => perform(updated, larger)));
    assert.equal(effects, 2);
    await perform(await approve(larger), larger);
    assert.equal(effects, 3, "A deliberate new order remains possible");
    const revisions = (
      await q(
        "SELECT i.id, i.revision_of, i.provider_key FROM lukas_action_intents i JOIN lukas_action_attempts t ON t.intent_id=i.id ORDER BY t.action_id",
      )
    ).rows;
    assert.equal(revisions.length, 3);
    assert.equal(revisions[1].revision_of, row.id);
    assert.equal(revisions[2].revision_of, null);
    assert.equal(new Set(revisions.map((i) => i.provider_key)).size, 3);
    const expired = await approve(input);
    await q("UPDATE lukas_approvals SET expires_at=now()-interval '1 minute'");
    await perform(expired);
    assert.equal(effects, 3);
    console.log(
      "PASS exact immutable purchase approvals, scoped attempts, expired and modified grants, unresolved holds, revision and intentional reorder",
    );
  } finally {
    await pool.end();
  }
}

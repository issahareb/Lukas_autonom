// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import {fixtureReview,withReview} from "./reviewed-connector.mjs";
// Real process exits and a separate synthetic seller. No app process gets
// a private signing key, network access or real merchant credentials.
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { CompactSign } from "jose";
import { privateUrl, withPostgres } from "./postgres.mjs";
import { isolate } from "./local-only.mjs";

const worker = fileURLToPath(import.meta.url);
const fixture = {
  server: "grocer",
  url: "https://shop.example.invalid/mcp",
  merchant: "store-17",
  account: "buyer-1",
  version: 2,
  tool: "order",
  statusTool: "get_order_status",
};

// An independent serializer for the profile's object, string, integer and boolean values.
function encode(value) {
  return JSON.stringify(value, (_field, v) =>
    v && typeof v === "object"
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  );
}

async function instance() {
  const url = privateUrl(process.env.DATABASE_URL);
  const contract = process.env.LUKAS_PURCHASE_ADAPTER;
  isolate();
  Object.assign(process.env, {
    DATABASE_URL: url.href,
    NODE_ENV: "production",
    LUKAS_PURCHASE_ADAPTER: contract,
  });
  const id = Number(process.argv[3]);
  const { pool } = await import("@workspace/db");
  const { submitOrder, checkOutcome } = await import("../../src/lib/order-resolution.ts");
  const { mitAktionsbuch: dispatch, markiereVerwaisteAktionen: drain } =
    await import("../../src/lib/action-ledger.ts");
  const invoke = async (_contract, operation, body) => {
    const pending = once(process, "message");
    process.send({ operation, body });
    return (await pending)[0];
  };
  try {
    if (process.argv[2] === "dispatch") {
      const { checkPolicy: policyGate } = await import("../../src/lib/policy.ts");
      const connectorFixture = fixtureReview("grocer", "order");
      const checkPolicy = withReview(policyGate, connectorFixture);
      const tool = "mcp__grocer__order",
        basket = { sku: "juice" + id, quantity: 3, unit: "litre", amountMinor: 400, currency: "EUR" };
      await pool.query("INSERT INTO lukas_conversations(id,title) VALUES($1,'example')", [id]);
      const offer = await checkPolicy(tool, basket, id);
      const review = await pool.query(
        "UPDATE lukas_approvals SET status='allowed',decided_at=now() WHERE id=$1",
        [offer.approvalId],
      );
      assert.equal(review.rowCount, 1);
      const grant = await checkPolicy(tool, basket, id);
      await dispatch(
        tool,
        basket,
        id,
        async (ref) => {
          const reply = await submitOrder(ref, invoke);
          assert.equal(JSON.parse(reply).status, "applied");
          await invoke(null, "stored", {});
          throw Error("The supervisor must stop us before local completion");
        },
        undefined,
        grant.authorization,
      );
      throw Error("Unexpected completion");
    }
    await drain();
    const row = (await pool.query("SELECT id,status FROM lukas_aktionen WHERE unterhaltung=$1", [id]))
      .rows[0];
    if (row.status === "unklar") {
      const result = await checkOutcome(row.id, invoke);
      assert.equal(result.status, process.argv[2] === "leased" ? "unavailable" : "applied");
    } else assert.equal(row.status, "erfolgreich");
    await drain();
  } finally {
    await pool.end();
  }
}

if (process.argv[2]) {
  await instance();
} else
  await withPostgres(async (db, url) => {
    const seller = generateKeyPairSync("ed25519");
    const receiptKey = { kid: "test-key", audience: "demo", x: seller.publicKey.export({ format: "jwk" }).x };
    const contract = JSON.stringify({ ...fixture, receiptKey });
    const effects = new Map(),
      nonces = new Set();
    let writes = 0,
      reads = 0,
      exits = 0;
    async function run(id, phase, interrupt) {
      const child = fork(worker, [phase, String(id)], {
        execArgv: ["--import", "tsx"],
        silent: true,
        env: {
          PATH: process.env.PATH,
          TMPDIR: process.env.TMPDIR,
          TSX_DISABLE_CACHE: "1",
          DATABASE_URL: url,
          LUKAS_PURCHASE_ADAPTER: contract,
        },
      });
      let failure,
        stopped = false;
      const closed = once(child, "close");
      const timer = setTimeout(() => {
        failure = Error("Order worker timeout");
        child.kill("SIGKILL");
      }, 45000);
      child.stdout.resume();
      child.stderr.resume();
      child.on("message", async ({ operation, body }) => {
        try {
          if (operation !== "stored") {
            const { receiptChallenge: challenge, ...facts } = body;
            assert.equal(challenge.operation, operation);
            assert.equal(challenge.audience, receiptKey.audience);
            assert.ok(!nonces.has(challenge.nonce));
            nonces.add(challenge.nonce);
            if (operation === "order") {
              writes++;
              assert.equal(phase, "dispatch");
              assert.ok(!effects.has(facts.providerKey), "A purchase was sent twice");
              effects.set(facts.providerKey, facts);
            } else {
              reads++;
              assert.equal(operation, "get_order_status");
              assert.deepEqual(effects.get(facts.providerKey), facts);
            }
            if (operation !== interrupt) {
              const result = {
                ...facts,
                status: "applied",
                final: true,
                observedAt: Date.now(),
                reference: "PO-" + id,
              };
              const signedReceipt = await new CompactSign(Buffer.from(encode({ challenge, result })))
                .setProtectedHeader({ alg: "Ed25519", kid: receiptKey.kid, typ: "lukas-order+jws" })
                .sign(seller.privateKey);
              child.send({ signedReceipt });
              return;
            }
          }
          assert.equal(operation, interrupt);
          stopped = true;
          child.kill("SIGKILL");
        } catch (error) {
          failure = error;
          child.kill("SIGKILL");
        }
      });
      let result;
      try {
        result = await closed;
      } finally {
        clearTimeout(timer);
      }
      if (failure) throw failure;
      if (interrupt) {
        assert.ok(stopped);
        assert.deepEqual(result, [null, "SIGKILL"]);
        exits++;
      } else assert.deepEqual(result, [0, null]);
    }

    const latest = async (id) =>
      (
        await db.query(
          `SELECT w.status,t.outcome,t.proof_ref,t.signed_receipt,t.lookups
    FROM lukas_aktionen w JOIN lukas_action_attempts t ON t.action_id=w.id WHERE w.unterhaltung=$1`,
          [id],
        )
      ).rows[0];
    const check = async (id, count) => {
      const row = await latest(id);
      assert.equal(row.lookups, count);
      assert.equal(row.status, "erfolgreich");
      assert.equal(row.proof_ref, "PO-" + id);
      assert.equal(row.outcome, "applied");
      assert.ok(row.signed_receipt.signedReceipt);
    };
    await run(1, "dispatch", "order");
    assert.equal((await latest(1)).outcome, "pending");
    await run(1, "recover");
    await check(1, 1);
    await run(2, "dispatch", "stored");
    assert.equal((await latest(2)).status, "reserviert");
    assert.ok((await latest(2)).signed_receipt.signedReceipt);
    await run(2, "recover");
    await check(2, 0);
    await run(3, "dispatch", "order");
    await run(3, "recover", "get_order_status");
    await run(3, "leased");
    assert.equal((await latest(3)).lookups, 1);
    // Only the test advances this one lease after the real worker exit.
    await db.query(
      "UPDATE lukas_action_attempts SET lease_until=now()-interval '1 second' WHERE outcome='pending'",
    );
    await run(3, "recover");
    await run(3, "recover");
    await check(3, 2);
    assert.deepEqual([writes, effects.size, reads, exits], [3, 3, 3, 4]);
    console.log(
      "PASS separate seller key, 4 process deaths, 3 authorized orders, 3 effects, 3 status reads, no repeated write",
    );
  });

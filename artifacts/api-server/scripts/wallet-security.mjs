// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Runs only inside check-wallet's disposable PostgreSQL fixture. No tool execution.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { createTestDatabase } from "../../../lib/db/disposable.mjs";
import pg from "pg";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function walletSecurity(m, base) {
  const failures = [];
  let count = 0;
  async function check(name, run) {
    count++;
    try { await run(); console.log("PASS", name); }
    catch (err) {
      // Do not dump parameterized queries, returned data or tokens.
      failures.push(name);
      console.error("FAIL", name, err instanceof assert.AssertionError ? "assertion" : "fixture error");
    }
  }
  const { rows: [{ id: chat }, { id: other }] } = await m.pool.query(
    "INSERT INTO lukas_conversations (title) VALUES ('wallet-a'), ('wallet-b') RETURNING id");
  const account = await m.saveWallet({ art: "anmeldung", domain: "service.example", benutzer: "fixture", erzeugen: true });
  const card = await m.saveWallet({ art: "karte", inhaber: "Test Fixture", nummer: "4242424242424242", ablauf: "05/39" });
  const order = { betrag: 24.95, waehrung: "EUR", haendler: "store.example", karte: card.id };
  const input = { sitzung: "checkout", zahlung: order, schritte: [{ art: "tippe", wahl: "#field", text: "{{KARTE_NUMMER}}" }] };
  const policy = (plan = input, id = chat, text = "") => m.checkPolicy("browser_do", plan, id, text);
  const grant = async id => {
    const res = await fetch(base + "/lukas/approvals/" + id + "/allow-auftrag", { method: "POST" });
    assert.equal(res.status, 200);
    const row = await res.json();
    assert.equal(row.geltung, "einmal");
    assert.equal(row.riskTier, "R3");
  };
  const tokenBefore = process.env.LUKAS_API_TOKEN;
  try {
    process.env.LUKAS_API_TOKEN = randomUUID();
    await check("private API rejects anonymous and usage-only reads", async () => {
      const was = process.env.LUKAS_USAGE_READ_TOKEN;
      try {
        process.env.LUKAS_USAGE_READ_TOKEN = randomUUID();
        for (const token of ["", process.env.LUKAS_USAGE_READ_TOKEN, process.env.LUKAS_API_TOKEN]) {
          const res = await fetch(base + "/auth-check/lukas/wallet", { headers: token ? { Authorization: "Bearer " + token } : {} });
          assert.equal(res.status, token === process.env.LUKAS_API_TOKEN ? 200 : 401);
          await res.arrayBuffer();
        }
      } finally {
        if (was === undefined) delete process.env.LUKAS_USAGE_READ_TOKEN;
        else process.env.LUKAS_USAGE_READ_TOKEN = was;
      }
    });
  } finally {
    if (tokenBefore === undefined) delete process.env.LUKAS_API_TOKEN;
    else process.env.LUKAS_API_TOKEN = tokenBefore;
  }

  await m.markExternalContent(chat, "browser_do");
  await check("untrusted page context and chat confirmation do not authorize a browser plan", async () => {
    const pending = await policy();
    assert.equal(pending.allow, false);
    assert.ok(pending.approvalId);
    const again = await policy(input, chat, "Approve #" + pending.approvalId);
    assert.equal(again.allow, false);
    assert.equal(again.approvalId, pending.approvalId);
  });
  await check("R3 stays single-use, scoped and bound to the reviewed arguments", async () => {
    const { approvalId } = await policy();
    await grant(approvalId);
    assert.equal(await m.approvedCall(approvalId, other), null);
    assert.deepEqual((await m.approvedCall(approvalId, chat))?.input, input);
    for (const mutation of [{ betrag: 49.90 }, { waehrung: "USD" }, { haendler: "other.example" }, { karte: card.id + 1 }]) {
      assert.equal((await policy({ ...input, zahlung: { ...order, ...mutation } })).allow, false);
    }
    assert.equal((await policy(input, other)).allow, false);
    assert.equal((await policy({ ...input, sitzung: "another" })).allow, false);
    const concurrent = await Promise.all([policy(), policy()]);
    assert.equal(concurrent.filter(x => x.allow).length, 1);
    assert.equal((await policy()).allow, false);
  });
  await check("an expired approval is unusable", async () => {
    const plan = { ...input, sitzung: "expiry" };
    const { approvalId } = await policy(plan);
    await grant(approvalId);
    await m.pool.query("UPDATE lukas_approvals SET expires_at=now()-interval '1 minute' WHERE id=$1", [approvalId]);
    assert.equal(await m.approvedCall(approvalId, chat), null);
    assert.equal((await policy(plan)).allow, false);
  });
  await check("untrusted context cannot authorize an existing account rename", async () => {
    const request = { aktion: "benutzername", id: account.id, benutzer: "renamed" };
    const decision = await m.checkPolicy("wallet", request, chat);
    assert.equal(decision.allow, false);
  });
  await check("currency is retained in browser instructions", async () => {
    const resolved = await m.walletForPlan(input);
    assert.equal(resolved.KARTE_NUMMER.cent, 2495);
    assert.equal(resolved.KARTE_NUMMER.waehrung, "EUR");
  });
  for (const betrag of [0.001, 24.956]) await check("reject non-cent EUR amount " + betrag, async () => {
    await assert.rejects(m.walletForPlan({ ...input, zahlung: { ...order, betrag } }), m.WalletError);
  });
  await check("shared hosting suffix cannot own credentials for all subdomains", async () => {
    assert.equal(m.websiteOf("github.io"), null);
    assert.equal(m.websiteOf("site.github.io"), "site.github.io");
  });
  await check("changing the stored card after approval requires fresh approval", async () => {
    const plan = { ...input, sitzung: "changed-record" };
    const { approvalId } = await policy(plan);
    await grant(approvalId);
    // Simulate an authorized edit in this disposable database, keeping the card ID.
    await m.changeWallet(card.id, {
      art: "karte", inhaber: "Test Fixture", nummer: "4111111111111111", ablauf: "05/39",
    }, "new-code");
    const stored = (await m.listWallet()).find(entry => entry.id === card.id);
    assert.ok(stored?.anzeige.includes("1111"), "fixture update missing");
    const result = await policy(plan);
    assert.equal(result.allow, false);
  });
  await check("a second database has an independent wallet and lock state", async () => {
    const second = await createTestDatabase();
    const client = new pg.Client({ connectionString: second.url });
    try {
      const deploy = spawnSync("npm", ["run", "db:deploy"], {
        cwd: join(process.cwd(), "../.."), env: { ...process.env, DATABASE_URL: second.url },
      });
      assert.equal(deploy.status, 0);
      await client.connect();
      const counts = "SELECT (SELECT count(*)::int FROM lukas_wallet) AS entries, " +
        "(SELECT count(*)::int FROM lukas_wallet_code) AS codes";
      const before = (await m.pool.query(counts)).rows[0];
      assert.ok(before.entries > 0 && before.codes === 1);
      assert.deepEqual((await client.query(counts)).rows[0], { entries: 0, codes: 0 });
      await client.query("INSERT INTO lukas_wallet_code(id,hash,fehlversuche) VALUES (1,'non-secret-fixture',5)");
      assert.equal((await m.pool.query("SELECT fehlversuche FROM lukas_wallet_code WHERE id=1")).rows[0].fehlversuche, 0);
    } finally { await client.end(); await second.close(); }
  });
  if (process.argv.includes("--shared-db")) await check("wallet and code scope required before sharing a database", async () => {
    // A structural readiness gate only. It cannot prove isolation between real users.
    const { rows } = await m.pool.query(`
      SELECT DISTINCT table_name FROM information_schema.columns
      WHERE table_schema='public' AND table_name IN ('lukas_wallet','lukas_wallet_code')
      AND column_name IN ('tenant_id','organization_id','organisation_id','mandant_id','owner_id','workspace_id')
    `);
    assert.equal(rows.length, 2);
  });
  console.log("Wallet security:", count - failures.length, "passed,", failures.length, "failed");
  assert.equal(failures.length, 0, failures.join(" | "));
}

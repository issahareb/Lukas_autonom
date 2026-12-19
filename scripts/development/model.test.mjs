// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Real model-client, real debit ledger, loopback HTTP fixture with fixed answers.
import { test } from "node:test";
import { once } from "node:events";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import pg from "pg";
import { modelDraft } from "../../lib/lukas-core/src/development/policy.ts";
import { policy, sample } from "./fixture.mjs";

test("the approved model is called only after an atomic debit, with no tool access, ambient secrets, automatic retries or higher prices", async (t) => {
  const url = new URL(process.env.DATABASE_URL);
  assert(
    ["postgres:", "postgresql:"].includes(url.protocol) && url.hostname === "127.0.0.1" && !url.search && !url.hash,
    "Only disposable loopback PostgreSQL is supported",
  );
  const schema = "lab_debit_" + randomUUID().replaceAll("-", "");
  const admin = new pg.Client({ connectionString: url.href });
  await admin.connect();
  await admin.query("CREATE SCHEMA " + schema);
  url.searchParams.set("options", "-c search_path=" + schema);
  process.env.DATABASE_URL = url.href;
  delete process.env.LUKAS_SPEND_ACCOUNT;
  delete process.env.LUKAS_LOCAL_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  process.env.LUKAS_LAB_SPEND_ACCOUNT = policy.account;
  process.env.NODE_ENV = "production";
  const { pool } = await import("@workspace/db");
  t.after(async () => {
    await pool.end();
    await admin.query("DROP SCHEMA " + schema + " CASCADE");
    await admin.end();
  });
  const q = (sql) => pool.query(sql);
  assert.equal((await q("SELECT current_schema()")).rows[0].current_schema, schema);
  await q(await readFile(new URL("../../lib/lukas-core/spend.sql", import.meta.url), "utf8"));
  await q(await readFile(new URL("../../lib/db/migrations/0007_heavy_hulk.sql", import.meta.url), "utf8"));
  await q(
    "ALTER TABLE lukas_verbrauch_aufrufe ADD COLUMN nachweis jsonb; ALTER TABLE lukas_verbrauch_auftraege ADD COLUMN messung jsonb",
  );
  await q(
    "INSERT INTO lukas_spend_accounts(id,limit_microusd,expires_at,active) VALUES('lab',20000,now()+interval '1 day',true)",
  );
  await q("INSERT INTO lukas_spend_routes VALUES('lab','local','fixture',4096,10000)");
  const calls = [];
  const server = createServer(async (req, res) => {
    const pieces = [];
    for await (const chunk of req) pieces.push(chunk);
    const rows = (await q("SELECT reserved_microusd FROM lukas_spend_accounts")).rows;
    calls.push({
      url: req.url,
      auth: req.headers.authorization,
      body: JSON.parse(Buffer.concat(pieces)),
      debit: Number(rows[0].reserved_microusd),
    });
    if (calls.length > 1) {
      res.writeHead(503);
      res.end("simulated failure");
      return;
    }
    res.setHeader("content-type", "application/json");
    res.end(
      JSON.stringify({
        id: "fixture",
        model: "fixture",
        usage: { prompt_tokens: 120, completion_tokens: 64 },
        choices: [{ finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(sample) } }],
      }),
    );
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const base = "http://127.0.0.1:" + server.address().port + "/v1";
  process.env.LUKAS_LOCAL_BASE_URL = base;
  process.env.LUKAS_ROUTE_POLICY = JSON.stringify({ enterprise: [["local:fixture", base]] });
  const submit = modelDraft(policy, "enterprise");
  const receipts = [];
  const request = () =>
    submit(
      { brief: "Synthetic coffee shop", check: "Coffee", feedback: "" },
      undefined,
      AbortSignal.timeout(6000),
      10000,
      (result) => receipts.push(result),
    );
  assert.deepEqual(JSON.parse(await request()), sample);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "/v1/chat/completions");
  assert.equal(calls[0].auth, undefined);
  assert.equal(calls[0].body.max_tokens, 4096);
  assert.equal(calls[0].body.tools, undefined);
  assert.equal(calls[0].body.model, "fixture");
  assert.equal(calls[0].body.messages.length, 2);
  assert.ok(!JSON.stringify(calls).includes(policy.token));
  assert.equal(calls[0].debit, 10000);
  assert.deepEqual(receipts, [{ input: 120, output: 64 }]);
  // A higher rate must be denied even with plenty of funds in the account.
  await q(
    "UPDATE lukas_spend_accounts SET limit_microusd=100000; UPDATE lukas_spend_routes SET maximum_microusd=10001",
  );
  await assert.rejects(request());
  assert.equal(calls.length, 1);
  await q(
    "UPDATE lukas_spend_accounts SET limit_microusd=20000; UPDATE lukas_spend_routes SET maximum_microusd=10000",
  );
  await assert.rejects(request());
  assert.equal(calls.length, 2);
  assert.equal(calls[1].debit, 20000);
  await assert.rejects(request());
  assert.equal(calls.length, 2);
  assert.equal((await q("SELECT * FROM lukas_spend_attempts")).rowCount, 2);
  const { verbrauchLeeren } = await import("../../lib/lukas-core/src/verbrauch/quelle.ts");
  await verbrauchLeeren();
  const measured = await q("SELECT eingabe, ausgabe FROM lukas_verbrauch_aufrufe WHERE eingabe IS NOT NULL");
  assert.deepEqual(measured.rows, [{ eingabe: 120, ausgabe: 64 }]);
});

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Run only against the private Unix-socket cluster created by bench/paw/database.py.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { once } from "node:events";
import { pool } from "@workspace/db";
import { callLukasModel } from "../../../lib/lukas-core/src/modell/model-client";
import { reserveModelAttempt } from "../../../lib/lukas-core/src/verbrauch/reservierung";

const db = new URL(process.env.DATABASE_URL!);
assert.match(db.searchParams.get("host") ?? "", /^\/tmp\/paw-pg-[\w-]+$/);
assert.equal(db.username, "qa");
assert.equal(db.hostname, "localhost");
assert.equal(db.pathname, "/postgres");
let requests = 0;
const server = createServer((req, res) => {
  req.resume();
  requests++;
  res.writeHead(400);
  res.end("controlled failure");
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const addr = server.address();
assert(addr && typeof addr !== "string");
process.env.LUKAS_LOCAL_BASE_URL = "http://127.0.0.1:" + addr.port + "/v1";
process.env.LUKAS_SPEND_ACCOUNT = "test";
const route = { provider: "local", model: "fixture", profile: "general", reason: "QA" } as const;
const call = () => callLukasModel({
  route, maxTokens: 10, allowFallback: false, messages: [{ role: "user", content: "QA" }],
});
try {
  assert.equal((await pool.query("SELECT inet_server_addr() IS NULL AS local")).rows[0].local, true);
  await pool.query(await readFile(new URL("../../../lib/lukas-core/spend.sql", import.meta.url), "utf8"));
  await pool.query(`INSERT INTO lukas_spend_accounts(id,limit_microusd,expires_at)
    VALUES ('test',100,now()+interval '1 hour');
    INSERT INTO lukas_spend_routes VALUES ('test','local','fixture',10,10)`);
  await assert.rejects(call, /Budget/);
  assert.equal(requests, 0);
  await pool.query("UPDATE lukas_spend_accounts SET active=true");
  await assert.rejects(reserveModelAttempt(route, 11), /Budget/);
  await assert.rejects(reserveModelAttempt({ ...route, model: "unknown" }, 1), /Budget/);
  process.env.LUKAS_ROUTE_POLICY = '{"*":[]}';
  await assert.rejects(call, /Modellrichtlinie/);
  assert.equal(requests, 0);
  process.env.LUKAS_ROUTE_POLICY = JSON.stringify({"*":[["local:fixture", process.env.LUKAS_LOCAL_BASE_URL]]});
  await assert.rejects(() => callLukasModel({route, onDelta: () => {}, allowFallback:false, maxTokens:10,
    messages:[{role:"user",content:"QA"}]}));
  assert.equal(requests, 1);
  const attempts = await Promise.allSettled(Array.from({ length: 48 }, () => reserveModelAttempt(route, 10)));
  assert.equal(attempts.filter(x => x.status === "fulfilled").length, 9);
  for (const result of attempts) if (result.status === "rejected") assert.match(result.reason.message, /Budget/);
  await assert.rejects(call, /Budget/);
  assert.equal(requests, 1);
  const state = await pool.query(`SELECT reserved_microusd,
      (SELECT count(*) FROM lukas_spend_attempts) AS attempts FROM lukas_spend_accounts`);
  assert.deepEqual(state.rows, [{ reserved_microusd: "100", attempts: "10" }]);
  await pool.query("UPDATE lukas_spend_accounts SET limit_microusd=200,expires_at=now()-interval '1 minute'");
  await assert.rejects(call, /Budget/);
  assert.equal(requests, 1);
  await pool.query("UPDATE lukas_spend_accounts SET expires_at=now()+interval '1 hour'");
  // A ledger write failure must roll back the debit AND stop outgoing traffic.
  await pool.query("ALTER TABLE lukas_spend_attempts ADD CONSTRAINT qa_reject CHECK (false) NOT VALID");
  await assert.rejects(call, { code: "23514" });
  assert.equal((await pool.query("SELECT reserved_microusd FROM lukas_spend_accounts")).rows[0].reserved_microusd, "100");
  process.env.LUKAS_SPEND_ACCOUNT = "";
  await assert.rejects(call, /Budgetkonfiguration/);
  assert.equal(requests, 1);
  console.log("PASS ledger rollback and invalid configuration");
  console.log("PASS concurrent debit, denied routes, expired account, charged failure, no excess dispatch");
} finally {
  server.close();
  await pool.end();
}

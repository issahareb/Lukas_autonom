// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import {fileURLToPath} from "node:url";
import {withPostgres,runInFixture,privateUrl} from "./postgres.mjs";

if (process.argv[2] !== "worker") {
  await withPostgres(async (_db, url) => console.log(runInFixture(url,
    ["--import","tsx",fileURLToPath(import.meta.url),"worker"]).trim().split("\n").at(-1)));
} else {
  privateUrl(process.env.DATABASE_URL);
  const {pool} = await import("@workspace/db");
  const {checkPolicy} = await import("../../src/lib/policy.ts");
  const q = (sql, args) => pool.query(sql, args);
  const input={to:"client@example.invalid",subject:"Offer",body:"EUR 480"};
  const request = (id=1, payload=input, message) => checkPolicy("email_send",payload,id,message);
  try {
    await q("INSERT INTO lukas_conversations(id,title) VALUES(1,'one'),(2,'two')");
    // Deterministically widen the gap between a stale pre-read and INSERT.
    await q("CREATE FUNCTION fixture_delay() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(0.20); RETURN NEW; END $$");
    await q("CREATE TRIGGER delayed BEFORE INSERT ON lukas_approvals FOR EACH ROW EXECUTE FUNCTION fixture_delay()");
    const requests=await Promise.all(Array.from({length:8},()=>request()));
    const first=requests[0].approvalId;
    assert.ok(first && requests.every(r=>!r.allow));
    assert.deepEqual(requests.map(r=>r.approvalId), Array(8).fill(first),"Concurrent attempts must share a single pending request");
    await q("DROP TRIGGER delayed ON lukas_approvals");
    assert.notEqual((await request(2)).approvalId,first);
    assert.notEqual((await request(1,{...input,body:"EUR 480.01"})).approvalId,first);
    await q("UPDATE lukas_approvals SET status='allowed', decided_at=now() WHERE id=$1",[first]);
    const redeemed=await Promise.all(Array.from({length:8},()=>request(1,input,"ja")));
    assert.equal(redeemed.filter(r=>r.allow).length,1);
    assert.equal((await q("SELECT count(*)::int AS n FROM lukas_approvals")).rows[0].n,3);
    await q("UPDATE lukas_approvals SET expires_at=now()-interval '1 minute'");
    const fresh=await request();
    assert.ok(!fresh.allow && fresh.approvalId!==first);
    console.log("PASS concurrent request and one-off approval, exact payload, expiry and scope");
  } finally { await pool.end(); }
}

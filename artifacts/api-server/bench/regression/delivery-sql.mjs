// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import {fileURLToPath} from "node:url";
import {withPostgres,runInFixture,privateUrl} from "./postgres.mjs";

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
  const {pool} = await import("@workspace/db");
  const {nurEinmal: deliver} = await import("../../src/lib/send-guard.ts");
  const q = (sql, args) => pool.query(sql, args);
  const results = [];
  let sent = 0;
  const send = async () => { sent++; return "accepted"; };
  try {
    const sessions = await Promise.all([pool.connect(),pool.connect()]);
    try {
      for(const client of sessions) assert.equal((await client.query("SHOW timezone")).rows[0].TimeZone,"UTC");
    } finally {for(const client of sessions) client.release();}
    // All reads start before the first insert is visible.
    const lock = await pool.connect();
    await lock.query("BEGIN");
    await lock.query("LOCK TABLE lukas_versand IN SHARE MODE");
    const requests = Array.from({length:8},() => deliver("email", "same", send));
    try {
      for (let i=0; i<120; i++) {
        const {rows:[{n}]} = await lock.query("SELECT count(*)::int AS n FROM pg_locks WHERE relation='lukas_versand'::regclass AND NOT granted");
        if (n===8) break;
        if (i===119) throw Error("No simultaneous inserts observed");
        await lock.query("SELECT pg_sleep(0.01)");
      }
    } finally {
      await lock.query("COMMIT");
      lock.release();
    }
    await Promise.all(requests);
    results.push(sent);
    assert.equal((await deliver("email","same",send)).wiederholung,true);
    assert.equal(sent,1);
    await deliver("email","dangling",async () => {throw Error("lost acknowledgement");}).catch(()=>{});
    await q("UPDATE lukas_versand SET created_at=now()-interval '1 hour'");
    const replay = await deliver("email","dangling",send);
    results.push(sent);
    await deliver("email","same",send);
    results.push(sent);
    await q("ALTER TABLE lukas_versand RENAME TO delivery_unavailable");
    await deliver("email","unavailable",send).catch(()=>{});
    results.push(sent);
    assert.deepEqual(results,[1,1,2,2],"Cumulative sends after parallel calls, expired unknown, expired success and database outage");
    assert.equal(replay.uncertain,true,"An unconfirmed reservation is never proof of delivery");
    console.log("PASS concurrent delivery, interrupted reservation, released success and unavailable ledger");
  } finally { await pool.end(); }
}

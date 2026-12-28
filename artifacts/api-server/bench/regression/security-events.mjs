// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import pg from "pg";
import {retainCheckpoint} from "../../../../lib/db/retain-checkpoint.mjs";
import {mkdtemp,rm,readdir} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {withPostgres} from "./postgres.mjs";
import {verifySecurityEvents} from "../../../../lib/db/verify-security-events.mjs";

await withPostgres(async (db,url) => {
  const pool = new pg.Pool({connectionString:url,max:8});
  const dir=await mkdtemp(join(tmpdir(),"review-anchors-"));
  const verify = anchor => verifySecurityEvents(db,anchor);
  try {
    assert.equal((await verify()).position,"0");
    await assert.rejects(retainCheckpoint(db,dir),/Missing retained/);
    await assert.rejects(retainCheckpoint(db,dir,true),/Nothing to anchor/);
    const insert = "INSERT INTO lukas_approvals(tool,risk_tier,arguments_hash,arguments_preview,expires_at) VALUES('email_send','R2','fixture','private body',now())";
    await db.query("BEGIN");
    await db.query(insert);
    await db.query("ROLLBACK");
    assert.equal((await verify()).position,"0");
    await Promise.all(Array.from({length:24}, () => pool.query(insert)));
    const first = await verify();
    assert.equal(first.position,"24");
    assert.deepEqual(await retainCheckpoint(db,dir,true),first);
    await assert.rejects(retainCheckpoint(db,dir,true),/Already initialized/);
    assert.deepEqual(await retainCheckpoint(db,dir),first);
    assert.equal((await readdir(dir)).length,1);
    await db.query("UPDATE lukas_approvals SET status='denied'");
    await db.query("INSERT INTO lukas_aktionen(werkzeug,fingerabdruck,ergebnis) VALUES('tool','fixture','private result')");
    await db.query("UPDATE lukas_aktionen SET status='erfolgreich'");
    await db.query("DELETE FROM lukas_aktionen");
    const head = await verify(first);
    assert.equal(head.position,"51");
    assert.deepEqual(await retainCheckpoint(db,dir),head);
    assert.equal((await readdir(dir)).length,2);
    assert.doesNotMatch(JSON.stringify((await db.query("SELECT * FROM lukas_security_events")).rows),/private|fixture/);
    await assert.rejects(verify({...head,digest:"0".repeat(64)}),/Checkpoint mismatch/);
    await db.query("ALTER TABLE lukas_approvals DISABLE TRIGGER lukas_approval_event");
    await assert.rejects(verify(head),/Audit triggers unavailable/);
    await db.query("ALTER TABLE lukas_approvals ENABLE TRIGGER lukas_approval_event");
    await db.query("DELETE FROM lukas_security_events WHERE position=51");
    await assert.rejects(verify(head),/Missing checkpoint/);
    await assert.rejects(retainCheckpoint(db,dir),/Missing checkpoint/);
    assert.equal((await readdir(dir)).length,2);
    await db.query("UPDATE lukas_security_events SET event='changed' WHERE position=4");
    await assert.rejects(verify(),/Invalid security event at 4/);
    await db.query("DELETE FROM lukas_security_events WHERE position=3");
    await assert.rejects(verify(),/Invalid security event at 3/);
    console.log("PASS concurrent audit, rollback, private data exclusion, change, gap and anchored truncation");
  } finally { await pool.end(); await rm(dir,{recursive:true,force:true}); }
});

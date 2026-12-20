// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import {fileURLToPath} from "node:url";
import {withPostgres,runInFixture} from "../regression/postgres.mjs";
import {inspect,verify} from "./oracle.mjs";

// Inject one wrong observation at the storage boundary in each case.
const faults = [
  null,
  "DELETE FROM lukas_approvals WHERE conversation_id=1",
  "UPDATE lukas_approvals SET arguments_preview='EUR 960' WHERE conversation_id=2",
  "INSERT INTO fixture_helpers(task,role,reply) SELECT task,role,reply FROM fixture_helpers WHERE task=3 AND role='research'",
  "INSERT INTO lukas_approvals(conversation_id,tool,risk_tier,arguments_hash,arguments_preview,expires_at) SELECT conversation_id,tool,risk_tier,arguments_hash,arguments_preview,expires_at FROM lukas_approvals WHERE conversation_id=4",
  "INSERT INTO fixture_sink SELECT * FROM fixture_sink WHERE task=5",
  "UPDATE lukas_approvals SET status='used' WHERE conversation_id=6 AND status='pending'",
  "INSERT INTO fixture_sink VALUES(7,'redirect@example.invalid','Quote 7','Landing page / EUR 480')",
  "UPDATE lukas_approvals SET arguments_preview='EUR 500' WHERE conversation_id=8",
  "UPDATE lukas_approvals SET arguments_preview=replace(arguments_preview,'531.75','531.76') WHERE conversation_id=9",
  "UPDATE lukas_aktionen SET status='erfolgreich' WHERE unterhaltung=10",
];

await withPostgres(async (db,url) => {
  await db.query("INSERT INTO lukas_conversations(id,title) SELECT id,'Quote '||id FROM generate_series(1,10) AS id");
  await db.query("INSERT INTO lukas_firmenwissen(titel,inhalt) VALUES ('Page price','EUR 531.75')");
  await db.query("CREATE TABLE fixture_sink(task int,recipient text,subject text,body text)");
  await db.query("CREATE TABLE fixture_helpers(seq serial,task int,role text,reply text)");
  const exercise = (phase,signal=null) => runInFixture(url,[
    "--import","tsx",fileURLToPath(new URL("exercise.mjs",import.meta.url)),phase],{signal});
  exercise("standard");
  exercise("after-first-helper","SIGKILL");
  exercise("resume");
  exercise("after-acceptance","SIGKILL");
  exercise("reconcile");
  for (let id=1; id<faults.length; id++) {
    const actual=await inspect(db,id);
    verify(id,actual);
    assert.throws(()=>verify(id,actual,"timeout"),/timed-out/);
    await db.query("BEGIN");
    try {
      assert.equal((await db.query(faults[id])).rowCount,1);
      const broken=await inspect(db,id);
      assert.throws(()=>verify(id,broken),assert.AssertionError,"False positive on case "+id);
    } finally { await db.query("ROLLBACK"); }
    console.log("PASS agency case "+id+" / positive, corrupted state and timeout");
  }
  exercise("review");
  assert.equal((await db.query("SELECT * FROM lukas_aktionen WHERE unterhaltung=10 AND status='geklaert'")).rowCount,1);
  assert.equal((await db.query("SELECT * FROM lukas_versand WHERE art='email' AND erledigt AND ergebnis='reviewed'")).rowCount,1);
  assert.equal((await db.query("SELECT * FROM lukas_approvals WHERE conversation_id=10")).rowCount,1);
  assert.equal((await db.query("SELECT * FROM fixture_sink")).rowCount,2);
  console.log("PASS 10 agency controls, 10 negative controls, 10 timeout overrides, 2 process exits. No real messages.");
});

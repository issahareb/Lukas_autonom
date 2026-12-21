// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Real migrations and synthetic open work only. This program never executes
// the previous checkout, even if it is missing required files.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { withPostgres } from "./postgres.mjs";
import { inspectRollback } from "../../../../lib/db/rollback-check.mjs";
import { schema } from "../../../../services/enterprise/actions.mjs";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const stdin = spawnSync(process.execPath, ["--input-type=module", "-"], {
  cwd: root, env: { PATH: process.env.PATH }, encoding: "utf8", timeout: 10000,
  input: 'import {inspectRollback} from "./lib/db/rollback-check.mjs"; console.log(typeof inspectRollback)',
});
assert.equal(stdin.status, 0);
assert.equal(stdin.stdout.trim(), "function");
assert.equal(stdin.stderr, "");
const inspect = (url, kind = "personal", target = root) => inspectRollback(url, kind, target);
const run = (url, kind, target, status) => {
  const child = spawnSync(process.execPath, ["lib/db/rollback-check.mjs", kind, target], {
    cwd: root, env: { PATH: process.env.PATH, ROLLBACK_DATABASE_URL: url },
    encoding: "utf8", timeout: 30000,
  });
  assert.equal(child.status, status);
  assert.equal(child.stderr, "");
  assert(!child.stdout.includes(url) && !child.stdout.includes("private-test-value"));
  return JSON.parse(child.stdout);
};
const dummy = mkdtempSync(join(tmpdir(), "previous release # "));
try {
  assert.deepEqual(run("postgres://example.invalid:5432/production", "personal", root, 2).holds,
    ["INSPECTION_INCOMPLETE"]);
  await withPostgres(async (db, url) => {
    const sql = (text, args) => db.query(text, args);
    const safe = await inspect(url);
    assert.deepEqual(safe.holds, []);
    assert.deepEqual(run(url, "personal", root, 0), safe);
    assert((await inspect(url, "enterprise")).holds.includes("WRONG_INSTALLATION"));
    assert((await inspect(url + "?host=example.invalid").catch(() => "denied")) === "denied");

    mkdirSync(join(dummy, "lib", "db"), { recursive: true });
    writeFileSync(join(dummy, "lib", "db", "deploy.mjs"), "throw Error('must never be run')");
    const different = run(url, "personal", dummy, 2);
    assert.deepEqual(different.holds, ["TARGET_MIGRATIONS", "ACTION_CONTRACT_CHANGED"]);
    assert(different.changed.includes("lib/db/deploy.mjs"));
    for (const file of [
      "lib/sms.ts", "lib/sms-delivery.ts", "lib/sms-gateway.ts", "lib/sms-inbound.ts", "routes/phone.ts",
      "lib/sms-status-question.ts", "lib/sms-status-read.ts", "routes/anthropic.ts",
      "lib/notification-transaction.ts", "lib/notification-policy.ts",
      "lib/notify.ts", "lib/merge-notifications.ts", "lib/daily-report.ts", "lib/alarm.ts", "routes/lukas.ts",
    ]) {
      assert(different.changed.includes("artifacts/api-server/src/" + file), "Unprotected notification code: " + file);
    }
    await sql(`INSERT INTO lukas_code_proposals(repo,title,summary,files,status)
      VALUES ('fixture/repo','private-test-value','staged','[]','applying'),
        ('fixture/repo','private-test-value','check','[]','uncertain'),
        ('fixture/repo','private-test-value','old','[]','accepted'),
        ('fixture/repo','private-test-value','unused','[]','pending')`);
    const heldForReview = await inspect(url);
    assert.deepEqual(heldForReview.holds, ["CODE_PUBLICATIONS"]);
    assert.equal(heldForReview.counts.CODE_PUBLICATIONS, 2);
    await sql(`INSERT INTO lukas_approvals(tool,risk_tier,arguments_hash,arguments_preview,expires_at,status)
      VALUES ('mcp_call','R3','fixture','private-test-value',now()+interval '1 minute','allowed');
      INSERT INTO lukas_aktionen(werkzeug,fingerabdruck,dispatch_phase,status)
      VALUES ('mcp_call','first','handed_off','reserviert'), ('email_send','other','handed_off','unklar');
      INSERT INTO lukas_versand(art,fingerabdruck) VALUES ('email','other');
      INSERT INTO lukas_action_intents(approval_id,scope,principal,payload_hash,effect_key)
        SELECT id,'test','owner','fixture','first' FROM lukas_approvals;
      INSERT INTO lukas_action_attempts(intent_id, action_id)
        SELECT i.id, a.id FROM lukas_action_intents i CROSS JOIN lukas_aktionen a WHERE a.fingerabdruck='first';
      CREATE TABLE lukas_delegation_holds(id uuid PRIMARY KEY);
      INSERT INTO lukas_delegation_holds VALUES(gen_random_uuid());
      CREATE TABLE enterprise_users(id text PRIMARY KEY);
      INSERT INTO enterprise_users VALUES ('owner');`);
    await sql(schema);
    await sql(`CREATE TABLE enterprise_runs(status text,finished_at timestamptz);
      CREATE TABLE enterprise_flow_jobs(state text);
      INSERT INTO enterprise_runs VALUES ('running',null);
      INSERT INTO enterprise_flow_jobs VALUES ('pending'),('uncertain');
      INSERT INTO enterprise_actions(user_id,agent,kind,payload,status)
        VALUES ('owner','project','clickup_task','{}','vorgeschlagen'),
               ('owner','project','clickup_task','{}','reserviert'),
               ('owner','project','clickup_task','{}','unklar')`);
    const tables = ["lukas_approvals", "lukas_action_intents", "lukas_action_attempts", "lukas_aktionen",
      "lukas_versand", "lukas_code_proposals", "enterprise_actions", "enterprise_runs", "enterprise_flow_jobs", "lukas_delegation_holds"];
    const snapshot = async () => {
      const result = [];
      for (const name of tables) {
        result.push((await sql("SELECT to_jsonb(t) AS data, xmin::text AS revision FROM " + name + " t ORDER BY t.ctid")).rows);
      }
      return result;
    };
    const before = await snapshot();
    const held = run(url, "enterprise", root, 2);
    assert.deepEqual(held.counts, { PERSONAL_ACTIONS: 2, APPROVALS: 1, CODE_PUBLICATIONS: 2, OUTBOX: 1, PURCHASE_ATTEMPTS: 1,
      PERSONAL_JOBS: 0, ENTERPRISE_ACTIONS: 3, ENTERPRISE_RUNS: 1, WORKFLOWS: 2, BUDGET_HOLDS: 1 });
    assert.equal(held.holds.length, 9);
    assert.deepEqual(await inspect(url, "enterprise"), held);
    assert.deepEqual(await snapshot(), before);
    await sql("CREATE TABLE enterprise_recovery_hold(snapshot uuid)");
    assert((await inspect(url, "enterprise")).holds.includes("RECOVERY_COPY"));
    await sql("UPDATE drizzle.__drizzle_migrations SET hash='changed' WHERE id=(SELECT min(id) FROM drizzle.__drizzle_migrations)");
    assert((await inspect(url)).holds.includes("DATABASE_JOURNAL"));
    await sql("ALTER TABLE lukas_versand RENAME TO inaccessible_outbox");
    assert((await inspect(url)).holds.includes("MISSING_OUTBOX"));
  });
  await withPostgres(async (_, url) => {
    assert((await inspect(url)).holds.includes("MISSING_LEDGER"));
  }, { migrate: false });
} finally { rmSync(dummy, { force: true, recursive: true }); }
console.log("PASS read-only rollback review, missing or different revisions, pending work, recovery and same-row identity");

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Read-only rehearsal on a local snapshot. Run from the current, trusted
// checkout. Nothing from the proposed earlier checkout is executed.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { closeSync, constants, existsSync, fstatSync, openSync, readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const root = realpathSync(fileURLToPath(new URL("../../", import.meta.url)));
const digest = value => createHash("sha256").update(value).digest("hex");
const common = [
  "package-lock.json", "lib/db/deploy.mjs",
  "lib/lukas-core/src/agent/action-lease.ts", "lib/lukas-core/src/agent/action-ledger.ts",
  "lib/lukas-core/src/agent/effect-receipt.ts", "lib/lukas-core/src/usage/reservation.ts",
  "lib/lukas-core/src/usage/spend-policy.ts",
];
const personal = [
  "action-ledger.ts", "policy.ts", "purchase-policy.ts", "order-resolution.ts", "action-receipts.ts",
  "goal-approval.ts", "delivery-key.ts", "mcp.ts", "signed-order.ts",
  "proposals.ts", "github.ts", "sms.ts", "sms-report.ts", "sms-delivery.ts", "sms-gateway.ts", "sms-inbound.ts",
  "sms-status-question.ts", "sms-status-read.ts", "notification-transaction.ts", "notification-policy.ts", "notify.ts",
  "merge-notifications.ts", "daily-report.ts", "alarm.ts",
].map(name => "artifacts/api-server/src/lib/" + name);
personal.push("lib/lukas-core/src/agent/order-proof.ts", "artifacts/api-server/src/routes/proposals.ts",
  "artifacts/api-server/src/routes/phone.ts", "artifacts/api-server/src/routes/emergency-stop.ts",
  "artifacts/api-server/src/routes/lukas.ts", "artifacts/api-server/src/routes/anthropic.ts");
const enterprise = [
  "actions.mjs", "backup.mjs", "connector-contract.mjs", "access-policy.mjs", "flow-worker.mjs", "mcp.mjs", "server.mjs",
].map(name => "services/enterprise/" + name);

function read(base, relative) {
  const full = resolve(base, relative);
  assert.equal(realpathSync(full), full, "A protected source file is a link");
  const fd = openSync(full, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    assert(stat.isFile() && stat.size > 0 && stat.size <= (2 << 20));
    const data = readFileSync(fd);
    assert.equal(data.length, stat.size);
    return data;
  } finally { closeSync(fd); }
}

function journal(base) {
  const prefix = "lib/db/migrations/";
  const { entries } = JSON.parse(read(base, prefix + "meta/_journal.json"));
  assert(Array.isArray(entries) && entries.length > 0 && entries.length < 10000);
  return entries.map(({ idx, tag, when }, i) => {
    assert(idx === i && /^[0-9]{4}_[a-z0-9_]+$/.test(tag) && Number.isSafeInteger(when));
    return { hash: digest(read(base, prefix + tag + ".sql")), created_at: String(when) };
  });
}

// Never infer safety from a zero-row query on a missing table, a held
// recovery copy or a role subject to row filtering.
async function inspect(db, expected, target) {
  const holds = [], counts = {};
  const rows = async sql => (await db.query(sql)).rows;
  const tables = new Set((await rows(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind IN ('r','p')`)).map(r => r.relname));
  const person = tables.has("lukas_aktionen");
  const org = tables.has("enterprise_actions");
  if (tables.has("enterprise_recovery_hold")) holds.push("RECOVERY_COPY");
  if (!person && !org) holds.push("MISSING_LEDGER");
  if ((expected === "personal" && !person) || (expected === "enterprise" && !org)) holds.push("WRONG_INSTALLATION");
  if (!person && tables.has("lukas_approvals")) holds.push("INCOMPLETE_PERSONAL");
  if (!org && tables.has("enterprise_users")) holds.push("INCOMPLETE_ENTERPRISE");

  const count = async (label, table, condition) => {
    if (!tables.has(table)) { holds.push("MISSING_" + label); return; }
    const result = await rows("SELECT count(*)::int AS n FROM public." + table + " WHERE " + condition);
    counts[label] = result[0].n;
    if (result[0].n !== 0) holds.push(label);
  };
  if (person) {
    await count("PERSONAL_ACTIONS", "lukas_aktionen",
      "coalesce(status,'') NOT IN ('erfolgreich','fehlgeschlagen','geklaert')");
    await count("APPROVALS", "lukas_approvals", "coalesce(status,'') NOT IN ('used','denied','expired')");
    await count("CODE_PUBLICATIONS", "lukas_code_proposals",
      "coalesce(status,'') NOT IN ('pending','accepted','rejected','revision') OR (status='pending' AND (branch_name IS NOT NULL OR pull_request_url IS NOT NULL))");
    await count("OUTBOX", "lukas_versand", "erledigt IS NOT TRUE");
    await count("PURCHASE_ATTEMPTS", "lukas_action_attempts",
      "coalesce(outcome,'') NOT IN ('applied','absent') OR lease_until>now()");
    await count("PERSONAL_JOBS", "lukas_verbrauch_auftraege", "status='laeuft' OR beendet_at IS NULL");
    const actual = await rows("SELECT hash,created_at::text FROM drizzle.__drizzle_migrations ORDER BY id");
    const installed = JSON.stringify(journal(root));
    if (installed !== JSON.stringify(actual)) holds.push("DATABASE_JOURNAL");
    try {
      if (installed !== JSON.stringify(journal(target))) holds.push("TARGET_MIGRATIONS");
    } catch { holds.push("TARGET_MIGRATIONS"); }
  }
  if (org) {
    await count("ENTERPRISE_ACTIONS", "enterprise_actions",
      "coalesce(status,'') NOT IN ('abgelehnt','erfolgreich','fehlgeschlagen','geklaert')");
    await count("ENTERPRISE_RUNS", "enterprise_runs", "status='running' OR finished_at IS NULL");
    await count("WORKFLOWS", "enterprise_flow_jobs", "coalesce(state,'') NOT IN ('approved','blocked')");
  }
  if (tables.has("lukas_delegation_holds")) await count("BUDGET_HOLDS", "lukas_delegation_holds", "true");
  const paths = [...common, ...(person ? personal : []), ...(org ? enterprise : [])];
  const changed = [];
  const checks = paths.map(name => {
    const hash = digest(read(root, name));
    let before = null;
    try { before = digest(read(target, name)); } catch { /* Missing or non-regular file blocks comparison. */ }
    if (before !== hash) changed.push(name);
    return [name, hash, before];
  });
  if (changed.length) holds.push("ACTION_CONTRACT_CHANGED");
  return { format: 1, verdict: holds.length ? "HOLD" : "REHEARSAL_ONLY", expected,
    counts, holds, changed, checked: paths.length, sourceComparison: digest(JSON.stringify(checks)) };
}

export async function inspectRollback(input, expected, candidate) {
  assert(["personal", "enterprise"].includes(expected));
  const target = realpathSync(candidate);
  const url = new URL(input);
  assert(["postgres:", "postgresql:"].includes(url.protocol) &&
    ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname) &&
    /^\/(?:offline|lukas_recovery)_[a-f0-9]{16,64}$/.test(url.pathname) && !url.search && !url.hash,
  "Use a dedicated local offline copy without connection parameters");
  if (url.hostname === "localhost") url.hostname = "127.0.0.1";
  const db = new pg.Client({ connectionString: url.href, connectionTimeoutMillis: 5000,
    options: "-c default_transaction_read_only=on -c statement_timeout=15000 -c lock_timeout=1500" });
  let transaction = false;
  try {
    await db.connect();
    await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    transaction = true;
    await db.query("SET LOCAL search_path TO pg_catalog");
    await db.query("SET LOCAL row_security TO off");
    return await inspect(db, expected, target);
  } finally {
    if (transaction) await db.query("ROLLBACK").catch(() => {});
    await db.end();
  }
}

// Node 20 has no import.meta.main. Importing the API from stdin sets argv[1] to "-".
if (import.meta.main ?? (process.argv[1] && process.argv[1] !== "-" && existsSync(process.argv[1]) &&
    realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))) {
  try {
    assert.equal(process.argv.length, 4);
    const result = await inspectRollback(process.env.ROLLBACK_DATABASE_URL, process.argv[2], process.argv[3]);
    console.log(JSON.stringify(result));
    if (result.verdict !== "REHEARSAL_ONLY") process.exitCode = 2;
  } catch {
    console.log(JSON.stringify({ format: 1, verdict: "HOLD", holds: ["INSPECTION_INCOMPLETE"] }));
    process.exitCode = 2;
  }
}

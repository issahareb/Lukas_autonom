// SPDX-License-Identifier: AGPL-3.0-only
// Read-only second connection to a restored, held local copy. No cutover.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import pg from "pg";

function requireValue(value) {
  if (!value) throw Error("Incomplete or inconsistent recovery evidence");
}

export function evidence(receipt, expected, actual, completed) {
  requireValue(receipt.status === "REVIEW_ONLY" && /^lukas_recovery_[a-f0-9]{24}$/.test(receipt.database));
  requireValue(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(expected.snapshot) &&
    receipt.snapshot === expected.snapshot && actual.snapshot === expected.snapshot &&
    receipt.counts.marker === 1 && actual.held === 1 && actual.readonly === "on");
  for (const key of ["users","documents","events"]) {
    requireValue(Number.isSafeInteger(expected[key]) && expected[key] >= 0 &&
      expected[key] === receipt.counts[key] && expected[key] === actual[key]);
  }
  requireValue(actual.users > 0);
  const [cut, start, end] = [expected.snapshotAt, expected.startedAt, completed].map(value => {
    requireValue(typeof value === "string" && new Date(value).toISOString() === value);
    return Date.parse(value);
  });
  requireValue(cut <= start && start <= end);
  return { status:"REVIEW_ONLY", countsMatch:true, holdConfirmed:true,
    snapshotAgeAtStartSeconds:Math.ceil((start-cut)/1000),
    elapsedToInspectionSeconds:Math.ceil((end-start)/1000),
    cutoverApproved:false };
}

async function main() {
  const [receiptFile, baselineFile] = process.argv.slice(2);
  const receipt = JSON.parse(readFileSync(receiptFile,"utf8"));
  const baseline = JSON.parse(readFileSync(baselineFile,"utf8"));
  const url = new URL(process.env.RECOVERY_REVIEW_URL);
  requireValue(url.protocol === "postgresql:" && ["127.0.0.1","[::1]"].includes(url.hostname) &&
    !url.search && !url.hash && /^lukas_recovery_[a-f0-9]{24}$/.test(receipt.database) &&
    url.pathname === "/" + receipt.database && url.username && !process.env.DATABASE_URL);
  const client = new pg.Client({connectionString:url.href,connectionTimeoutMillis:5000,statement_timeout:15000});
  await client.connect();
  try {
    await client.query("BEGIN READ ONLY");
    const {rows:[actual]} = await client.query(`SELECT
      current_setting('default_transaction_read_only') AS readonly,
      (SELECT count(*)::int FROM public.enterprise_users) AS users,
      (SELECT count(*)::int FROM public.enterprise_docs) AS documents,
      (SELECT count(*)::int FROM public.enterprise_events) AS events,
      (SELECT count(*)::int FROM public.enterprise_recovery_hold) AS held,
      (SELECT snapshot::text FROM public.enterprise_recovery_hold) AS snapshot`);
    await client.query("ROLLBACK");
    console.log(JSON.stringify(evidence(receipt,baseline,actual,new Date().toISOString())));
  } finally { await client.end(); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch(() => { console.error("HOLD — recovery review incomplete"); process.exitCode = 1; });

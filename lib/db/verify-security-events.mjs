// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import pg from "pg";

// Use an independently retained checkpoint to detect truncation or a rewrite
// of the previously verified prefix. No data leaves this process.
export async function verifySecurityEvents(client, anchor = undefined) {
  if (anchor !== undefined && (anchor?.version !== 1 ||
      !/^[1-9][0-9]{0,18}$/.test(anchor.position) || typeof anchor.position !== "string" ||
      typeof anchor.digest !== "string" || !/^[0-9a-f]{64}$/.test(anchor.digest)))
    throw Error("Invalid checkpoint");
  let position = 0n, digest = "0".repeat(64);
  await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  try {
    const {rows:triggers} = await client.query(`
      SELECT count(*)::int AS n FROM pg_catalog.pg_trigger
      WHERE (tgrelid, tgname) IN (('public.lukas_approvals'::regclass,'lukas_approval_event'),
        ('public.lukas_aktionen'::regclass,'lukas_action_event'))
        AND tgfoid='public.lukas_append_security_event()'::regprocedure AND tgenabled IN ('O','A')`);
    if (triggers[0].n !== 2) throw Error("Audit triggers unavailable");
    if ((await client.query("SELECT 1 FROM public.lukas_security_events WHERE position<=0 LIMIT 1")).rowCount)
      throw Error("Invalid security event at 0");
    for (;;) {
      const {rows} = await client.query(
        "SELECT position,event,digest FROM public.lukas_security_events WHERE position>$1 ORDER BY position LIMIT 512",
        [position.toString()]);
      if (!rows.length) break;
      for (const row of rows) {
        ++position;
        digest = createHash("sha256").update("lukas:v1:" + position + ":" + digest + ":" + row.event).digest("hex");
        if (BigInt(row.position) !== position || digest !== row.digest)
          throw Error("Invalid security event at " + position);
        if (position.toString() === anchor?.position && digest !== anchor.digest)
          throw Error("Checkpoint mismatch");
      }
    }
    if (anchor && position < BigInt(anchor.position)) throw Error("Missing checkpoint");
    await client.query("COMMIT");
    return {version:1, position:position.toString(), digest};
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const client = new pg.Client({connectionString:process.env.DATABASE_URL, connectionTimeoutMillis:10000});
  try {
    if (!process.env.DATABASE_URL || process.argv.length > 3) throw Error("Invalid configuration");
    const anchor = process.argv[2] ? JSON.parse(readFileSync(process.argv[2],"utf8")) : undefined;
    await client.connect();
    const checkpoint = await verifySecurityEvents(client,anchor);
    if (checkpoint.position === "0") throw Error("No records to anchor");
    console.log(JSON.stringify(checkpoint));
  } catch (error) {
    // Database errors can disclose connection information.
    console.error(/^Invalid security event at \d+$|^(Checkpoint mismatch|Missing checkpoint|Invalid checkpoint|No records to anchor|Audit triggers unavailable)$/.test(error.message)
      ? error.message : "Security history verification failed");
    process.exitCode = 1;
  } finally { await client.end(); }
}

#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Operator-only PostgreSQL backup rehearsal. Compare table counts after
// restoring a self-generated dump into a fresh private database. Set
// PROBE_ADMIN_URL for another staging server. PROBE_DUMP keeps a private
// copy only after verification, and must be a new path.
import { spawnSync } from "node:child_process";
import { chmodSync, constants, copyFileSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { videoManifest } from "./video-manifest.mjs";
import { createRestoreProbe } from "./disposable.mjs";

const start = Date.now();
const dir = mkdtempSync(join(tmpdir(), "backup-probe-"));
const dump = join(dir, "lukas.dump");
function run(command, args, connection) {
  const url = new URL(connection);
  const env = {};
  for (const key of ["PATH", "SystemRoot", "HOME", "LANG", "LD_LIBRARY_PATH", "PGSSLMODE", "PGSSLROOTCERT",
    "PGSSLCERT", "PGSSLKEY", "PGCONNECT_TIMEOUT", "PGPASSFILE"]) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  if (url.password || process.env.PGPASSWORD) {
    const password = url.password ? decodeURIComponent(url.password) : process.env.PGPASSWORD;
    if (/[\r\n\0]/.test(password)) throw Error("Unsupported password in backup connection");
    env.PGPASSFILE = join(dir, command + ".pgpass");
    writeFileSync(env.PGPASSFILE, "*:*:*:*:" + password.replace(/[\\:]/g, "\\$&") + "\n", { mode: 0o600, flag: "wx" });
    url.password = "";
  }
  const status = spawnSync(command, [...args, "--no-password", "--dbname", url.href],
    { env, stdio: "ignore" });
  if (status.error || status.status !== 0) throw Error(command + " failed");
}

function connection(input) {
  const url = new URL(input);
  if (!["postgresql:", "postgres:"].includes(url.protocol) || !url.hostname ||
      [...url.searchParams.keys()].some(k => !["sslmode", "sslrootcert", "sslcert", "sslkey", "connect_timeout",
        "application_name", "channel_binding"].includes(k))) throw Error("Unsupported connection options");
  return url.href;
}

async function inspect(url, makeDump = false) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const { rows } = await c.query(`SELECT tablename FROM pg_tables
      WHERE schemaname='public' AND left(tablename,6)='lukas_' ORDER BY tablename`);
    const result = {};
    for (const { tablename } of rows) {
      const identifier = '"' + tablename.replaceAll('"', '""') + '"';
      result[tablename] = (await c.query("SELECT count(*)::bigint AS n FROM public." + identifier)).rows[0].n;
    }
    if (!rows.length) throw Error("No application tables");
    const videos = await videoManifest(c,result);
    let dumpMs;
    if (makeDump) {
      phase = "pg_dump";
      const {rows:[{snapshot}]} = await c.query("SELECT pg_export_snapshot() AS snapshot");
      const tDump = Date.now();
      run("pg_dump", ["--format=custom", "--no-owner", "--no-privileges", "--snapshot", snapshot, "--file", dump], url);
      chmodSync(dump, 0o600);
      dumpMs = Date.now() - tDump;
    }
    await c.query("COMMIT");
    return {counts:result,videos,dumpMs};
  } finally { await c.end(); }
}

let result, target;
let phase = "configuration";
try {
  const source = connection(process.env.DATABASE_URL);
  const admin = new URL(source);
  admin.pathname = "/postgres";
  const staging = connection(process.env.PROBE_ADMIN_URL ?? admin.href);
  phase = "read source tables";
  const {counts:before,videos,dumpMs} = await inspect(source,true);
  phase = "create private target";
  target = await createRestoreProbe(staging);
  phase = "pg_restore";
  const tRestore = Date.now();
  run("pg_restore", ["--no-owner", "--no-privileges", "--exit-on-error", "--single-transaction", dump], target.url);
  const restoreMs = Date.now() - tRestore;
  phase = "check restored tables";
  const {counts:after,videos:restored} = await inspect(target.url);
  if (JSON.stringify(videos)!==JSON.stringify(restored)) throw Error("Restored videos differ");
  // Retain the existing machine-readable result keys.
  const deviations = Object.keys({ ...before, ...after })
    .filter(t => before[t] !== after[t])
    .map(t => ({ tabelle: t, quelle: before[t] ?? null, kopie: after[t] ?? null }));
  result = {
    ok: deviations.length === 0,
    videos: videos.videos, videoBytes: videos.bytes, legacyVideos: videos.legacy,
    tabellen: Object.keys(before).length,
    zeilen: Object.values(before).reduce((a, n) => a + Number(n), 0),
    dumpBytes: statSync(dump).size,
    dumpMs, restoreMs, gesamtMs: Date.now() - start,
    abweichungen: deviations,
  };
  if (result.ok && process.env.PROBE_DUMP) {
    phase = "retain a new private dump";
    copyFileSync(dump, process.env.PROBE_DUMP, constants.COPYFILE_EXCL);
  }
} catch {
  result = { ok: false, fehler: "Backup probe failed during " + phase, gesamtMs: Date.now() - start };
} finally {
  try { await target?.close(); } catch {
    result = { ok: false, fehler: "Temporary database cleanup failed", gesamtMs: Date.now() - start };
  }
  rmSync(dir, { recursive: true, force: true });
}
console.log("BACKUP_PROBE " + JSON.stringify(result));
process.exitCode = result.ok ? 0 : 1;

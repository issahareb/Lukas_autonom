#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Backup sample: a backup is only considered a backup when it can be read back. DATABASE_URL the
 * source (read only) PROBE_ADMIN_URL a server on which a disposable database may be created
 * (default: same server as DATABASIS_URL, database "postgres") PROBE_DUMP optional: path under which
 * the dump remains (otherwise deleted) Expiration: pg_dump (custom format) -> create disposed DB ->
 * compare pg_restore -> rows of all lukas_* tables in source and copy -> delete disposible DB.
 * Output: a JSON line with duration, size and deviations; Exit code 1 for deviation. Uses
 * pg_dump/pg_restore in a version >= of the server version.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";

const quelle = process.env.DATABASE_URL;
if (!quelle) { console.error("DATABASE_URL fehlt"); process.exit(2); }
const adminUrl = process.env.PROBE_ADMIN_URL ?? (() => { const u = new URL(quelle); u.pathname = "/postgres"; return u.toString(); })();
const ziel = `backup_probe_${process.pid}_${Date.now()}`;
const dir = mkdtempSync(join(tmpdir(), "backup-probe-"));
const dump = process.env.PROBE_DUMP ?? join(dir, "lukas.dump");
const start = Date.now();

function lauf(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: "utf8" });
  if (r.error) throw new Error(`${cmd} nicht ausführbar: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`${cmd} fehlgeschlagen: ${(r.stderr || r.stdout).slice(-800)}`);
  return r;
}

async function zaehle(url) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    const { rows } = await c.query(`SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename LIKE 'lukas\\_%' ORDER BY tablename`);
    const out = {};
    for (const { tablename } of rows) out[tablename] = (await c.query(`SELECT count(*)::bigint AS n FROM "${tablename}"`)).rows[0].n;
    return out;
  } finally { await c.end(); }
}

const admin = new pg.Client({ connectionString: adminUrl });
let ergebnis;
try {
  const vorher = await zaehle(quelle);
  const tDump = Date.now();
  lauf("pg_dump", ["--format=custom", "--no-owner", "--no-privileges", "--file", dump, quelle]);
  const dumpMs = Date.now() - tDump;
  await admin.connect();
  await admin.query(`CREATE DATABASE "${ziel}"`);
  const zielUrl = new URL(adminUrl); zielUrl.pathname = `/${ziel}`;
  const tRestore = Date.now();
  lauf("pg_restore", ["--no-owner", "--no-privileges", "--exit-on-error", "--dbname", zielUrl.toString(), dump]);
  const restoreMs = Date.now() - tRestore;
  const nachher = await zaehle(zielUrl.toString());
  const abweichungen = Object.keys({ ...vorher, ...nachher })
    .filter((t) => vorher[t] !== nachher[t])
    .map((t) => ({ tabelle: t, quelle: vorher[t] ?? null, kopie: nachher[t] ?? null }));
  ergebnis = {
    ok: abweichungen.length === 0,
    tabellen: Object.keys(vorher).length,
    zeilen: Object.values(vorher).reduce((a, n) => a + Number(n), 0),
    dumpBytes: statSync(dump).size,
    dumpMs, restoreMs, gesamtMs: Date.now() - start,
    abweichungen,
  };
} catch (err) {
  ergebnis = { ok: false, fehler: err instanceof Error ? err.message : String(err), gesamtMs: Date.now() - start };
} finally {
  try { await admin.query(`DROP DATABASE IF EXISTS "${ziel}" WITH (FORCE)`); } catch { /* nicht angelegt */ }
  await admin.end().catch(() => {});
  if (!process.env.PROBE_DUMP) rmSync(dir, { recursive: true, force: true });
}
console.log(`BACKUP_PROBE ${JSON.stringify(ergebnis)}`);
process.exit(ergebnis.ok ? 0 : 1);

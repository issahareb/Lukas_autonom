#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Backup-Probe: ein Backup gilt erst als Backup, wenn es sich zuruecklesen laesst.
 *
 *   DATABASE_URL        die Quelle (nur gelesen)
 *   PROBE_ADMIN_URL     ein Server, auf dem eine Wegwerf-Datenbank angelegt werden darf
 *                       (Standard: derselbe Server wie DATABASE_URL, Datenbank "postgres")
 *   PROBE_DUMP          optional: Pfad, unter dem der Dump liegen bleibt (sonst geloescht)
 *
 * Ablauf: pg_dump (custom format) -> Wegwerf-DB anlegen -> pg_restore ->
 * Zeilen aller lukas_*-Tabellen in Quelle und Kopie vergleichen -> Wegwerf-DB loeschen.
 * Ausgabe: eine JSON-Zeile mit Dauer, Groesse und Abweichungen; Exitcode 1 bei Abweichung.
 *
 * Braucht pg_dump/pg_restore in einer Version >= der Serverversion.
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

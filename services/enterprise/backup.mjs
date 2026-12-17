// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Sicherung der Enterprise-Datenbank. Betreiberwerkzeug: wird nie vom
 * Webserver oder einem Agenten geladen. Übernommen aus
 * feature/enterprise-maintenance und an main angepasst (kein Mandanten-
 * Arbeitsbereich, auch entfernte Datenbanken, Aufbewahrung, Liste).
 *
 *   node services/enterprise/backup.mjs create          neue Sicherung
 *   node services/enterprise/backup.mjs verify <id>     entschlüsseln + pg_restore --list
 *   node services/enterprise/backup.mjs drill <id>      in eine Wegwerf-Datenbank zurückspielen und prüfen
 *   node services/enterprise/backup.mjs list            Katalog
 *
 * Jede Sicherung ist ein pg_dump (custom format), verschlüsselt mit
 * AES-256-GCM. Die Datenbank und die Sicherungs-ID sind als zusätzliche
 * Daten gebunden: eine Datei lässt sich weder umbenennen noch einer anderen
 * Datenbank unterschieben. Der Katalog (enterprise_snapshots) hält Größe
 * und SHA-256 jeder Datei; eine veränderte Datei fällt bei verify auf.
 *
 * Umgebung: DATABASE_URL, ENTERPRISE_ISOLATED_DB=true,
 * ENTERPRISE_BACKUP_DIR (absolut, nur für den Betreiber lesbar),
 * ENTERPRISE_BACKUP_KEY (32 Byte hex, getrennt vom Plugin-Schlüssel
 * aufbewahren), optional ENTERPRISE_BACKUP_KEEP (Standard 14) und
 * ENTERPRISE_PG_BIN (Verzeichnis von pg_dump/pg_restore in der Hauptversion
 * des Servers, z. B. /usr/lib/postgresql/16/bin).
 */
import { spawnSync } from "node:child_process";
import { createCipheriv, createDecipheriv, randomBytes, randomUUID, createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, statSync, unlinkSync, existsSync } from "node:fs";
import { join, isAbsolute } from "node:path";
import pg from "pg";

const env = process.env;
const dir = env.ENTERPRISE_BACKUP_DIR;
const key = env.ENTERPRISE_BACKUP_KEY;
const keep = Number(env.ENTERPRISE_BACKUP_KEEP ?? 14);
const max = 512 * 1024 * 1024;
const url = new URL(env.DATABASE_URL ?? "postgres://invalid/");
const extra = [...url.searchParams.keys()].filter((k) => k !== "sslmode");
if (
  env.ENTERPRISE_ISOLATED_DB !== "true" ||
  !dir ||
  !isAbsolute(dir) ||
  !/^[a-f0-9]{64}$/i.test(key || "") ||
  key === env.ENTERPRISE_PLUGIN_KEY ||
  !Number.isSafeInteger(keep) ||
  keep < 1 ||
  extra.length ||
  !url.username ||
  !/^\/[A-Za-z0-9_-]+$/.test(url.pathname)
)
  throw Error(
    "Backup configuration required: DATABASE_URL, ENTERPRISE_ISOLATED_DB=true, absolute ENTERPRISE_BACKUP_DIR, ENTERPRISE_BACKUP_KEY (64 hex, not the plugin key)",
  );
const database = url.pathname.slice(1);

function cli(cmd, args, db, input) {
  const r = spawnSync(env.ENTERPRISE_PG_BIN ? join(env.ENTERPRISE_PG_BIN, cmd) : cmd, args, {
    input,
    timeout: 300000,
    maxBuffer: max,
    env: {
      PATH: env.PATH,
      PGHOST: url.hostname,
      PGPORT: url.port || "5432",
      PGDATABASE: db,
      PGUSER: decodeURIComponent(url.username),
      PGPASSWORD: decodeURIComponent(url.password),
      PGCONNECT_TIMEOUT: "8",
      ...(url.searchParams.get("sslmode") ? { PGSSLMODE: url.searchParams.get("sslmode") } : {}),
    },
  });
  // Keine Ausgabe der Werkzeuge: sie kann Verbindungsdaten enthalten.
  if (r.status !== 0) throw Error(cmd + " failed. Check PostgreSQL tools, permissions and archive size.");
  return r.stdout;
}
const sha = (data) => createHash("sha256").update(data).digest("hex");
const aadFor = (id) => Buffer.from("lukas-enterprise/" + database + "/" + id);

const schema = `CREATE TABLE IF NOT EXISTS enterprise_snapshots (
  id uuid PRIMARY KEY, bytes bigint NOT NULL, digest text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), verified_at timestamptz, restored_at timestamptz)`;

function decrypt(bytes, id) {
  const dec = createDecipheriv("aes-256-gcm", Buffer.from(key, "hex"), bytes.subarray(0, 12));
  dec.setAAD(aadFor(id));
  dec.setAuthTag(bytes.subarray(-16));
  return Buffer.concat([dec.update(bytes.subarray(12, -16)), dec.final()]);
}

const source = new pg.Client({ connectionString: url.href });
const [action, arg] = process.argv.slice(2);
await source.connect();
try {
  if (!(await source.query("SELECT to_regclass('enterprise_users') AS t")).rows[0].t)
    throw Error("Not an enterprise database");
  await source.query(schema);
  if (action === "list") {
    const { rows } = await source.query(
      "SELECT id,bytes,created_at,verified_at,restored_at FROM enterprise_snapshots ORDER BY created_at DESC",
    );
    for (const r of rows)
      console.log(
        [r.id, r.bytes, r.created_at.toISOString(), r.verified_at?.toISOString() ?? "-", r.restored_at?.toISOString() ?? "-"].join("\t"),
      );
    process.exit(0);
  }
  const major = Math.floor(Number((await source.query("SHOW server_version_num")).rows[0].server_version_num) / 10000);
  for (const tool of ["pg_dump", "pg_restore"]) {
    const v = cli(tool, ["--version"], database).toString().match(/PostgreSQL\) (\d+)/);
    // Genau dieselbe Hauptversion: Ein neueres pg_dump schreibt Einstellungen
    // (z. B. transaction_timeout ab 17), die ein älterer Server beim
    // Zurückspielen ablehnt. Dann wäre die Sicherung nicht wiederherstellbar.
    if (!v || Number(v[1]) !== major)
      throw Error("Use " + tool + " " + major + " to match the server (set ENTERPRISE_PG_BIN to its directory)");
  }
  // Nur eine Sicherung oder Probe gleichzeitig.
  await source.query("SELECT pg_advisory_lock(7162035)");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (statSync(dir).mode & 0o077) throw Error("Private directory required (chmod 700)");
  const id = action === "create" ? randomUUID() : arg;
  if (!/^[a-f0-9-]{36}$/.test(id || "")) throw Error("Invalid snapshot ID");
  const file = join(dir, id + ".lukas");
  if (action === "create") {
    const raw = cli("pg_dump", ["-Fc", "--no-owner", "--no-acl", "--no-password"], database);
    const iv = randomBytes(12);
    const enc = createCipheriv("aes-256-gcm", Buffer.from(key, "hex"), iv);
    enc.setAAD(aadFor(id));
    const encrypted = Buffer.concat([iv, enc.update(raw), enc.final(), enc.getAuthTag()]);
    writeFileSync(file, encrypted, { flag: "wx", mode: 0o600, flush: true });
    await source.query("INSERT INTO enterprise_snapshots(id,bytes,digest) VALUES($1,$2,$3)", [id, encrypted.length, sha(encrypted)]);
    // Aufbewahrung: die neuesten ENTERPRISE_BACKUP_KEEP Sicherungen bleiben.
    const old = await source.query(
      "SELECT id FROM enterprise_snapshots ORDER BY created_at DESC OFFSET $1",
      [keep],
    );
    for (const { id: gone } of old.rows) {
      const f = join(dir, gone + ".lukas");
      if (existsSync(f)) unlinkSync(f);
      await source.query("DELETE FROM enterprise_snapshots WHERE id=$1", [gone]);
    }
    console.log(id);
  } else if (action === "verify" || action === "drill") {
    if (statSync(file).size > max + 28) throw Error("Archive too large");
    const bytes = readFileSync(file);
    const row = (await source.query("SELECT digest FROM enterprise_snapshots WHERE id=$1", [id])).rows[0];
    // Eine Probe kann auch ein Archiv ohne Katalogeintrag prüfen (nach Verlust der Datenbank).
    if (row && sha(bytes) !== row.digest) throw Error("Archive changed");
    const raw = decrypt(bytes, id);
    cli("pg_restore", ["--list"], database, raw);
    await source.query("UPDATE enterprise_snapshots SET verified_at=now() WHERE id=$1", [id]);
    if (action === "drill") {
      const name = "lukas_drill_" + randomBytes(12).toString("hex");
      await source.query("CREATE DATABASE " + name + " TEMPLATE template0");
      try {
        cli("pg_restore", ["-d", name, "--exit-on-error", "--no-password", "--no-owner", "--no-acl", "--single-transaction"], name, raw);
        const dest = new URL(url);
        dest.pathname = "/" + name;
        const tmp = new pg.Client({ connectionString: dest.href });
        await tmp.connect();
        try {
          const counts = (
            await tmp.query(
              "SELECT (SELECT count(*) FROM enterprise_users)::int AS users, (SELECT count(*) FROM enterprise_docs)::int AS docs, (SELECT count(*) FROM enterprise_events)::int AS events",
            )
          ).rows[0];
          if (!counts.users) throw Error("Restored database has no accounts");
          console.log("restored", JSON.stringify(counts));
        } finally {
          await tmp.end();
        }
      } finally {
        await source.query("DROP DATABASE IF EXISTS " + name);
      }
      await source.query("UPDATE enterprise_snapshots SET restored_at=now() WHERE id=$1", [id]);
    }
    console.log(action + " OK");
  } else throw Error("Expected create, verify, drill or list");
} finally {
  await source.end().catch(() => {});
}

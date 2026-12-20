// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Backup against real PostgreSQL with real pg_dump/pg_restore: create, check, play back into a
 * disposable database, detect manipulation and exchanged files, wrong key, storage.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import { renameSync, symlinkSync, mkdtempSync, readFileSync, writeFileSync, readdirSync, copyFileSync, chmodSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";

const adminUrl = process.env.ADMIN_DATABASE_URL;
if (!adminUrl) throw Error("ADMIN_DATABASE_URL required");
const name = "backup_" + process.pid;
const db = new URL(adminUrl);
db.pathname = "/" + name;
const dir = mkdtempSync(join(tmpdir(), "lukas-backup-"));
chmodSync(dir, 0o700);
const key = crypto.randomBytes(32).toString("hex");
const admin = new pg.Client({ connectionString: adminUrl });
// A breakdown during cleaning up (DROP ... WITH (FORCE)) must not obscure the actual error message
// by a crash.
admin.on("error", () => {});
await admin.connect();
let ok = 0;
const check = async (label, fn) => { await fn(); ok++; console.log("  ok  ", label); };
const run = (args, extra = {}) =>
  spawnSync(process.execPath, ["services/enterprise/backup.mjs", ...args], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      DATABASE_URL: db.href,
      ENTERPRISE_ISOLATED_DB: "true",
      ENTERPRISE_BACKUP_DIR: dir,
      ENTERPRISE_BACKUP_KEY: key,
      ENTERPRISE_BACKUP_KEEP: "2",
      ...(process.env.ENTERPRISE_PG_BIN ? { ENTERPRISE_PG_BIN: process.env.ENTERPRISE_PG_BIN } : {}),
      ...extra,
    },
  });
const okRun = (args, extra) => {
  const r = run(args, extra);
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
try {
  await admin.query(`CREATE DATABASE "${name}"`);
  const c = new pg.Client({ connectionString: db.href });
  c.on("error", () => {});
  await c.connect();

  await check("Without enterprise tables, no backup", async () => {
    const r = run(["create"]);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Not an enterprise database/);
  });
  await c.query(`CREATE TABLE enterprise_users (id text PRIMARY KEY, name text NOT NULL);
    CREATE TABLE enterprise_docs (id text PRIMARY KEY, title text);
    CREATE TABLE enterprise_events (id bigserial PRIMARY KEY, event text);
    INSERT INTO enterprise_users VALUES ('owner','GF'),('m1','Mia');
    INSERT INTO enterprise_docs VALUES ('d1','Handbuch');
    INSERT INTO enterprise_events(event) VALUES ('a'),('b'),('c');`);

  await check("Configuration is checked", async () => {
    assert.match(run(["create"], { ENTERPRISE_BACKUP_DIR: "relativ" }).stderr, /Backup configuration required/);
    assert.match(run(["create"], { ENTERPRISE_BACKUP_KEY: "kurz" }).stderr, /Backup configuration required/);
    assert.match(run(["create"], { ENTERPRISE_PLUGIN_KEY: key }).stderr, /Backup configuration required/, "nicht der Plugin-Schlüssel");
    assert.match(run(["create"], { ENTERPRISE_ISOLATED_DB: "" }).stderr, /Backup configuration required/);
  });
  let first;
  await check("Changing the spelling of a shared key does not make it independent", async () => {
    const shared = "a".repeat(64);
    assert.match(run(["create"], { ENTERPRISE_BACKUP_KEY:shared, ENTERPRISE_PLUGIN_KEY:shared.toUpperCase() }).stderr,
      /Backup configuration required/);
  });
  await check("Archive is encrypted and in the catalog", async () => {
    first = okRun(["create"]);
    assert.match(first, /^[a-f0-9-]{36}$/);
    const bytes = readFileSync(join(dir, first + ".lukas"));
    assert.ok(!bytes.includes(Buffer.from("Handbuch")), "kein Klartext");
    assert.ok(!bytes.includes(Buffer.from("PGDMP")), "kein pg_dump-Kopf");
    const row = (await c.query("SELECT bytes,digest FROM enterprise_snapshots WHERE id=$1", [first])).rows[0];
    assert.equal(Number(row.bytes), bytes.length);
    assert.equal(row.digest, crypto.createHash("sha256").update(bytes).digest("hex"));
  });
  await check("Test and sample recovery", async () => {
    assert.match(okRun(["verify", first]), /verify OK/);
    const out = okRun(["drill", first]);
    assert.match(out, /"users":2,"docs":1,"events":3/);
    assert.match(out, /drill OK/);
    const row = (await c.query("SELECT verified_at,restored_at FROM enterprise_snapshots WHERE id=$1", [first])).rows[0];
    assert.ok(row.verified_at && row.restored_at);
    const left = (await admin.query("SELECT count(*)::int n FROM pg_database WHERE datname LIKE 'lukas_drill_%'")).rows[0].n;
    assert.equal(left, 0, "Wegwerf-Datenbank entfernt");
  });
  await check("Symlinked archive entries cannot stand in for the original file", async () => {
    const path = join(dir, first + ".lukas");
    const actual = join(dir, "stored-archive");
    renameSync(path, actual);
    try {
      symlinkSync(actual, path);
      assert.notEqual(run(["verify", first]).status, 0);
    } finally { renameSync(actual, path); }
  });
  await check("Changed file is noticeable", async () => {
    const f = join(dir, first + ".lukas");
    const orig = readFileSync(f);
    const bad = Buffer.from(orig);
    bad[bad.length - 40] ^= 1;
    writeFileSync(f, bad);
    assert.match(run(["verify", first]).stderr, /Archive changed/);
    writeFileSync(f, orig);
  });
  await check("The wrong key is not decrypted", async () => {
    const r = run(["verify", first], { ENTERPRISE_BACKUP_KEY: crypto.randomBytes(32).toString("hex") });
    assert.notEqual(r.status, 0);
  });
  await check("renamed file is not accepted as another backup", async () => {
    const fake = crypto.randomUUID();
    copyFileSync(join(dir, first + ".lukas"), join(dir, fake + ".lukas"));
    const r = run(["verify", fake]);
    assert.notEqual(r.status, 0, "ID ist an den Inhalt gebunden");
    rmSync(join(dir, fake + ".lukas"));
  });
  await check("pg_dump of another main version is rejected", async () => {
    const fake = mkdtempSync(join(tmpdir(), "lukas-pgbin-"));
    for (const tool of ["pg_dump", "pg_restore"])
      writeFileSync(join(fake, tool), "#!/bin/sh\necho '" + tool + " (PostgreSQL) 99.0'\n", { mode: 0o755 });
    const r = run(["create"], { ENTERPRISE_PG_BIN: fake });
    rmSync(fake, { recursive: true, force: true });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /to match the server/);
  });
  await check("Invalid ID rejected", async () => {
    assert.match(run(["verify", "../etc/passwd"]).stderr, /Invalid snapshot ID/);
  });
  await check("Keeping the latest two", async () => {
    const second = okRun(["create"]);
    const third = okRun(["create"]);
    const files = readdirSync(dir).filter((f) => f.endsWith(".lukas")).sort();
    assert.deepEqual(files, [second + ".lukas", third + ".lukas"].sort());
    const ids = (await c.query("SELECT id::text FROM enterprise_snapshots ORDER BY created_at")).rows.map((r) => r.id);
    assert.deepEqual(ids, [second, third]);
    const list = okRun(["list"]).split("\n");
    assert.equal(list.length, 2);
    assert.ok(list[0].startsWith(third));
  });
  await check("List must be private", async () => {
    chmodSync(dir, 0o755);
    assert.match(run(["create"]).stderr, /Private directory required/);
    chmodSync(dir, 0o700);
  });
  await c.end();
  console.log(`OK — Enterprise-Sicherung: ${ok} Prüfungen mit echtem pg_dump/pg_restore.`);
} finally {
  await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await admin.end();
  rmSync(dir, { recursive: true, force: true });
}

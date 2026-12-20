// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Operator-only PostgreSQL archive utility. Use create, verify, drill and list
 * with the installed database. After a loss, recover-offline restores to
 * a new quarantined database without reading the original server or catalog.
 * See docs/engineering/OFFLINE-RECOVERY.md for the operator procedure.
 */
import { spawnSync } from "node:child_process";
import { createCipheriv, createDecipheriv, randomBytes, randomUUID, createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, lstatSync, unlinkSync, existsSync,
  constants, openSync, fstatSync, closeSync } from "node:fs";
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
  key?.toLowerCase() === env.ENTERPRISE_PLUGIN_KEY?.toLowerCase() ||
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
const [action, arg] = process.argv.slice(2);
const recovery = action === "recover-offline";
const original = recovery ? env.ENTERPRISE_RECOVERY_SOURCE : database;
if (recovery && (database !== "postgres" || !/^[A-Za-z0-9_-]{1,63}$/.test(original || "") ||
    !/^[a-f0-9]{64}$/.test(env.ENTERPRISE_RECOVERY_SHA256 || ""))) {
  throw Error("Use a separate /postgres administration database, ENTERPRISE_RECOVERY_SOURCE and ENTERPRISE_RECOVERY_SHA256");
}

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
  // No output of the tools: it can contain connection data.
  if (r.status !== 0) throw Error(cmd + " failed. Check PostgreSQL tools, permissions and archive size.");
  return r.stdout;
}
const sha = (data) => createHash("sha256").update(data).digest("hex");
const aadFor = (id) => Buffer.from("lukas-enterprise/" + original + "/" + id);

const schema = `CREATE TABLE IF NOT EXISTS enterprise_snapshots (
  id uuid PRIMARY KEY, bytes bigint NOT NULL, digest text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), verified_at timestamptz, restored_at timestamptz)`;

function decrypt(bytes, id) {
  const dec = createDecipheriv("aes-256-gcm", Buffer.from(key, "hex"), bytes.subarray(0, 12));
  dec.setAAD(aadFor(id));
  dec.setAuthTag(bytes.subarray(-16));
  return Buffer.concat([dec.update(bytes.subarray(12, -16)), dec.final()]);
}

// An archive can outlive the source cluster, its catalog and all local files.
// Recover only into a new private database. The operator must keep the original
// digest, database name, ID and archive key independently of this cluster.
async function recoverOffline(source, raw, id) {
  const name = "lukas_recovery_" + randomBytes(12).toString("hex");
  await source.query("CREATE DATABASE " + name + " TEMPLATE template0 ALLOW_CONNECTIONS false");
  try {
    await source.query("REVOKE ALL ON DATABASE " + name + " FROM PUBLIC");
    await source.query("ALTER DATABASE " + name + " ALLOW_CONNECTIONS true");
    const target = new URL(url);
    target.pathname = "/" + name;
    const client = new pg.Client({ connectionString: target.href });
    await client.connect();
    try {
      // Install before unpacking. This marker is independent of the database
      // name and blocks application boot before any migration or background job.
      await client.query("CREATE TABLE public.enterprise_recovery_hold(snapshot uuid PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now())");
      await client.query("INSERT INTO public.enterprise_recovery_hold(snapshot) VALUES ($1)", [id]);
      cli("pg_restore", ["-d", name, "--exit-on-error", "--no-password", "--no-owner", "--no-acl", "--single-transaction"], name, raw);
      const { rows } = await client.query(`SELECT
        (SELECT count(*)::int FROM public.enterprise_users) AS users,
        (SELECT count(*)::int FROM public.enterprise_docs) AS documents,
        (SELECT count(*)::int FROM public.enterprise_events) AS events,
        (SELECT count(*)::int FROM public.enterprise_recovery_hold WHERE snapshot=$1) AS marker`,[id]);
      if (!rows[0].users || rows[0].marker !== 1) throw Error("Incomplete recovery copy");
      await source.query("ALTER DATABASE " + name + " SET default_transaction_read_only TO on");
      return { status:"REVIEW_ONLY", database:name, snapshot:id, counts:rows[0] };
    } finally { await client.end(); }
  } catch (error) {
    // This name is created by this invocation and never supplied externally.
    await source.query("DROP DATABASE IF EXISTS " + name);
    throw error;
  }
}

function archiveBytes(file) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.size < 29 || st.size > max + 28) throw Error("Invalid archive length or type");
    const data = readFileSync(fd);
    const after = fstatSync(fd);
    if (st.size !== data.length || st.ctimeMs !== after.ctimeMs) throw Error("Archive changed");
    return data;
  } finally { closeSync(fd); }
}

const source = new pg.Client({ connectionString: url.href });
await source.connect();
try {
  if (!recovery) {
    if (!(await source.query("SELECT to_regclass('enterprise_users') AS t")).rows[0].t)
      throw Error("Not an enterprise database");
    await source.query(schema);
  }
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
  for (const tool of recovery ? ["pg_restore"] : ["pg_dump", "pg_restore"]) {
    const v = cli(tool, ["--version"], database).toString().match(/PostgreSQL\) (\d+)/);
    // Exactly the same main version: a newer pg_dump writes settings (e.g. transaction_timeout from
    // 17) that an older server refuses when replayed, and then the backup would be unrecoverable.
    if (!v || Number(v[1]) !== major)
      throw Error("Use " + tool + " " + major + " to match the server (set ENTERPRISE_PG_BIN to its directory)");
  }
  // Serialize maintenance within this database.
  await source.query("SELECT pg_advisory_lock(7162035)");
  if (!recovery) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const directory = lstatSync(dir);
  if (!directory.isDirectory() || (directory.mode & 0o077)) throw Error("Private directory required (chmod 700)");
  const id = action === "create" ? randomUUID() : arg;
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id || "")) throw Error("Invalid snapshot ID");
  const file = join(dir, id + ".lukas");
  if (recovery) {
    const bytes = archiveBytes(file);
    if (sha(bytes) !== env.ENTERPRISE_RECOVERY_SHA256) throw Error("Archive changed");
    const raw = decrypt(bytes,id);
    cli("pg_restore", ["--list"], database, raw);
    console.log(JSON.stringify(await recoverOffline(source,raw,id)));
  } else if (action === "create") {
    const raw = cli("pg_dump", ["-Fc", "--no-owner", "--no-acl", "--no-password"], database);
    const iv = randomBytes(12);
    const enc = createCipheriv("aes-256-gcm", Buffer.from(key, "hex"), iv);
    enc.setAAD(aadFor(id));
    const encrypted = Buffer.concat([iv, enc.update(raw), enc.final(), enc.getAuthTag()]);
    writeFileSync(file, encrypted, { flag: "wx", mode: 0o600, flush: true });
    await source.query("INSERT INTO enterprise_snapshots(id,bytes,digest) VALUES($1,$2,$3)", [id, encrypted.length, sha(encrypted)]);
    // Keep the latest ENTERPRISE_BACKUP_KEEP archives.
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
    const bytes = archiveBytes(file);
    const row = (await source.query("SELECT digest FROM enterprise_snapshots WHERE id=$1", [id])).rows[0];
    // A sample can also check an archive without a catalogue entry (after loss of the database).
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
  } else throw Error("Expected create, verify, drill, list or recover-offline");
} finally {
  await source.end().catch(() => {});
}

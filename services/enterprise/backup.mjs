// Operator CLI, never imported by the agent or web server. Small local databases only.
import { spawnSync } from "node:child_process";
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
  createHash,
} from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, statSync } from "node:fs";
import { join, isAbsolute } from "node:path";
import pg from "pg";
const env = process.env,
  tenant = env.ENTERPRISE_TENANT,
  dir = env.ENTERPRISE_BACKUP_DIR;
const url = new URL(env.DATABASE_URL);
const key = env.ENTERPRISE_BACKUP_KEY;
const max = 256 * 1024 * 1024;
if (
  env.ENTERPRISE_ISOLATED_DB !== "true" ||
  !tenant ||
  !dir ||
  !isAbsolute(dir) ||
  !/^[a-f0-9]{64}$/i.test(key || "") ||
  !["localhost", "127.0.0.1"].includes(url.hostname) ||
  url.search ||
  !url.username ||
  !/^\/[A-Za-z0-9_-]+$/.test(url.pathname)
)
  throw Error("Local operator configuration required");
function cli(cmd, args, db, input) {
  const r = spawnSync(cmd, args, {
    input,
    timeout: 120000,
    maxBuffer: max,
    env: {
      PATH: env.PATH,
      PGHOST: url.hostname,
      PGPORT: url.port || "5432",
      PGDATABASE: db,
      PGUSER: decodeURIComponent(url.username),
      PGPASSWORD: decodeURIComponent(url.password),
      PGCONNECT_TIMEOUT: "8",
    },
  });
  if (r.status !== 0)
    throw Error(
      cmd +
        " failed. Check local PostgreSQL tools, permissions and archive size.",
    );
  return r.stdout;
}
const source = new pg.Client({ connectionString: url.href });
const hash = (data) => createHash("sha256").update(data).digest("hex");
const [action, arg] = process.argv.slice(2);
await source.connect();
try {
  if (
    !(
      await source.query(
        "SELECT FROM enterprise_workspace WHERE tenant=$1 AND revision=5",
        [tenant],
      )
    ).rowCount
  )
    throw Error("Workspace mismatch");
  const major = Math.floor(
    Number(
      (await source.query("SHOW server_version_num")).rows[0]
        .server_version_num,
    ) / 10000,
  );
  for (const tool of ["pg_dump", "pg_restore"]) {
    const v = cli(tool, ["--version"], url.pathname.slice(1))
      .toString()
      .match(/PostgreSQL\) (\d+)/);
    if (!v || Number(v[1]) !== major)
      throw Error("Use pg_dump and pg_restore matching PostgreSQL " + major);
  }
  await source.query("SELECT pg_advisory_lock(7162035)");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (statSync(dir).mode & 0o077) throw Error("Private directory required");
  const id = action === "create" ? randomUUID() : arg;
  if (!/^[a-f0-9-]{36}$/.test(id || "")) throw Error("Invalid snapshot ID");
  const file = join(dir, id + ".lukas");
  const aad = Buffer.from(tenant + "/" + id);
  if (action === "create") {
    const raw = cli(
      "pg_dump",
      ["-Fc", "--no-owner", "--no-acl", "--no-password"],
      url.pathname.slice(1),
    );
    const iv = randomBytes(12),
      enc = createCipheriv("aes-256-gcm", Buffer.from(key, "hex"), iv);
    enc.setAAD(aad);
    const encrypted = Buffer.concat([
      iv,
      enc.update(raw),
      enc.final(),
      enc.getAuthTag(),
    ]);
    writeFileSync(file, encrypted, { flag: "wx", mode: 0o600, flush: true });
    await source.query(
      "INSERT INTO enterprise_snapshots(id,bytes,digest) VALUES($1,$2,$3)",
      [id, encrypted.length, hash(encrypted)],
    );
    console.log(id);
  } else if (["verify", "drill"].includes(action)) {
    if (statSync(file).size > max + 28) throw Error("Archive too large");
    const bytes = readFileSync(file);
    const row = (
      await source.query(
        "SELECT digest FROM enterprise_snapshots WHERE id=$1",
        [id],
      )
    ).rows[0];
    // A drill can also validate a recovered archive against its key after catalog loss.
    if (row && hash(bytes) !== row.digest) throw Error("Archive changed");
    const dec = createDecipheriv(
      "aes-256-gcm",
      Buffer.from(key, "hex"),
      bytes.subarray(0, 12),
    );
    dec.setAAD(aad);
    dec.setAuthTag(bytes.subarray(-16));
    const raw = Buffer.concat([
      dec.update(bytes.subarray(12, -16)),
      dec.final(),
    ]);
    cli("pg_restore", ["--list"], url.pathname.slice(1), raw);
    await source.query(
      "UPDATE enterprise_snapshots SET verified_at=now() WHERE id=$1",
      [id],
    );
    if (action === "drill") {
      const name = "lukas_drill_" + randomBytes(12).toString("hex");
      await source.query("CREATE DATABASE " + name + " TEMPLATE template0");
      try {
        cli(
          "pg_restore",
          [
            "-d",
            name,
            "--exit-on-error",
            "--no-password",
            "--no-owner",
            "--no-acl",
            "--single-transaction",
          ],
          name,
          raw,
        );
        const dest = new URL(url);
        dest.pathname = "/" + name;
        const tmp = new pg.Client({ connectionString: dest.href });
        await tmp.connect();
        try {
          if (
            !(
              await tmp.query(
                "SELECT FROM enterprise_workspace WHERE tenant=$1 AND revision=5",
                [tenant],
              )
            ).rowCount
          )
            throw Error("Restored workspace mismatch");
          await tmp.query(
            "SELECT count(*) FROM enterprise_docs UNION ALL SELECT count(*) FROM enterprise_users UNION ALL SELECT count(*) FROM enterprise_jobs",
          );
        } finally {
          await tmp.end();
        }
      } finally {
        await source.query("DROP DATABASE " + name);
      }
      await source.query(
        "UPDATE enterprise_snapshots SET restored_at=now() WHERE id=$1",
        [id],
      );
    }
    console.log(action + " OK");
  } else throw Error("Expected create, verify or drill");
} finally {
  await source.end();
}

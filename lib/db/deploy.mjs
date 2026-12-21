// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Apply the same ordered SQL and hashes as Drizzle. Keep discovery, adoption,
// DDL and journal writes on one client under a transaction-scoped lock. A
// second process must see the first commit before it decides what to run.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { readMigrationFiles } from "drizzle-orm/migrator";
import pg from "pg";

const folder = fileURLToPath(new URL("./migrations/", import.meta.url));
const history = '"drizzle"."__drizzle_migrations"';
class SchemaError extends Error {}

function plan() {
  const { entries } = JSON.parse(
    readFileSync(new URL("./migrations/meta/_journal.json", import.meta.url), "utf8"),
  );
  if (
    !Array.isArray(entries) ||
    !entries.length ||
    entries.some(
      ({ idx, tag, when }, i) =>
        idx !== i ||
        !/^[0-9]{4}_[a-z0-9_]+$/.test(tag) ||
        !Number.isSafeInteger(when) ||
        when <= (entries[i - 1]?.when ?? 0),
    )
  )
    throw new SchemaError("Invalid local migration journal.");
  const files = readMigrationFiles({ migrationsFolder: folder });
  if (files.length !== entries.length || files.some((f, i) => f.folderMillis !== entries[i].when))
    throw new SchemaError("Migration files changed during startup.");
  return files.map((migration, i) => ({ ...migration, tag: entries[i].tag, index: i }));
}

function matches(entry, row) {
  if (!entry || String(entry.folderMillis) !== String(row.created_at)) return false;
  if (entry.hash === row.hash) return true;
  // Before the LF-only checkout rule, a release could be installed from
  // Windows and later resumed on Linux. Only accept the two known serializations
  // of the exact legacy SQL. Never rewrite its original journal digest.
  if (entry.index >= 32) return false;
  const lf = entry.sql.join("--> statement-breakpoint").replace(/\r\n/g, "\n");
  return [lf, lf.replace(/\n/g, "\r\n")].some(
    (source) => createHash("sha256").update(source).digest("hex") === row.hash,
  );
}

async function record(client, entry) {
  await client.query(`INSERT INTO ${history} (hash,created_at) VALUES($1,$2)`, [
    entry.hash,
    entry.folderMillis,
  ]);
}

async function adopt(client, entries) {
  // Early db:push releases did not record migrations. Adopt only a contiguous
  // prefix of unconditional CREATE TABLE / ADD COLUMN statements. Replay later
  // idempotent migrations, indexes and data changes from the first boundary.
  const columns = (
    await client.query(`SELECT table_name,column_name FROM information_schema.columns
    WHERE table_schema='public' AND (left(table_name,6)='lukas_' OR table_name IN ('trades','bankroll_history'))`)
  ).rows;
  if (!columns.length) return 0;
  const tables = new Set(columns.map((row) => row.table_name));
  const fields = new Set(columns.map((row) => row.table_name + "." + row.column_name));
  let count = 0;
  for (const entry of entries) {
    const source = entry.sql.join("\n");
    const required = new Map();
    for (const [, table] of source.matchAll(/CREATE TABLE\s+"([^"]+)"/gi))
      required.set(table, tables.has(table));
    for (const [, table, column] of source.matchAll(/ALTER TABLE\s+"([^"]+)"\s+ADD COLUMN\s+"([^"]+)"/gi)) {
      const name = table + "." + column;
      required.set(name, fields.has(name));
    }
    const missing = [...required.keys()].filter((name) => !required.get(name));
    if (missing.length === required.size) break;
    if (missing.length) {
      // Only local migration identifiers are safe to include in a diagnostic.
      throw new SchemaError(
        `Partial migration ${entry.tag}. Missing ${missing.join(", ")}. Inspect a backup before retrying.`,
      );
    }
    await record(client, entry);
    count++;
  }
  return count;
}

async function apply(client, entries, allowAdoption) {
  await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
  try {
    // Limit the wait for peer starters. The server releases this lock on
    // COMMIT, ROLLBACK or disconnect, including a killed migration process.
    await client.query("SET LOCAL lock_timeout='60s'");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('lukas:public:schema',0))");
    await client.query("SET LOCAL lock_timeout TO DEFAULT");
    await client.query("SET LOCAL search_path TO public");
    await client.query('CREATE SCHEMA IF NOT EXISTS "drizzle"');
    await client.query(
      `CREATE TABLE IF NOT EXISTS ${history} (id serial PRIMARY KEY,hash text NOT NULL,created_at bigint)`,
    );
    const installed = (await client.query(`SELECT hash,created_at FROM ${history} ORDER BY created_at,id`))
      .rows;
    // Keep exact duplicates from historical concurrent launches for review.
    // They never count as additional migrations or authorize skipping a gap.
    let start = 0,
      duplicates = 0;
    for (const row of installed) {
      if (start && matches(entries[start - 1], row)) {
        duplicates++;
        continue;
      }
      const next = entries[start];
      if (!matches(next, row))
        throw new SchemaError(
          "Migration history is not a matching release prefix. Review the journal on an isolated copy.",
        );
      start++;
    }
    const adopted = !installed.length && allowAdoption ? await adopt(client, entries) : 0;
    start += adopted;
    const pending = entries.slice(start);
    for (const entry of pending) {
      for (const sql of entry.sql) if (sql.trim()) await client.query(sql);
      await record(client, entry);
    }
    await client.query("COMMIT");
    if (duplicates)
      console.warn(
        `Preserved ${duplicates} duplicate migration records. Review the original journal separately.`,
      );
    console.log(
      `Database ready. ${start - adopted} previous, ${adopted} adopted, ${pending.length} applied.`,
    );
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  }
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new SchemaError("DATABASE_URL is required.");
  const entries = plan();
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 15000 });
  try {
    await client.connect();
    await apply(client, entries, !process.argv.includes("--migrate-only"));
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  const code = /^[A-Z0-9_]{3,30}$/.test(err?.code) ? " (" + err.code + ")" : "";
  const reason = err instanceof SchemaError ? " " + err.message : code;
  console.error("Schema setup failed." + reason);
  process.exitCode = 1;
});

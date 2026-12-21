// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Compare fresh installs, schema adoption and a partial upgrade through the
// deployment command. Never point a schema push at a named or shared database.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { withTestDatabase } from "./disposable.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const root = join(here, "../..");
const migrations = join(here, "migrations");
const journal = JSON.parse(readFileSync(join(migrations, "meta/_journal.json"), "utf8"));

async function connect(url, work) {
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 10000 });
  await client.connect();
  try { return await work(client); } finally { await client.end(); }
}

function run(url, operation) {
  const push = operation === "push";
  const command = push ? "npx" : "npm";
  const args = push ? ["drizzle-kit", "push", "--force", "--config", "./drizzle.config.ts"] : ["run", "db:deploy"];
  const env = { DATABASE_URL: url, npm_config_offline: "true", npm_config_update_notifier: "false" };
  for (const key of ["PATH", "HOME", "LANG", "TMPDIR", "TMP", "TEMP", "SystemRoot", "npm_config_cache"]) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  const result = spawnSync(command, args, { cwd: push ? here : root, encoding: "utf8", env, timeout: 120000 });
  // Do not echo connection strings, database content or the child environment.
  if (result.status !== 0 || result.error)
    throw Error(operation + " failed on the test database (" + (result.error?.code ?? result.signal ?? result.status) + ")");
}

async function fingerprint(url) {
  return connect(url, async client => (await client.query(`
    SELECT table_name, column_name, data_type, is_nullable
      FROM information_schema.columns WHERE table_schema='public'
      ORDER BY table_name, column_name`)).rows);
}

async function history(url) {
  return connect(url, async client => (await client.query(
    "SELECT hash, created_at FROM drizzle.__drizzle_migrations ORDER BY id",
  )).rows);
}

async function runChecks() {
  const expected = await withTestDatabase(async url => {
    run(url, "push");
    return fingerprint(url);
  });
  assert(expected.length > 0, "Empty reference schema");
  const deployed = await withTestDatabase(async url => {
    run(url, "deploy");
    assert.deepEqual(await fingerprint(url), expected, "Fresh installation differs from the schema");
    return history(url);
  });
  assert.equal(deployed.length, journal.entries.length);
  console.log(`PASS new installation, ${expected.length} columns and ${deployed.length} migrations`);

  await withTestDatabase(async url => {
    run(url, "push");
    for (let step = 0; step < 2; step++) {
      run(url, "deploy");
      assert.deepEqual(await fingerprint(url), expected, "Adoption or repeated deploy changed the schema");
      assert.deepEqual(await history(url), deployed, "Migration journal differs from fresh deployment");
    }
  });
  console.log("PASS adoption of a pushed schema and repeated deployment");

  await withTestDatabase(async url => {
    const first = readFileSync(join(migrations, journal.entries[0].tag + ".sql"), "utf8");
    await connect(url, async client => {
      for (const statement of first.split("--> statement-breakpoint")) if (statement.trim()) await client.query(statement);
      await client.query(`INSERT INTO lukas_tageskosten(tag,provider,model,rein,raus,aufrufe)
        VALUES ('2026-10-04','openai','migration-test',1200000,200000,4)`);
    });
    run(url, "deploy");
    assert.deepEqual(await fingerprint(url), expected, "Partial upgrade differs from the schema");
    assert.deepEqual(await history(url), deployed, "Partial upgrade has a different migration journal");
    await connect(url, async client => {
      const historical = await client.query(
        "SELECT quelle, rein, raus, aufrufe FROM lukas_tageskosten WHERE model='migration-test'",
      );
      assert.deepEqual(historical.rows, [{ quelle: "unzugeordnet", rein: 1200000, raus: 200000, aufrufe: 4 }]);
      await client.query(`INSERT INTO lukas_tageskosten(tag,provider,model,quelle,rein)
        VALUES ('2026-10-04','openai','migration-test','chat',10), ('2026-10-04','openai','migration-test','autonomie',20)`);
      const totals = await client.query(
        "SELECT count(*)::int AS n, sum(rein)::int AS tokens FROM lukas_tageskosten WHERE model='migration-test'",
      );
      assert.deepEqual(totals.rows, [{ n: 3, tokens: 1200030 }]);
    });
  });
  console.log("PASS partial upgrade preserves unattributed tokens and separate usage totals");
}

runChecks().catch(error => {
  console.error("Migration check failed", error.message);
  process.exitCode = 1;
});

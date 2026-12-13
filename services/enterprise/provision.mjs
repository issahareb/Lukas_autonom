import pg from "pg";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
const tenant = process.env.ENTERPRISE_TENANT;
if (
  !/^[a-z][a-z0-9-]{2,62}$/.test(tenant ?? "") ||
  process.env.ENTERPRISE_ISOLATED_DB !== "true" ||
  !process.env.DATABASE_URL
)
  throw Error("Dedicated tenant database required");
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  await client.query("SELECT pg_advisory_lock(7162035)");
  const {
    rows: [db],
  } = await client.query(
    "SELECT to_regclass('enterprise_workspace') AS marker, exists(select from pg_tables where schemaname not in ('pg_catalog','information_schema')) AS used",
  );
  if (!db.marker) {
    if (db.used)
      throw Error(
        "Refusing unbound non-empty database. Provision a fresh database.",
      );
    await client.query("BEGIN");
    await client.query(
      "CREATE TABLE enterprise_workspace(singleton boolean primary key default true check(singleton),tenant text unique not null,expires timestamptz not null,revision int not null default 0)",
    );
    await client.query(
      "INSERT INTO enterprise_workspace(tenant,expires) VALUES($1,$2)",
      [tenant, process.env.ENTERPRISE_EXPIRES_AT || "infinity"],
    );
    await client.query("COMMIT");
  }
  if (
    !(
      await client.query(
        "select from enterprise_workspace where tenant=$1 and expires>now()",
        [tenant],
      )
    ).rowCount
  )
    throw Error("Workspace mismatch or expired");
  if (spawnSync("npm", ["run", "db:deploy"], { stdio: "inherit" }).status !== 0)
    throw Error("Runtime migration failed");
  const {
    rows: [{ revision }],
  } = await client.query("select revision from enterprise_workspace");
  if (revision === 0)
    await client.query(
      readFileSync(new URL("./001.sql", import.meta.url), "utf8"),
    );
  if (revision < 2)
    await client.query(
      readFileSync(new URL("./002.sql", import.meta.url), "utf8"),
    );
  if (revision < 3)
    await client.query(
      readFileSync(new URL("./003.sql", import.meta.url), "utf8"),
    );
  if (revision < 4)
    await client.query(
      readFileSync(new URL("./004.sql", import.meta.url), "utf8"),
    );
  if (revision < 5)
    await client.query(
      readFileSync(new URL("./005.sql", import.meta.url), "utf8"),
    );
} finally {
  await client.end();
}

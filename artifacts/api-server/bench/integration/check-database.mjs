// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Confirm the actual engine before applying the first migration.
import pg from "pg";
import { realpathSync } from "node:fs";
const url = process.env.BENCH_DATABASE_URL;
const expected = process.env.BENCH_ENGINE;
if (!url) throw Error("An explicit disposable database connection is required.");
const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 10000, query_timeout: 10000 });
try {
  await client.connect();
  const version = (await client.query("SELECT version() AS version")).rows[0].version;
  const engine = /PGlite/i.test(version) ? "pglite" : "postgres";
  if (expected && expected !== engine) throw Error("engine mismatch");
  if (process.env.BENCH_CLUSTER_PATH) {
    const { data_directory } = (await client.query("SHOW data_directory")).rows[0];
    if (realpathSync(data_directory) !== realpathSync(process.env.BENCH_CLUSTER_PATH))
      throw Error("cluster mismatch");
  }
  console.log(engine);
} catch {
  console.error("Test database unavailable or unexpected engine or cluster. No migrations were started.");
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}

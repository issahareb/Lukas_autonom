// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Never reuse or drop a database by a fixed name or PID. Competing jobs
// can have the same PID in separate containers.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import pg from "pg";

export function testAdministrator(input) {
  let url;
  try { url = new URL(input); } catch { throw Error("Set ADMIN_DATABASE_URL to a disposable local PostgreSQL cluster"); }
  assert(["postgresql:", "postgres:"].includes(url.protocol) &&
    ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) &&
    url.pathname === "/postgres" && !url.search && !url.hash,
  "Use a dedicated loopback PostgreSQL cluster with /postgres and no connection options");
  if (url.hostname === "localhost") url.hostname = "127.0.0.1";
  return url;
}

export async function createTestDatabase(input = process.env.ADMIN_DATABASE_URL) {
  return allocate(testAdministrator(input));
}

// Unlike the local test suite, the operator-run backup tool also supports
// a remote staging server. Its caller supplies the explicit admin connection.
export async function createRestoreProbe(input) {
  const url = new URL(input);
  assert(["postgresql:", "postgres:"].includes(url.protocol) && url.hostname && !url.hash);
  assert([...url.searchParams.keys()].every(key => !["database", "dbname", "host", "hostaddr",
    "service", "servicefile", "user", "password", "passfile"].includes(key.toLowerCase())),
  "Set backup credentials and the target in the connection URL, not in query overrides");
  return allocate(url);
}

async function allocate(url) {
  const admin = new pg.Client({ connectionString: url.href, connectionTimeoutMillis: 10000 });
  const name = "offline_" + randomUUID().replaceAll("-", "");
  let lost = false;
  admin.on("error", () => { lost = true; });
  const identity = async () => {
    const { rows } = await admin.query(
      "SELECT oid FROM pg_database WHERE datname=$1 AND datdba=(SELECT oid FROM pg_roles WHERE rolname=current_user)",
      [name],
    );
    return rows[0]?.oid;
  };
  let created;
  try {
    await admin.connect();
    await admin.query("CREATE DATABASE " + name + " TEMPLATE template0");
    created = await identity();
    assert(created, "Cannot identify test database. Clean up the disposable cluster manually.");
    await admin.query("REVOKE ALL ON DATABASE " + name + " FROM PUBLIC");
  } catch (error) {
    // A failed CREATE or ambiguous response does not establish ownership.
    await admin.end().catch(() => {});
    throw error;
  }
  url.pathname = "/" + name;
  let closed = false;
  return Object.freeze({
    url: url.href,
    async close() {
      if (closed) return;
      closed = true;
      try {
        assert(!lost, "Lost the administrator session. Leaving the test database untouched.");
        // Give application pools time to finish disconnecting before drop.
        for (let i = 0; i < 50; i++) {
          const { rows } = await admin.query("SELECT 1 FROM pg_stat_activity WHERE datid=$1 LIMIT 1", [created]);
          if (rows.length === 0) break;
          await wait(100);
        }
        assert((await identity()) === created, "Test database identity changed. Refusing cleanup.");
        await admin.query("DROP DATABASE " + name + " WITH (FORCE)");
      } finally { await admin.end(); }
    },
  });
}

export async function withTestDatabase(work) {
  const database = await createTestDatabase();
  try { return await work(database.url); } finally { await database.close(); }
}

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Two disposable databases with distinct, restricted application roles.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import pg from "pg";
import { isolatedFixture } from "../../../../services/enterprise/isolated-fixture.mjs";
import { privateUrl, withPostgres } from "./postgres.mjs";
import { observe } from "./soak-log.mjs";

const test = observe("roles", [
  "artifacts/api-server/bench/regression/role-soak.mjs", "artifacts/api-server/bench/regression/postgres.mjs",
  "services/enterprise/server.mjs", "services/enterprise/isolated-fixture.mjs", "services/enterprise/access-policy.mjs",
]);
const admin = new pg.Client({ connectionString: privateUrl(process.env.ADMIN_DATABASE_URL, true).href });
let sqlDenials = 0, suspensions = 0;

async function installation(name, work) {
  const role = "soak_" + randomBytes(15).toString("hex");
  const password = randomBytes(28).toString("hex");
  await admin.query("CREATE ROLE " + role + " LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '" + password + "'");
  try {
    await withPostgres(async (db, url) => {
      const conn = privateUrl(url);
      const database = conn.pathname.slice(1);
      await db.query("REVOKE ALL ON DATABASE " + database + " FROM PUBLIC");
      await db.query("GRANT CONNECT, CREATE ON DATABASE " + database + " TO " + role);
      const check = await db.query("SELECT rolsuper,rolcreatedb,rolcreaterole,rolbypassrls,rolreplication FROM pg_roles WHERE rolname=$1", [role]);
      assert(check.rowCount === 1 && Object.values(check.rows[0]).every(flag => flag === false));
      conn.username = role;
      conn.password = password;
      const previous = process.env.DATABASE_URL;
      let instance;
      try {
        process.env.DATABASE_URL = conn.href;
        instance = await isolatedFixture();
      } finally {
        if (previous === undefined) delete process.env.DATABASE_URL;
        else process.env.DATABASE_URL = previous;
      }
      try {
        await instance.start({ limit: 3 });
        const call = async (path, status, token, body) =>
          (await test.checked(() => instance.call(path, token, body), status)).data;
        const staff = (await test.checked(() => instance.create("Employee " + name), 201)).data;
        const doc = { title: "Test " + name, source: "fixture:synthetic", content: "Fictional " + name,
          userIds: [staff.id], roles: [], expected: null };
        await call("/api/docs", 201, instance.owner, doc);
        await work({ call, instance, staff, conn, doc });
      } finally { await instance.close(); }
    }, { migrate: false });
  } finally { await admin.query("DROP ROLE " + role); }
}

async function verify(view, other) {
  const { call, instance, staff, conn, doc } = view;
  const wrong = new URL(conn.href);
  wrong.pathname = other.conn.pathname;
  const outsider = new pg.Client({ connectionString: wrong.href, connectionTimeoutMillis: 5000 });
  try {
    await assert.rejects(outsider.connect(), error => error.code === "42501");
    sqlDenials++;
  } finally { await outsider.end(); }
  assert.equal((await call("/health", 200)).ok, true);
  const own = await call("/api/state", 200, staff.token);
  const owner = await call("/api/state", 200, instance.owner);
  assert.deepEqual(own.users, []);
  assert.equal(own.user.role, "employee");
  assert.deepEqual(own.docs.map(d => d.title), [doc.title]);
  assert.deepEqual(owner.docs.map(d => d.title), [doc.title]);
  assert.equal(owner.accountCapacity.used, 2);
  await call("/api/state", 401, other.staff.token);
  await call("/api/state", 401, other.instance.owner);
  await call("/api/users/update", 403, staff.token, { id: staff.id, role: "admin", active: true, agents: [] });
}

await admin.connect();
try {
  await installation("A", a => installation("B", async b => {
    await test.run(async (i, restart) => {
      const { call, instance, staff } = i % 2 ? a : b;
      if (restart) {
        const previous = instance.pid;
        await instance.start({ limit: 3 });
        assert.notEqual(instance.pid, previous);
      }
      await Promise.all([verify(a, b), verify(b, a)]);
      const change = (role, active = true) => call("/api/users/update", 200, instance.owner,
        { id: staff.id, role, active, agents: [], slackId: "" });
      await change("admin");
      const elevated = await call("/api/state", 200, staff.token);
      assert.equal(elevated.user.role, "admin");
      assert(elevated.users.some(u => u.id === "owner"));
      await change("employee", false);
      await call("/api/state", 401, staff.token);
      suspensions++;
      await change("employee");
      const restored = await call("/api/state", 200, staff.token);
      assert.deepEqual(restored.users, []);
      assert.equal(restored.user.role, "employee");
      return { sqlDenials, suspensions };
    }, async () => {});
  }));
} finally { await admin.end(); }

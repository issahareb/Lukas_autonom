// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { test } from "node:test";
import pg from "pg";
import { createTestDatabase, testAdministrator } from "./disposable.mjs";

const local = "postgresql://tester@localhost:5432/postgres";
test("integration scripts require an explicit disposable loopback URL", () => {
  assert.equal(testAdministrator(local).hostname, "127.0.0.1");
  for (const target of [undefined, "", "postgresql://db.example.org/postgres",
    local + "?host=example.org", local + "#other", local + "/schema",
    local.replace("/postgres", "/customer"), "https://localhost/postgres"]) {
    assert.throws(() => testAdministrator(target), /loopback|disposable/);
  }
});

function simulate(t, { collide, replaced, noOwner } = {}) {
  const effects = [];
  let reads = 0;
  t.mock.method(pg.Client.prototype, "connect", async () => {});
  t.mock.method(pg.Client.prototype, "end", async () => { effects.push("end"); });
  t.mock.method(pg.Client.prototype, "query", async sql => {
    if (sql.includes("FROM pg_stat_activity")) return { rows: [] };
    if (sql.includes("FROM pg_database")) {
      reads++;
      return { rows: noOwner ? [] : [{ oid: reads > 1 && replaced ? 43 : 42 }] };
    }
    effects.push(sql);
    if (collide && sql.startsWith("CREATE DATABASE")) throw Error("database already exists");
    return { rows: [] };
  });
  return effects;
}

test("a name collision cannot grant cleanup rights", async t => {
  const log = simulate(t, { collide: true });
  await assert.rejects(createTestDatabase(local), /already exists/);
  assert.match(log[0], /^CREATE DATABASE offline_[a-f0-9]{32} TEMPLATE template0$/);
  assert.deepEqual(log.slice(1), ["end"]);
});
test("no identifiable ownership means no cleanup", async t => {
  const log = simulate(t, { noOwner: true });
  await assert.rejects(createTestDatabase(local), /Cannot identify/);
  assert.deepEqual(log.slice(1), ["end"]);
});
test("a replacement with the same name is left intact", async t => {
  const log = simulate(t, { replaced: true });
  const fixture = await createTestDatabase(local);
  await assert.rejects(fixture.close(), /identity changed/);
  assert.equal(log.some(line => line.includes("DROP")), false);
  assert.equal(log.at(-1), "end");
});
test("concurrent test jobs own distinct databases and can close each only once", async t => {
  const log = simulate(t);
  const a = await createTestDatabase(local);
  const b = await createTestDatabase(local);
  const names = [a, b].map(db => new URL(db.url).pathname.slice(1));
  assert.notEqual(names[0], names[1]);
  await a.close();
  await a.close();
  await b.close();
  assert.deepEqual(log.filter(line => line.includes("DROP")),
    names.map(name => "DROP DATABASE " + name + " WITH (FORCE)"));
  for (const name of names) assert(log.includes("REVOKE ALL ON DATABASE " + name + " FROM PUBLIC"));
});

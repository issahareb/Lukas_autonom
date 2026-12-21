// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Two live application processes and two throwaway PostgreSQL schemas.
// The longer mode repeats the same assertions over real elapsed time.
import assert from "node:assert/strict";
import { duration, observationSignal, runHeader, sourceDigests } from "./isolation-evidence.mjs";
import { setTimeout as wait } from "node:timers/promises";
import { isolatedFixture } from "./isolated-fixture.mjs";

const seconds = duration(process.env.ENTERPRISE_TEST_SECONDS);
const signal = observationSignal();
const hashes = sourceDigests();
const fixtures = [], tenants = [];
const startedUtc = new Date().toISOString();
const started = performance.now();
const stats = { cycles: 0, requests: 0, restarted: 0, denied: 0, transfers: 0, maxRequestMs: 0 };
async function checked(response, status) {
  const before = performance.now();
  const result = await response;
  stats.maxRequestMs = Math.max(stats.maxRequestMs, Math.ceil(performance.now() - before));
  assert.equal(result.status, status);
  stats.requests++;
  if (status >= 400) stats.denied++;
  return result.data;
}

async function setup(name) {
  const instance = await isolatedFixture();
  fixtures.push(instance);
  await instance.start({ limit: 3 });
  const a = await checked(instance.create("First"), 201);
  const b = await checked(instance.create("Second"), 201);
  const doc = { title: "Test " + name, source: "fixture:private", content: "Synthetic " + name, roles: [] };
  const put = user => ({ ...doc, userIds: [user.id], expected: null });
  await checked(instance.call("/api/docs", a.token, put(b)), 403);
  const { id } = await checked(instance.call("/api/docs", instance.owner, put(a)), 201);
  await checked(instance.call("/api/users/update", a.token, {
    id: b.id, role: "employee", active: false, agents: [],
  }), 403);
  tenants.push({ instance, a, b, put, doc, id, revision: 1 });
}

async function checkTenant(tenant, other) {
  const { instance, a, b, revision, doc, id } = tenant;
  const [first, second, admin, , , health] = await Promise.all([
    checked(instance.call("/api/state", a.token), 200),
    checked(instance.call("/api/state", b.token), 200),
    checked(instance.call("/api/state"), 200),
    checked(instance.call("/api/state", other.a.token), 401),
    checked(instance.call("/api/state", other.instance.owner), 401),
    checked(instance.call("/health"), 200),
  ]);
  assert.equal(health.ok, true);
  assert.equal(admin.accountCapacity.used, 3);
  assert.equal(admin.docs.length, 1);
  assert.equal(admin.docs[0].title, doc.title);
  assert.equal(admin.runs.length, 0);
  for (const [view, person] of [[first, a], [second, b]]) {
    assert.equal(view.user.id, person.id);
    assert.deepEqual(view.users, []);
    assert.equal(view.accountCapacity, undefined);
    assert(view.events.every(e => e.user_id === person.id));
    assert.deepEqual(view.runs, []);
    const expected = (revision % 2 ? a : b) === person ? [[id, doc.title, revision]] : [];
    assert.deepEqual(view.docs.map(d => [d.id, d.title, d.revision]), expected);
  }
}

async function transfer(tenant) {
  const { instance, a, b, put, revision, id } = tenant;
  const change = { ...put(revision % 2 ? b : a), expected: { id, revision } };
  await checked(instance.call("/api/docs", instance.owner, change), 201);
  await checked(instance.call("/api/docs", instance.owner, change), 409);
  tenant.revision++;
  stats.transfers++;
}

const age = () => (performance.now() - started) / 1000;
const report = status => console.log(JSON.stringify({
  status, utc: new Date().toISOString(), elapsedSeconds: Math.floor(age()), ...stats,
}));
try {
  console.log(JSON.stringify({ ...runHeader(), startedUtc, node: process.version, seconds, sourceSha256: hashes }));
  await setup("A");
  await setup("B");
  const [left, right] = tenants;
  let nextRestart = 900, nextReport = 60;
  const stopAt = age() + seconds;
  do {
    signal.throwIfAborted();
    if (stats.cycles === 1 || age() >= nextRestart) {
      const was = left.instance.pid;
      await left.instance.start({ limit: 3 });
      assert.notEqual(was, left.instance.pid);
      stats.restarted++;
      if (age() >= nextRestart) nextRestart = age() + 900;
    }
    await Promise.all([checkTenant(left, right), checkTenant(right, left)]);
    if (stats.cycles % 20 === 0) await transfer(left);
    stats.cycles++;
    if (age() >= nextReport) { report("running"); nextReport = age() + 60; }
    if (stats.cycles >= 3 && age() >= stopAt) break;
    if (seconds > 0) await wait(Math.max(0, Math.min(5000, (stopAt - age()) * 1000)), undefined, { signal });
  } while (true);
  await Promise.all([checkTenant(left, right), checkTenant(right, left)]);
  await checked(left.instance.edit(left.b.id, false), 200);
  await checked(left.instance.call("/api/state", left.b.token), 401);
  await checked(left.instance.call("/api/state", left.a.token), 200);
  await checkTenant(right, left);
  assert.deepEqual(sourceDigests(), hashes, "Code changed during the test");
} finally {
  await Promise.all(fixtures.map(instance => instance.close()));
}
signal.throwIfAborted();
report("passed");

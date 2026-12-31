// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { accountLimit } from "./account-capacity.mjs";
import { fitsDaily, runLimits } from "./run-limits.mjs";
import { isolatedFixture } from "./isolated-fixture.mjs";

assert.equal(accountLimit(), null);
assert.equal(accountLimit("unlimited"), null);
assert.equal(accountLimit("11"), 11);
for (const value of ["", " ", "0", "-1", "1.5", "1e2", "12users", "001", "9007199254740992"])
  assert.throws(() => accountLimit(value), /ENTERPRISE_ACCOUNT_LIMIT/);

for (const key of ["ENTERPRISE_RUNS_PER_USER_DAY", "ENTERPRISE_RUNS_PER_DAY", "ENTERPRISE_PARALLEL_RUNS"]) {
  for (const raw of ["", "0", "01", "-1", "1.5", "1e2", "2147483648", "unlimited"])
    assert.throws(() => runLimits({[key]: raw}), new RegExp(key));
  assert.deepEqual(runLimits({[key]: "500"}, true), runLimits());
}
assert.ok(fitsDaily(runLimits(), {own: 8, total: 38}, 2));
assert.ok(!fitsDaily(runLimits(), {own: 9, total: 38}, 2));
assert.ok(!fitsDaily(runLimits(), {own: 8, total: 39}, 2));
const app = await isolatedFixture();
const capacity = async () => (await app.call("/api/state")).data.accountCapacity;
const inviteKey = randomBytes(32).toString("hex");
const invite = createHash("sha256").update(inviteKey).digest("hex");
try {
  await app.start({ limit: 3, invite });
  assert.deepEqual(await capacity(), { used: 2, limit: 3 });
  const a = await app.create("Standard");
  assert.equal(a.status, 201);
  const b = await app.create("No room");
  assert.equal(b.status, 409);
  assert.equal(b.data.code, "account_limit");
  assert.equal(b.data.token, undefined);
  assert.equal((await app.call("/api/state", a.data.token)).data.accountCapacity, undefined);
  assert.equal((await app.call("/api/state", inviteKey)).status, 200);
  assert.deepEqual(await capacity(), { used: 3, limit: 3 });
  assert.equal((await app.edit(a.data.id, false)).status, 200);
  const trial = await app.create("Pending", { trial48h: true });
  assert.equal(trial.status, 201);
  assert.equal((await app.edit(a.data.id, true)).status, 409);
  assert.equal((await app.call("/api/state", a.data.token)).status, 401);
  assert.equal((await app.edit(trial.data.id, false)).status, 200);
  const requests = await Promise.all([
    app.edit(a.data.id, true), app.edit(trial.data.id, true), app.create("Contender A"), app.create("Contender B"),
  ]);
  assert.equal(requests.filter(r => r.status === 200 || r.status === 201).length, 1);
  assert.equal(requests.filter(r => r.status === 409).length, 3);
  assert.deepEqual(await capacity(), { used: 3, limit: 3 });
  await app.start({ limit: 2, invite });
  assert.deepEqual(await capacity(), { used: 3, limit: 2 });
  assert.equal((await app.create("Over capacity")).status, 409);
  const seated = (await app.call("/api/state")).data.users.find(u => u.active && u.id !== "owner" && !u.activated_at);
  assert.ok(seated);
  assert.equal((await app.edit(seated.id, true)).status, 200);
  assert.equal((await app.edit(seated.id, false)).status, 200);
  assert.deepEqual(await capacity(), { used: 2, limit: 2 });
  assert.equal((await app.edit(seated.id, true)).status, 409);
  await app.expire((await app.call("/api/state", inviteKey)).data.user.id);
  assert.equal((await app.call("/api/state", inviteKey)).status, 401);
  assert.equal((await app.edit(seated.id, true)).status, 200);
  await assert.rejects(app.start({ limit: 2, invite: randomBytes(32).toString("hex") }), /exited/);
  await app.start({ limit: 2, invite });
  assert.deepEqual(await capacity(), { used: 2, limit: 2 });
  await app.start();
  for (let i = 0; i < 12; i++) assert.equal((await app.create("New " + i)).status, 201);
  const { data } = await app.call("/api/state");
  assert.deepEqual(data.accountCapacity, { used: 14, limit: null });
  assert.equal(data.limits.runsPerUserDay, 10);
  assert.equal(data.limits.totalRunsPerDay, 40);
  assert.equal(data.limits.maxParallelRuns, 3);
  await app.start({ runCaps: [25, 150, 6] });
  const configured = (await app.call("/api/state")).data.limits;
  assert.deepEqual([configured.runsPerUserDay, configured.totalRunsPerDay, configured.maxParallelRuns], [25, 150, 6]);
  console.log("PASS account limits, pending invitations, expiry, concurrent admission, rollback, restarts and 14 counted accounts");
} finally {
  await app.close();
}

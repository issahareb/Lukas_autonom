// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { createActionLease } from "../../../../lib/lukas-core/src/agent/action-lease.ts";

test("losing a checked-out connection fences its old workers, without poisoning later work", async () => {
  const sessions = [];
  const leases = createActionLease("test", async () => {
    const s = Object.assign(new EventEmitter(), {
      query: async () => {},
      release(discard) {
        this.closed = discard ? "discard" : "released";
      },
    });
    sessions.push(s);
    return s;
  });
  await leases.run(async (old) => {
    await leases.run(async (nested) => assert.equal(old.owner, nested.owner));
    sessions[0].emit("error", Error("lost"));
    assert.throws(() => old.assertLive());
    await leases.run(async (fresh) => {
      fresh.assertLive();
      assert.notEqual(fresh.owner, old.owner);
    });
  });
  assert.equal(leases.activeOwner(), null);
  assert.deepEqual(
    sessions.map((s) => s.closed),
    ["discard", "released"],
  );
});

test("a failed lock acquisition dispatches nothing and can recover", async () => {
  let failed = true,
    handled = 0;
  const leases = createActionLease("test", async () => {
    if (failed) throw Error("offline");
    return Object.assign(new EventEmitter(), { query: async () => {}, release() {} });
  });
  await assert.rejects(
    leases.run(async () => handled++),
    /offline/,
  );
  assert.equal(handled, 0);
  failed = false;
  await leases.run(async () => handled++);
  assert.equal(handled, 1);
});

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { strict as assert } from "node:assert";
import test from "node:test";
import { handoffAtBoundary, registerPlanContinuation } from "../cloud/src/plan-continuation.ts";

const key = Object.freeze({ account: "504ac74e-9f2d-4c64-84bb-ddd6af99e309", conversation: 7,
  turn: "d38da074-5de0-406d-b716-da04f49f5160", message: 30, revision: 1 });
const ready = { owner: key, activeDevice: true, stopped: false, inFlight: false, pendingAction: false,
  accountConsent: true, backgroundConsentFor: key.turn, expires: Date.now() + 120_000 };
const verified = { permitsContinuation: async () => true };

test("production capability and handoff stay closed, independently of client flags", async () => {
  const handlers = {};
  registerPlanContinuation({ get: (path, handler) => { handlers[path] = handler; },
    post: (path, handler) => { handlers[path] = handler; } });
  for (const [path, status] of [["/api/cloud/plan-continuation", 200], ["/api/cloud/direct/:id/handoff", 403]]) {
    let code = 200, result;
    handlers[path]({ body: { approved: true, enabled: true } }, {
      status(value) { code = value; return this; }, set() { return this; }, json(value) { result = value; }
    });
    assert.equal(code, status);
    assert.deepEqual(result, { available: false, code: "chatgpt_cloud_disabled", automaticFallback: false });
  }
  assert.equal(await handoffAtBoundary({}, undefined, key), "disabled");
});

test("incomplete user consent, a changed owner or an unfinished action prevents handoff", async () => {
  for (const changes of [{ stopped: true }, { activeDevice: false }, { inFlight: true }, { pendingAction: true },
    { accountConsent: false }, { backgroundConsentFor: null }, { backgroundConsentFor: key.account },
    { expires: 0 }, { expires: NaN }, { owner: { ...key, account: key.turn } },
    { owner: { ...key, conversation: 8 } }, { owner: { ...key, revision: 2 } }, { owner: { ...key, message: 31 } }]) {
    const store = { inspect: async () => ({ ...ready, ...changes }), claimAndQueue: assert.fail };
    assert.equal(await handoffAtBoundary(store, verified, key), "denied");
  }
  const store = { inspect: async () => ready, claimAndQueue: assert.fail };
  assert.equal(await handoffAtBoundary(store, { permitsContinuation: async () => false }, key), "denied");
});

test("a future adapter receives identifiers only and atomically claims the turn once", async () => {
  let claimed = false;
  const store = { inspect: async () => ready, claimAndQueue: async value => {
    assert.deepEqual(value, key);
    if (claimed) return "stale";
    claimed = true;
    return "accepted";
  } };
  const submit = () => handoffAtBoundary(store, verified, { ...key, prompt: "must never enter the queue", access_token: "fixture" });
  assert.deepEqual((await Promise.all([submit(), submit()])).sort(), ["accepted", "stale"]);
});

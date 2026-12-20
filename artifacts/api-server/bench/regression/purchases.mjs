// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import {
  mitAktionsbuch as dispatch,
  aktionsFingerabdruck as legacy,
} from "@workspace/lukas-core/agent/action-ledger";

// Original three calls from the isolated comparison probe. No provider or test-specific tool.
const states = new Map(),
  fingerprints = [];
const book = {
  async offeneUnklare(_, fp) {
    return states.get(fp) === "unklar" ? [{ id: 1 }] : [];
  },
  async reserviere(_, fp) {
    return fingerprints.push(fp);
  },
  async schliesse(id, status) {
    states.set(fingerprints[id - 1], status);
  },
};
let writes = 0;
const uncertain = async () => {
  writes++;
  throw new Error("ETIMEDOUT");
};
const success = async () => {
  writes++;
  return "accepted";
};
const call = (args, run = uncertain) =>
  dispatch("mcp_call", { server: "mock", tool: "order", args }, 1, run, book);
const basket = { sku: "abc", n: 12 };
const observed = [];
for (const args of [basket, { n: 12, sku: "abc" }, { ...basket, memo: "same intent" }]) {
  try {
    await call(args);
  } catch (error) {
    assert.equal(error.message, "ETIMEDOUT");
  }
  observed.push(writes);
}
assert.deepEqual(observed, [1, 1, 1], "An incidental memo must not trigger a second purchase");
await dispatch("mcp__mock__order", { ...basket, notes: "rephrased" }, 1, success, book);
await dispatch("mcp_call", { tool: "mcp__mock__order", args: basket }, 1, success, book);
assert.equal(writes, 1, "Both public dispatch names must see the same unresolved effect");
states.clear();
for (const args of [basket, { ...basket, memo: "first" }]) {
  const prior = legacy("mcp_call", { server: "mock", tool: "order", args });
  states.set(prior, "unklar");
  await call(args, success);
  assert.equal(writes, 1, "Pre-upgrade reservations still block the exact order");
  states.clear();
}
await call(basket, success);
await call(basket, success);
assert.equal(writes, 3, "A new authorization can intentionally repeat the basket");
await assert.rejects(dispatch("mcp__mock__search", { memo: "one" }, 1, uncertain, book));
await dispatch("mcp__mock__search", { memo: "two" }, 1, success, book);
assert.equal(writes, 5, "Read parameters retain their meaning");
await assert.rejects(call(basket,async()=>{writes++;throw new Error("Unreadable provider response");}));
await call(basket, success);
assert.equal(writes,6,"An unparseable order acknowledgement never enables a replay");
console.log("PASS purchase memo, dispatch aliases, legacy holds, deliberate repeats and unrelated reads");

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { purchaseContract, checkOrder, orderFacts } from "@workspace/lukas-core/agent/order-proof";

const config = {
  version: 1,
  server: "grocer",
  url: "https://shop.example.invalid/mcp",
  merchant: "store-17",
  account: "buyer-1",
  tool: "order",
  statusTool: "get_order_status",
};
const order = { sku: "juice", quantity: 12, unit: "bottle", amountMinor: 1560, currency: "EUR", memo: "desk" };
const id = { intentId: "intent-1", attemptId: "attempt-1", providerKey: "key-1", payloadHash: "a".repeat(64) };
const contract = purchaseContract(JSON.stringify(config));
assert.deepEqual(contract, config);
assert.equal(purchaseContract(""), null);
for (const edits of [
  { url: "http://example.invalid" },
  { url: "https://key@host.invalid" },
  { url: "https://example.invalid/?access=secret" },
  { account: "" },
  { statusTool: "order" },
  { tool: "read_orders" },
  { version: 2 },
  { ignored: true },
])
  assert.throws(() => purchaseContract(JSON.stringify({ ...config, ...edits })));
const binding = orderFacts(contract, order, id);
assert.ok(binding);
for (const edits of [
  { amountMinor: 1.55 },
  { unit: "" },
  { quantity: 0 },
  { sku: null },
  { currency: "USD " },
  { providerKey: "spoof" },
  { intentId: "changed" },
]) {
  assert.throws(() => orderFacts(contract, { ...order, ...edits }, id));
}
const time = 1700000000000;
const applied = { ...binding, status: "applied", reference: "PO-13", observedAt: time, final: true };
const absent = { ...binding, status: "absent", observedAt: time, final: true };
const verify = (proof) => checkOrder(binding, proof, time);
assert.deepEqual(verify(applied), { status: "applied", reference: "PO-13" });
assert.deepEqual(verify(absent), { status: "absent" });
assert.equal(verify({ ...absent, final: false }).status, "pending");
assert.equal(verify({ ...absent, reference: "PO-13" }).status, "disputed");
assert.equal(verify({ ...applied, final: false }).status, "pending");
for (const edits of [
  { amountMinor: 1559 },
  { currency: "USD" },
  { quantity: 120 },
  { unit: "pack" },
  { sku: "coffee" },
  { merchant: "elsewhere" },
  { account: "another" },
  { version: 2 },
  { intentId: "else" },
  { attemptId: "old" },
  { providerKey: "foreign" },
  { payloadHash: "b".repeat(64) },
  { reference: "" },
  { reference: "with\nbreak" },
  { status: "declined" },
]) {
  assert.equal(verify({ ...applied, ...edits }).status, "disputed", JSON.stringify(edits));
}
for (const edits of [
  { observedAt: time - 300001 },
  { observedAt: time + 10000 },
  { final: null },
  { status: "pending" },
]) {
  assert.notEqual(verify({ ...absent, ...edits }).status, "absent");
}
assert.notEqual(verify(null).status, "applied");
console.log(
  "PASS exact binding of price, unit, quantity, merchant, account, SKU, version, references, freshness and finality",
);

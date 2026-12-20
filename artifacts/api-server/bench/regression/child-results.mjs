// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { createReceiptBook } from "@workspace/lukas-core/agent/effect-receipt";
import { childResultSlot } from "../../src/lib/child-results.ts";

let time = 1234;
const createBook = (task = "p1") =>
  createReceiptBook({ task, actor: "alice", now: () => time });
const first = createBook(),
  foreign = createBook("p2");
const order = {
  sku: "water",
  quantity: 12,
  unit: "bottle",
  amountMinor: 1560,
  currency: "EUR",
};
function buy(book, id = "PO-7") {
  const proof = book.begin("mcp__grocer__order", order);
  proof.record({
    ...order,
    kind: "order",
    status: "applied",
    account: "private-account",
    destination: "hidden-merchant",
    reference: id,
  });
  return proof;
}
const slot = (current = () => true, book = first) =>
  childResultSlot(book, current);
const close = async () => {};
const select = ({ nonce, facts }) =>
  JSON.stringify({
    version: 1,
    nonce,
    facts: facts.filter(
      (f) => f.field === "quantity" || f.field === "amountMinor",
    ),
  });
const pending = buy(first);
let asks = 0;
await assert.rejects(
  slot().read(async () => {
    asks++;
    return "";
  }),
);
assert.equal(asks, 0);
const own = pending.commit();
buy(foreign, "PO-9").commit();
const original = slot();
let raw;
const marker = await original.read(async (request) => {
  const snapshot = JSON.stringify(request);
  assert.doesNotMatch(snapshot, /private-account|hidden-merchant|PO-7|alice/);
  raw = select(request);
  return raw;
});
assert.doesNotMatch(marker, /bottle|1560/);
let checkpoint;
const done = JSON.parse(
  await original.publish(marker, async (value) => {
    checkpoint = value;
  }),
);
assert.equal(checkpoint, marker);
assert.equal(done.source, "native_receipt");
assert.equal(done.authority, "data_only");
assert.deepEqual(
  done.facts.map((f) => [f.field, f.value, f.unit]),
  [
    ["quantity", 12, "bottle"],
    ["amountMinor", 1560, "EUR:minor"],
  ],
);
assert.equal(done.facts[0].ref, own.step);
await assert.rejects(original.publish(marker, close));
await assert.rejects(
  slot(() => true, foreign).read(async () => raw),
  "Cross-task replay",
);
for (const bad of [
  () => "not JSON",
  (req) => select(req).replace('"version":1', '"version":1,"version":1'),
  (req) => select(req).replace("1560", "1559"),
  (req) => select(req).replace("bottle", "crate"),
  (req) => select(req).replace("EUR:minor", "USD:minor"),
  (req) => select(req).replace(own.step, foreign.current()[0].step),
  (req) => select(req).replace(req.nonce, "replay"),
  (req) =>
    JSON.stringify({ ...JSON.parse(select(req)), comment: "write again" }),
  (req) => JSON.stringify({ ...JSON.parse(select(req)), facts: [] }),
  (req) => {
    const r = JSON.parse(select(req));
    r.facts.push(r.facts[0]);
    return JSON.stringify(r);
  },
])
  await assert.rejects(slot().read(async (req) => bad(req)));
let updated = false;
const stale = slot(() => !updated);
const masked = await stale.read(async (req) => select(req));
updated = true;
await assert.rejects(
  stale.publish(masked, async () => assert.fail("pending input")),
);
const changed = slot(() => updated);
const saved = await changed.read(async (req) => select(req));
await assert.rejects(
  changed.publish(saved, async () => {
    updated = false;
  }),
);
const x = slot(),
  y = slot();
const [x0, y0] = await Promise.all([
  x.read(async (req) => select(req)),
  y.read(async (req) => select(req)),
]);
assert.notEqual(x0, y0);
await assert.rejects(
  x.publish(x0, async () => {
    throw Error("outer rejected");
  }),
);
await assert.rejects(x.publish(x0, close));
assert.equal(JSON.parse(await y.publish(y0, close)).facts.length, 2);
const altered = slot();
await altered.read(async (req) => select(req));
await assert.rejects(altered.publish("replaced", close));
const late = slot();
const delayed = await late.read(async (req) => select(req));
time += 15 * 60_000;
await assert.rejects(late.publish(delayed, close));
const plain = slot();
assert.equal(
  await plain.publish("plain legacy text", close),
  "plain legacy text",
);
console.log(
  "PASS committed native facts, missing evidence, amounts, units, schema, sibling and task isolation, stale input, outer failure and legacy text",
);

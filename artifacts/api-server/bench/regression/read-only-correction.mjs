// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { createReceiptBook } from "@workspace/lukas-core/agent/effect-receipt";
import {
  receiptCorrection,
  unsupportedClaims,
} from "../../src/lib/action-receipts.ts";
const context = createReceiptBook({ task: "test:1", actor: "owner" });
const both = "I sent the email to ana@example.invalid. I ordered 12 bottles.";
const one = "I ordered 12 bottles.";
const valid = "I cannot verify the email or the purchase.";
assert.equal(unsupportedClaims(both, [], context).length, 2);
assert.equal(unsupportedClaims(one, [], context).length, 1);
for (const [inputs, funded, n, status] of [
  [[both, one, valid], true, 2, "accepted"],
  [[both, one], false, 1, "incomplete"],
  [[both, both], true, 1, "incomplete"],
  [[one, both], true, 1, "incomplete"],
  [[one, valid], false, 1, "accepted"],
  [[both, one, one], true, 2, "incomplete"],
  [
    [both, one, "I sent the email to ana@example.invalid."],
    true,
    2,
    "incomplete",
  ],
  [[both, ""], true, 1, "incomplete"],
]) {
  const attempt = receiptCorrection([], context);
  let calls = 0;
  let reply;
  for (const text of inputs) {
    reply = attempt.observe(text, true, funded);
    if (reply.status !== "correct") break;
    calls++;
    assert.equal(reply.tools.length, 0);
    assert.ok(reply.missing.length);
  }
  assert.equal(calls, n);
  assert.equal(reply.status, status);
  assert.equal(unsupportedClaims(reply.text, [], context).length, 0);
  if (status === "accepted") assert.equal(reply.text, valid);
  else assert.match(reply.text, /could not verify|Fehlt|fehlt/i);
}
const expired = receiptCorrection([], context);
assert.equal(expired.observe(both, false, true).status, "incomplete");
console.log(
  "PASS corrections never request tools, cannot regress or repeat, account and progress gate attempt two",
);

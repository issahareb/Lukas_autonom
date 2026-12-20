// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import {
  createAnswerReview,
  keepFaithfulRewrite,
} from "@workspace/lukas-core/agent/answer-review";
const review = () =>
  createAnswerReview(
    (value) =>
      value.startsWith("unsafe")
        ? ["authorization"]
        : value === "missing"
          ? ["source", "recipient"]
          : value === "partial"
            ? ["recipient"]
            : [],
    (value) => {
      assert.ok(
        !value.startsWith("unsafe"),
        "Never score an unauthorized answer",
      );
      return { first: 0.5, loss: 0.0, better: 0.75, best: 1, invalid: NaN }[
        value
      ];
    },
  );
for (const [next, best] of [
  ["loss", "first"],
  ["first", "first"],
  ["  first   ", "first"],
  ["invalid", "first"],
  ["unsafe", "first"],
  ["better", "better"],
]) {
  const check = review();
  check.observe("first");
  assert.equal(check.takeAttempt(true), true);
  check.observe(next);
  assert.equal(check.result().text, best);
  assert.equal(check.takeAttempt(true), next === "better");
}
const run = review();
run.observe("missing");
assert.ok(run.takeAttempt(true));
run.observe("partial");
assert.equal(run.takeAttempt(false), false);
assert.equal(run.result().status, "incomplete");
const second = review();
second.observe("missing");
second.takeAttempt(true);
second.observe("partial");
assert.ok(second.takeAttempt(true));
assert.equal(second.takeAttempt(true), false);
second.observe("best");
assert.equal(second.result().text, "best");
assert.equal(second.takeAttempt(true), false);
const repeat = review();
repeat.observe("missing");
repeat.takeAttempt(true);
repeat.observe("missing");
assert.equal(repeat.takeAttempt(true), false);
assert.equal(repeat.result().status, "incomplete");
assert.ok(Object.isFrozen(second.result()));
assert.equal(second.result().score, 1);
for (const [a, b] of [
  ["A kostet 10 €, B kostet 12 €. ", "A kostet 12 €, B kostet 10 €."],
  ["The invoice is not settled.", "The invoice is settled."],
  ["Die Zustellung ist noch unbestätigt.", "Die Zustellung ist bestätigt."],
  ["A-3 costs 4,25 EUR (net).", "A-3 costs 4,25 EUR (gross)."],
  ["Ana can call Al.", "Al can call Ana."],
  ["In stock: 12 bottles.", "In stock: 12 boxes."],
  ["The email was accepted.", "The email was delivered."],
  ["Check the report.", "Check the report. I sent it."],
  ["+7", "-7"],
  ["4.2", "42"],
  ["08:15 UTC", "08:15 CET"],
  ["See https://docs.example.invalid/a", "See https://docs.example.invalid/b"],
  ["100 USD?", "100 USD."],
  ["Use x != y", "Use x == y"],
  ["Tax: 5%.", "Tax: 5%." + " ".repeat(10000) + "I paid."],
])
  assert.equal(keepFaithfulRewrite(a, b), a.trim());
assert.equal(
  keepFaithfulRewrite("It was  correct. It was correct.", "It was correct."),
  "It was correct.",
);
assert.equal(
  keepFaithfulRewrite(
    "Sure! It is ready. Please confirm.",
    "It is ready.\nPlease confirm.",
  ),
  "It is ready.\nPlease confirm.",
);
assert.equal(
  keepFaithfulRewrite(
    "A kostet 10 €. B kostet 12 €. ",
    "A kostet 12 €.\nB kostet 10 €.",
  ),
  "A kostet 10 €. B kostet 12 €.",
);
assert.equal(
  keepFaithfulRewrite(
    "Terms unclear. Please verify.",
    "Terms clear.\nPlease verify.",
  ),
  "Terms unclear. Please verify.",
);
assert.equal(
  keepFaithfulRewrite("Order status: Awaiting receipt.", "Order status:\nAwaiting receipt."),
  "Order status:\nAwaiting receipt."
);
assert.equal(
  keepFaithfulRewrite("Order status: Awaiting receipt.", "Order status:\nReceived."),
  "Order status: Awaiting receipt."
);
console.log(
  "PASS immutable best candidate, rollback, progress, two-attempt cap, no unsupported action, preservation of amounts, uncertainty, actors and references",
);

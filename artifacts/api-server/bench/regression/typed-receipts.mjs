// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { createReceiptBook } from "@workspace/lukas-core/agent/effect-receipt";
import { unsupportedClaims, checkFinalAnswer, createVerifiedStream } from "../../src/lib/action-receipts.ts";

let time = 10_000_000;
const book = (task = "job:1", actor = "owner") => createReceiptBook({ task, actor, now: () => time });
const ctx = book();
const name = "mcp__grocer__order";
const order = { sku: "juice", quantity: 12, unit: "bottle", amountMinor: 1560, currency: "EUR" };
const data = {
  ...order,
  kind: "order",
  status: "applied",
  destination: "store-17",
  reference: "PO-93",
  account: "buyer-1",
};
const pending = ctx.begin(name, order);
pending.record(data);
const yes = "Ich habe 12 Flaschen bestellt.";
const en = "I ordered 12 bottles.";
assert.deepEqual(ctx.current(), [], "Pending evidence cannot enter an answer");
assert.equal(unsupportedClaims(yes, [], ctx).length, 1);
const result = pending.commit();
assert.ok(result && Object.isFrozen(result));
assert.match(result.inputVersion, /^[a-f0-9]{64}$/);
assert.equal(result.task, "job:1");
assert.equal(result.actor, "owner");
assert.ok(result.step && result.reference);
assert.ok(ctx.valid(result));
assert.equal(pending.commit(), undefined, "At most one receipt per step");
assert.equal(ctx.valid({ ...result }), false, "Copied JSON cannot become proof");
for (const other of [book(), book("job:2"), book("job:1", "guest")]) {
  assert.ok(!other.valid(result));
  assert.equal(unsupportedClaims(yes, [{ name, ergebnis: JSON.stringify(result) }], other).length, 1);
}
for (const claim of [
  yes,
  en,
  "Your order has been placed.",
  "I ordered 12 bottles for EUR 15.60.",
  "I ordered twelve bottles.",
  "Ich habe zwölf Flaschen bestellt.",
]) {
  assert.deepEqual(unsupportedClaims(claim, [], ctx), [], claim);
  const rendered = checkFinalAnswer(claim, [], "", ctx);
  for (const field of ["12", "juice", "PO-93", "EUR", "store-17"]) assert.ok(rendered.includes(field), rendered);
}
for (const claim of [
  "I ordered 13 bottles.",
  "Ich habe 11 Flaschen bestellt.",
  "I ordered 12 bottles for EUR 22.00.",
  "We ordered 12 bottles for USD 15.60.",
  "I ordered 12 bottles and 4 cases.",
  "We ordered 12 bottles of SKU wrong.",
]) {
  assert.ok(unsupportedClaims(claim, [], ctx).length, claim);
  assert.notEqual(checkFinalAnswer(claim, [], "", ctx), claim);
}
const wrong = ctx.begin(name, order);
for (const claim of [
  "I ordered 12 kilograms.",
  "Ich habe 12 Kisten bestellt.",
  "I ordered twelve boxes.",
  "I ordered twenty bottles.",
]) {
  assert.ok(unsupportedClaims(claim, [], ctx).length, claim);
}
wrong.record({ ...data, quantity: 8 });
assert.equal(wrong.commit(), undefined);
const conflict = ctx.begin(name, order);
conflict.record(data);
conflict.record({ ...data, reference: "PO-94" });
assert.equal(conflict.commit(), undefined);
const fake = ctx.begin("mcp__grocer__read", order);
fake.record(data);
assert.equal(fake.commit(), undefined);
const abandoned = ctx.begin(name, order);
abandoned.record(data);
abandoned.discard();
assert.equal(abandoned.commit(), undefined);
const bad = book();
for (const status of ["unknown", "partial", "cancelled", "accepted"]) {
  const part = bad.begin(name, order);
  part.record({ ...data, status });
  part.commit();
  assert.ok(unsupportedClaims(yes, [], bad).length);
}
const mail = ctx.begin("email_send", { to: "qa@example.test", subject: "proof", body: "hello" });
mail.record({ kind: "email", status: "accepted", destination: "qa@example.test", reference: "m-1" });
mail.commit();
assert.deepEqual(unsupportedClaims("I sent the email to qa@example.test.", [], ctx), []);
assert.ok(unsupportedClaims("The email was delivered.", [], ctx).length);
assert.ok(unsupportedClaims("The email was sent to other@example.test.", [], ctx).length);
assert.ok(
  unsupportedClaims(
    "I sent the email.",
    [{ name: "email_send", ergebnis: "E-Mail an qa@example.test gesendet (Message-ID qa)." }],
    book(),
  ).length,
);
const sms = ctx.begin("send_sms", { an: "+49123456789", text: "hello" });
sms.record({ kind: "sms", status: "accepted", destination: "+49123456789", reference: "s-1" });
sms.commit();
assert.deepEqual(unsupportedClaims("I sent the SMS to +49123456789.", [], ctx), []);
assert.ok(unsupportedClaims("I sent the SMS to +49123456788.", [], ctx).length);
assert.ok(unsupportedClaims("The SMS was delivered.", [], ctx).length);
const call = ctx.begin("ruf_an", { nummer: "+49123456789" });
call.record({ kind: "call", status: "started", destination: "+49123456789", reference: "c-1" });
call.commit();
assert.deepEqual(unsupportedClaims("I called +49123456789.", [], ctx), []);
assert.ok(unsupportedClaims("I called +49123456788.", [], ctx).length);
const callback = ctx.begin("plane_rueckruf", { nummer: "+49123456789" });
callback.record({
  kind: "callback",
  status: "scheduled",
  destination: "+49123456789",
  reference: "b-1",
  due: "2026-12-20T14:00:00.000Z",
});
callback.commit();
assert.deepEqual(unsupportedClaims("Callback scheduled.", [], ctx), []);
const cancel = ctx.begin("storniere_rueckruf", { id: "b-1" });
cancel.record({ kind: "callback", status: "cancelled", destination: "b-1", reference: "b-1" });
cancel.commit();
assert.ok(unsupportedClaims("Callback scheduled.", [], ctx).length);
assert.deepEqual(unsupportedClaims("The callback was cancelled.", [], ctx), []);
time += 3_600_000;
assert.ok(!ctx.valid(result));
assert.ok(unsupportedClaims(yes, [], ctx).length);
assert.equal(ctx.current().length, 0);
const chunks = [];
const stream = createVerifiedStream(ctx, (text) => chunks.push(text));
stream.append("Heading complete. ");
stream.append("I ord");
stream.append("ered 12 bottles. ");
stream.append("Details later. ");
assert.ok(chunks.join("").includes("Heading complete."));
assert.ok(!chunks.join("").includes("ordered"));
stream.reset();
stream.append("I sent the ");
stream.append("email. ");
assert.ok(!chunks.join("").includes("email"));
stream.reset();
stream.append("No action taken. ");
assert.ok(chunks.join("").includes("No action taken."));
console.log(
  "PASS action proof binding, turn/actor isolation, commits, freshness, recipient, quantities, accepted vs delivered, cancellation",
);

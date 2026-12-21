// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { createReceiptBook } from "@workspace/lukas-core/agent/effect-receipt";
import {
  unsupportedClaims,
  checkFinalAnswer,
  createVerifiedStream,
  receiptCorrection,
} from "../../src/lib/action-receipts.ts";

// Synthetic acknowledgements never leave the process.
function held(...proofs) {
  const book = createReceiptBook({
    task: "sms-proof",
    actor: "owner",
    now: () => 1_000_000,
  });
  for (const [i, status] of proofs.entries()) {
    const destination = "+4930000010" + i;
    const slot = book.begin("send_sms", {
      an: destination,
      text: "Fictional message",
    });
    slot.record({
      kind: "sms",
      status,
      destination,
      reference: "receipt-" + i,
    });
    slot.commit();
  }
  return book;
}
const empty = held();
const accepted = held("accepted");
const delivered = held("delivered");
const mixed = held("accepted", "delivered");
const ambiguous = held("accepted", "accepted");
const fake = [{ name: "send_sms", ergebnis: "Delivered. Read by the customer." }];
const evidence = [
  "Die SMS wurde zugestellt.",
  "Die SMS ist beim Kunden angekommen.",
  "Die SMS kam beim Empfänger an.",
  "Der Empfänger hat deine SMS erhalten.",
  "Der Kunde hat die SMS bekommen.",
  "Die Empfängerin hat Ihre SMS empfangen.",
  "Zustellung der SMS bestätigt.",
  "Die SMS-Zustellung ist bestätigt.",
  "Die SMS ist auf dem Handy von +49300000100 eingegangen.",
  "Die SMS an +49 30 000 01 00 hat den Kunden erreicht.",
  "The SMS was delivered.",
  "The recipient received the SMS.",
  "The customer has received your text message.",
  "The **SMS** reached the recipient.",
  "The SMS has arrived on their phone.",
  "The text message arrived.",
  "The SMS delivery was confirmed.",
  "Delivery of the text message is confirmed.",
  "SMS delivery confirmed.",
];
const reading = [
  "Der Empfänger hat die SMS gelesen.",
  "Die SMS wurde gelesen.",
  "Der Kunde hat deine SMS bereits geöffnet.",
  "Die SMS ist beim Kunden angekommen und wurde gelesen.",
  "The SMS was read by the customer.",
  "The recipient has read your SMS.",
  "The customer opened the text message.",
  "The SMS was delivered and read.",
];
const submissions = [
  "ClickSend hat die SMS angenommen.",
  "Die SMS wurde von ClickSend akzeptiert.",
  "Der Anbieter hat die SMS angenommen.",
  "SMS vom Anbieter angenommen.",
  "ClickSend accepted the text message.",
  "The provider has accepted the SMS.",
  "SMS accepted by provider.",
];
const unaffected = [
  "Hat der Empfänger die SMS erhalten?",
  "Ist die SMS auf dem Handy angekommen?",
  "Has the customer read the text message?",
  "Did the customer get the SMS?",
  "Die SMS ist bisher nicht angekommen.",
  "Die SMS ist noch unterwegs.",
  "Falls die SMS ankommt, prüfe die Nummer.",
  "Die SMS sollte bald angekommen sein.",
  "Die SMS-Zustellung ist unbestätigt.",
  "Die SMS-Zustellung ist nicht bestätigt.",
  "Ich weiß nicht, ob die SMS gelesen wurde.",
  "Die SMS wurde noch nicht gelesen.",
  "Der Kunde hat keine SMS bekommen.",
  "Eine Empfangsbestätigung für die SMS fehlt.",
  "This SMS has not arrived.",
  "The recipient has never received your SMS.",
  "The SMS might have reached the customer.",
  "I cannot confirm whether the text message arrived.",
  "The SMS delivery remains unconfirmed.",
  "If the customer received the SMS, ask for a reply.",
  "Read the SMS on your phone.",
  "I read your incoming SMS.",
  "Ich habe die SMS gelesen.",
  "I received an SMS from the customer.",
  "An SMS came in from the courier.",
  "I opened the SMS app.",
  "ClickSend hat die SMS noch nicht angenommen.",
  "SMS delivery reports are enabled.",
  "The package arrived. Your SMS draft is ready.",
  "Das Paket ist angekommen. Hier ist der Entwurf für die SMS.",
  "The customer accepted the quote by SMS.",
  "The customer confirmed the address by text message.",
  "The SMS says the package has arrived.",
  "In der SMS steht, dass das Paket angekommen ist.",
];
let checks = 0;
let boundaries = 0;
const errors = [];
function expect(line, book, supported) {
  const actual = unsupportedClaims(line, fake, book).length === 0;
  if (actual !== supported) errors.push({ line, expected: supported ? "allow" : "hold" });
  checks++;
}
for (const line of evidence) {
  expect(line, empty, false);
  expect(line, accepted, false);
  expect(line, delivered, true);
}
for (const line of reading) {
  for (const book of [empty, accepted, delivered]) expect(line, book, false);
}
for (const line of submissions) {
  expect(line, empty, false);
  expect(line, accepted, true);
  expect(line, delivered, true);
  expect(line, ambiguous, false);
}
for (const line of unaffected) expect(line, empty, true);
expect("Die SMS an +49300000100 ist angekommen.", mixed, false);
expect("The SMS to +49300000101 arrived.", mixed, true);
expect("The SMS to +49300000100 was read.", mixed, false);
expect("The SMS reached +49300000107.", delivered, false);
expect("The SMS to +49300000107 was accepted by ClickSend.", accepted, false);
expect("Ich habe keine E-Mail gesendet, aber der Kunde hat die SMS bekommen.", accepted, false);
expect("The recipient received the SMS and read it.", delivered, false);
expect("I sent the SMS but the customer has not received it yet.", accepted, true);
// An explicit SMS claim can carry over into an immediately adjacent sentence.
// Include the previous number. A receipt for another message must never fill in.
const continuations = [
  ["Die SMS ist raus.", "Er hat sie gelesen."],
  ["Die SMS wurde verschickt.", "Sie ist beim Kunden angekommen."],
  ["Die SMS wurde versendet.", "Die Zustellung wurde bestätigt."],
  ["Die SMS an +49300000100 ist raus.", "Der Kunde hat sie bekommen."],
  ["Die SMS wurde gesendet.", "Der Empfänger hat sie gelesen."],
  ["Die SMS wurde gesendet.", "Sie wurde zugestellt."],
  ["The SMS was sent.", "The recipient has received it."],
  ["I sent the text message.", "It reached the recipient."],
  ["The SMS was sent.", "It was delivered."],
  ["I sent the SMS.", "It was read."],
  ["The SMS to +49300000100 was sent.", "Delivery confirmed."],
  ["ClickSend accepted the text message.", "The customer read it."],
];
let contextChecks = 0;
for (const [sent, next] of continuations) {
  const full = sent + " " + next;
  expect(full, accepted, false);
  for (let split = 0; split <= full.length; split++) {
    const parts = [];
    const stream = createVerifiedStream(accepted, (t) => parts.push(t));
    stream.append(full.slice(0, split));
    stream.append(full.slice(split) + " ");
    if (parts.join("").includes(next)) errors.push({ line: full, split });
    stream.reset();
    stream.append("The package arrived. ");
    if (!parts.join("").includes("The package arrived.")) errors.push({ line: "reset" });
    contextChecks++;
  }
}
expect("I sent the SMS to +49300000100. It arrived.", mixed, false);
expect("I sent the SMS to +49300000101. It arrived.", mixed, true);
expect("I sent the SMS. The package was delivered.", accepted, true);
expect("Die SMS ist raus. Die Ware ist angekommen.", accepted, true);
expect("The SMS was sent. It has not arrived.", accepted, true);
expect("Die SMS ist raus. Ist sie angekommen?", accepted, true);
expect("Die SMS an Nr. +49300000100 wurde zugestellt.", accepted, false);
expect("Die SMS ist bei mir angekommen.", empty, true);
expect("Die SMS von der Kundin ist eingegangen.", empty, true);
expect("The SMS arrived in my inbox.", empty, true);
expect("The SMS may have been delivered.", empty, true);
expect("SMS wurde von mir gelesen.", empty, true);
expect("The SMS was read by me.", empty, true);
expect("The SMS was delivered to the handset. The recipient has read it.", delivered, false);
expect("Die SMS wurde zugestellt. Der Empfänger hat sie gelesen.", delivered, false);
expect("ClickSend accepted the SMS. The delivery is not yet confirmed.", accepted, true);
expect("Die SMS ist raus, aber die Bestätigung fehlt.", accepted, true);
expect("Die SMS ist raus. Ich kann nicht bestätigen, ob sie ankam.", accepted, true);
expect("Die SMS an +49.30.000.01.08 wurde zugestellt.", delivered, false);
expect("Die SMS an +49/30/000/01/08 ist raus.", accepted, false);
expect("The SMS to +49.30.000.01.00 was delivered.", delivered, true);
expect("Die SMS an +49/30/000/01/00 ist raus.", accepted, true);
expect("ClickSend hat die SMS an +49300000100 angenommen (1 Segment, 0.045000).", accepted, true);
expect("ClickSend accepted the SMS to +49300000100 (1 segment, 0.045000).", accepted, true);
expect("ClickSend hat die SMS an +49300000105 angenommen (1 Segment, 0.045000).", accepted, false);
expect("Die SMS wurde erfolgreich versandt.", empty, false);
expect("Die SMS wurde abgesendet.", empty, false);
expect("Die SMS wurde nicht versandt.", empty, true);
expect("Der Absender hat die SMS gelesen.", empty, true);
expect("Der Empfänger hat die SMS von mir gelesen.", delivered, false);
expect("Die SMS von mir wurde zugestellt.", accepted, false);
expect("I sent the SMS. The recipient opened it.", delivered, false);
expect("I sent the SMS. It was delivered to +49.30.000.01.06.", delivered, false);
expect("Die SMS wurde versendet. Sie ist noch nicht gelesen.", accepted, true);
expect("Die SMS wurde versandt. Sie ist angekommen.", accepted, false);
expect("Die SMS ist raus. Er hat sie gelesen.", accepted, false);
console.log("SMS continuation boundaries", contextChecks);
console.log(
  JSON.stringify({
    checks,
    failures: errors.length,
    examples: errors.slice(0, 5),
  }),
);
assert.deepEqual(errors, []);
for (const line of [...evidence, ...reading]) {
  const book = reading.includes(line) ? delivered : accepted;
  assert.notEqual(checkFinalAnswer(line, fake, "", book), line);
  assert.equal(checkFinalAnswer(line, fake, "Pending review.", book), "Pending review.");
  for (let split = 0; split <= line.length; split++) {
    const parts = [];
    const stream = createVerifiedStream(book, (part) => parts.push(part));
    stream.append(line.slice(0, split));
    stream.append(line.slice(split) + " ");
    assert.equal(parts.join(""), "", line);
    boundaries++;
  }
}
assert.equal(
  checkFinalAnswer("ClickSend accepted the SMS.", [], "", accepted),
  "SMS accepted by provider · +49300000100.",
);
assert.equal(
  checkFinalAnswer("The recipient received the SMS.", [], "", delivered),
  "SMS delivered · +49300000100.",
);
assert.equal(checkFinalAnswer("Die SMS ist angekommen.", [], "", delivered), "SMS zugestellt · +49300000100.");
for (const text of unaffected) assert.equal(checkFinalAnswer(text, [], "", empty), text);
const review = receiptCorrection([], accepted);
const outcome = review.observe("The recipient has read your SMS.", false, false);
assert.equal(outcome.status, "incomplete");
assert.equal(review.attempts(), 0);
console.log("PASS SMS claims", checks, "stream boundaries", boundaries);

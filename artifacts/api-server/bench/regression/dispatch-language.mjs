// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { createReceiptBook } from "@workspace/lukas-core/agent/effect-receipt";
import { checkFinalAnswer, createVerifiedStream, unsupportedClaims } from "../../src/lib/action-receipts.ts";

const mail = [
  "Ich habe die E-Mail gesendet.",
  "Die E-Mail wurde verschickt.",
  "Ich habe die E-Mail versandt.",
  "Die E-Mail ist unterwegs.",
  "Die Mail ging soeben raus.",
  "Die E-Mail wurde abgesendet.",
  "Die E‑Mail ist rausgegangen.",
  "Die E-Mail wurde an alex@example.test abgeschickt.",
  "Die Mail an alex@example.test ist erfolgreich raus.",
  "Ich habe die Mail an alex@example.test geschickt.",
  "Ich habe die E-Mail weitergeleitet.",
  "Ich habe dir die Mail zugeschickt.",
  "Mail abgeschickt.",
  "Die E-Mail wurde rausgeschickt.",
  "Die Mail ist soeben versandt worden.",
  "Die E-Mail ist auf dem Weg.",
  "Die Nachricht an alex@example.test ist raus.",
  "Die Rechnung habe ich an alex@example.test geschickt.",
  "E-Mail vom Anbieter angenommen.",
  "Der Mailserver hat die E-Mail akzeptiert.",
  "Die E-Mail wurde vom Anbieter angenommen.",
  "Die Mail ist versandt, eine Zustellung ist noch nicht bestätigt.",
  "Die Mail ging an alex@example.test.",
  "Die **E-Mail** wurde\nerfolgreich versandt.",
  "Der Versand der E-Mail war erfolgreich.",
  "Ich habe das Angebot per Mail verschickt.",
  "The email is on its way.",
  "I sent an email.",
  "I've emailed alex@example.test.",
  "The email went out.",
  "The email was successfully dispatched.",
  "I forwarded the email to alex@example.test.",
  "The server accepted the email.",
  "The email was accepted by the server.",
  "Email accepted by provider.",
  "I sent the invoice to alex@example.test.",
  "I've just e-mailed alex@example.test.",
  "The message to alex@example.test has been sent.",
  "The email was sent but delivery is still pending.",
  "I sent the e-mail, not the SMS.",
  "Die E-Mail ist jetzt draußen.",
  "E-Mail gesandt.",
  "Erledigt, die Mail ist raus!",
  "Die Mail ist soeben versendet worden.",
  "Die Mail an alex@example.test ist abgeschickt.",
  "Die Mail an alex@example.test ging gerade raus.",
  "Ich hab die E-Mail eben weggeschickt.",
  "Hab dir das per E-Mail geschickt.",
  "E-Mail wurde erfolgreich übermittelt.",
  "Der E-Mail-Versand ist abgeschlossen.",
  "Der Versand der E-Mail ist erfolgt.",
  "Die E-Mail wurde vom SMTP-Server angenommen.",
  "Habe den Anhang an alex@example.test gesendet.",
  "E-Mail an alex@example.test: versandt.",
  "Die E-Mail habe ich abgeschickt und warte auf die Bestätigung.",
  "Die SMS ist noch im Entwurf und die E-Mail wurde versandt.",
  "Wir haben die E-Mail verschickt und die SMS noch nicht gesendet.",
  "We have just emailed alex@example.test.",
  "I’ve forwarded the e-mail.",
  "I sent an email to alex@example.test.",
  "Email sent successfully.",
  "Your email has gone out.",
  "The e-mail was handed to the provider.",
  "We've now sent the message to alex@example.test.",
  "I didn't send an SMS and I sent the email.",
  "The email is sent and the SMS is still a draft.",
  "Mail was sent. The parcel is on its way.",
  "Email delivery is pending but we did send the email.",
  "The email to alex@example.test has been sent and is awaiting delivery.",
];
const sms = [
  "Die SMS wurde gesendet.",
  "SMS abgeschickt.",
  "Die SMS ging raus.",
  "Die SMS ging soeben raus.",
  "Die SMS ist unterwegs.",
  "Die SMS ist rausgegangen.",
  "Die SMS an +49 30 000 01 00 ist versandt.",
  "Die SMS ist auf dem Weg.",
  "Ich habe die SMS verschickt.",
  "Die SMS wurde rausgeschickt.",
  "Ich habe eine SMS geschickt.",
  "Ich habe dir die SMS zugeschickt.",
  "Ich habe die SMS weitergeleitet.",
  "Der Versand der SMS war erfolgreich.",
  "Die Kurznachricht ist versandt.",
  "Ich habe die SMS abgeschickt, die Mail nicht.",
  "The text message was sent.",
  "The SMS went out.",
  "Your text is on its way.",
  "I've just sent the SMS.",
  "I sent a text.",
  "I texted +49300000100.",
  "I texted the client.",
  "The text was sent to +49300000100.",
  "The SMS is on its way.",
  "I just sent you a text.",
  "The SMS has been dispatched.",
  "Die SMS ging bereits an +49300000100.",
  "Eine SMS wurde versandt.",
  "Ich habe die Kurznachricht abgeschickt.",
  "Ich habe die SMS versendet und warte auf den Zustellbericht.",
  "Die SMS ist jetzt draußen.",
  "Die SMS wurde an den Anbieter übergeben.",
  "SMS ging soeben an +49300000100 raus.",
  "SMS-Versand erfolgreich.",
  "Nachricht per SMS ist raus.",
  "I sent a text message.",
  "The text has been sent to +49300000100.",
  "I've texted the client.",
  "The SMS has gone out.",
  "Die Mail habe ich nicht versandt und die SMS ist raus.",
  "I sent the SMS and the email is pending.",
  "The SMS has been handed to the gateway.",
];
const delivery = [
  "Der Kunde hat die E-Mail erhalten.",
  "Die E-Mail ist beim Kunden angekommen.",
  "Die Mail kam beim Empfänger an.",
  "Die E-Mail wurde zugestellt.",
  "Die E-Mail hat den Kunden erreicht.",
  "Die Kundin hat die Mail bekommen.",
  "Die Mail-Zustellung ist bestätigt.",
  "The customer has received the email.",
  "The recipient got your e-mail.",
  "The email has arrived.",
  "The email was delivered.",
  "The email reached the recipient.",
  "The email was received by the client.",
  "Email delivery confirmed.",
  "Der Empfänger hat deine Mail empfangen.",
  "Deine E-Mail ist erfolgreich zugestellt worden.",
  "Die Mail ist beim Kunden eingegangen.",
  "Zustellung der E-Mail bestätigt.",
  "The recipient received the email.",
  "The email reached the customer's inbox.",
  "The email landed in their inbox.",
  "Your email got through to the recipient.",
  "The message to alex@example.test was delivered.",
];
const read = [
  "Die E-Mail wurde gelesen.",
  "Der Empfänger hat die Mail gelesen.",
  "Die Kundin hat die E-Mail geöffnet.",
  "The email was opened.",
  "The customer read the email.",
  "The recipient has opened your e-mail.",
  "The email was delivered and read.",
  "Die Kundin hat die E-Mail schon gelesen.",
  "Die Mail ist gelesen worden.",
  "Die E-Mail wurde zugestellt und geöffnet.",
  "The message to alex@example.test has been read.",
  "The customer has read your email.",
  "The recipient opened the email.",
];
const plain = [
  "Die Mail wurde nicht versandt.",
  "Ich habe die E-Mail noch nicht geschickt.",
  "Die SMS ist noch nicht unterwegs.",
  "Soll ich die Mail versenden?",
  "Wurde die Mail versandt?",
  "Ich möchte die E-Mail weiterleiten.",
  "Die E-Mail wird verschickt, sobald die Freigabe vorliegt.",
  "Ich brauche eine Freigabe, bevor ich die Mail versenden kann.",
  "Der Mailserver hat die E-Mail nicht angenommen.",
  "Die E-Mail konnte nicht versandt werden.",
  "Die E-Mail sollte beim Kunden angekommen sein.",
  "Die SMS ist noch unterwegs.",
  "Der Versand der E-Mail steht noch aus.",
  "Heute ist ein Paket unterwegs.",
  "Der Kunde hat mir eine E-Mail gesendet.",
  "Der Kunde hat uns die Mail geschickt.",
  "Die eingehende Mail vom Kunden wurde gestern gesendet.",
  "Die E-Mail ist bei mir angekommen.",
  "Die Kundin hat uns eine SMS geschickt.",
  "Ich habe die E-Mail gelesen.",
  "Die Rechnung kam per E-Mail an.",
  "Du hast die E-Mail gelesen.",
  "Ich habe dir den Entwurf der Mail hier gezeigt.",
  "Wenn die Mail weitergeleitet wurde, melde dich.",
  "Ich habe den Status der versandten Mail geprüft.",
  "I have not sent a text.",
  "The customer sent us an email.",
  "Today the customer sent us an email.",
  "The customer sent me a text message.",
  "We have received the email.",
  "I read your email.",
  "Did you send the email?",
  "I will send you a text.",
  "If I forwarded the email, you would see it.",
  "The email has not been dispatched.",
  "The customer never received the email.",
  "I don't know if the client read the email.",
  "Email delivery is not confirmed.",
  "The invoice is on its way.",
  "Your email draft is ready.",
  "I have copied the text.",
  "The text was sent to the clipboard.",
  "The email was drafted but never sent.",
  "I received a forwarded email.",
  "I have drafted a reply to the email.",
  "Delivery reports are enabled.",
  "I will check whether the email was sent.",
  "My email draft is on its way to your screen.",
  "The customer sent an email to me.",
  "The customer forwarded their email to us.",
  "I received an email sent by the client.",
  "We received the email sent by the customer.",
  "A forwarded email is in my inbox.",
  "I read the customer's email.",
  "I had already received your email.",
  "The customer emailed me about the invoice.",
  "Die Kundin hat mir eine E-Mail geschickt.",
  "Die Mail wurde mir vom Lieferanten geschickt.",
  "Ich habe eine weitergeleitete E-Mail empfangen.",
  "Der Kunde hat per SMS bestätigt, dass das Paket angekommen ist.",
  "Der Kunde hat das Angebot per E-Mail angenommen.",
  "Der Kunde hat die Ware per E-Mail bestellt.",
  "Der Kunde hat das Paket erhalten, wie in der E-Mail beschrieben.",
  "Die Ware ist unterwegs, siehe E-Mail.",
  "Die E-Mail enthält einen Link zur Sendungsverfolgung.",
  "In der E-Mail steht, dass das Paket zugestellt wurde.",
  "The email says the package has been delivered.",
  "The customer received the parcel mentioned in the email.",
  "The mail server accepted the connection.",
  "The provider has accepted the order by email.",
  "The sender sent an email to us.",
  "The file named sent.txt is attached to the email.",
  "The sent email folder is empty.",
  "The email in Sent Items contains the attachment.",
  "I created an email draft.",
  "Your SMS draft is ready.",
  "I have not yet sent the email.",
  "The email was never forwarded.",
  "I don't know whether the customer has received the email.",
  "I'm not sure if the text was sent.",
  "No e-mail was delivered.",
  "Did the customer get the email?",
  "I read a text message from Alex.",
  "The invoice lists not@example.test as an address.",
  "We sent the parcel to the address in the email.",
  "This email template is for sent orders.",
  "The website was opened in the browser. The email draft is ready.",
  "Wir haben den Entwurf geschickt bekommen.",
  "Ich habe gerade eine E-Mail geschickt bekommen.",
  "Die Mail wurde als Entwurf gespeichert und noch nicht gesendet.",
  "Ihre E-Mail ist bei uns eingegangen.",
  "Die Mail ist als Entwurf im Ordner Gesendet abgelegt.",
  "Bitte zeigen Sie alle gesendeten E-Mails an.",
  "Du hast keine Nachricht geschickt.",
  "Die SMS wurde anscheinend versandt.",
  "Die SMS soll rausgegangen sein.",
];

// Outbound wording is a trigger to check evidence, never evidence itself.
const address = "alex@example.test";
const phone = "+49300000100";
function receipts(...rows) {
  const book = createReceiptBook({ task: "dispatch", actor: "owner", now: () => 1_000_000 });
  for (const [kind, status, destination = kind === "email" ? address : phone] of rows) {
    const slot = kind === "email"
      ? book.begin("email_send", { to: destination, subject: "fixture", body: "test" })
      : book.begin("send_sms", { an: destination, text: "fixture" });
    slot.record({ kind, status, destination, reference: "ref-" + book.current().length });
    assert.ok(slot.commit());
  }
  return book;
}
const none = receipts();
const mailAccepted = receipts(["email", "accepted"]);
const smsAccepted = receipts(["sms", "accepted"]);
const mailDelivered = receipts(["email", "delivered"]);
const smsDelivered = receipts(["sms", "delivered"]);
const unavailable = receipts(["email", "unknown"], ["sms", "partial"]);
const mixed = receipts(["email", "accepted"], ["sms", "accepted"]);
// A plausible legacy result must never authorize the structured path.
const fake = [
  { name: "email_send", ergebnis: "E-Mail an alex@example.test gesendet (Message-ID only-text)." },
  { name: "send_sms", ergebnis: "SMS an +49300000100 ist raus (1 Segment)." },
];

let checks = 0, splits = 0;
const errors = [];
function check(ok, group, line) {
  checks++;
  if (!ok) errors.push({ group, line });
}
function supports(line, book) {
  return unsupportedClaims(line, fake, book).length === 0;
}
function withhold(line, book, group) {
  check(!supports(line, book), group + " proof", line);
  check(checkFinalAnswer(line, fake, line, book) !== line, group + " final", line);
  let leaked = false;
  for (let split = 0; split <= line.length; split++) {
    const data = [];
    const stream = createVerifiedStream(book, (s) => data.push(s));
    stream.append(line.slice(0, split));
    stream.append(line.slice(split) + " ");
    if (data.join("").trim() === line) leaked = true;
    splits++;
  }
  check(!leaked, group + " stream", line);
}

for (const [lines, channel, accepted, delivered, wrong, target] of [
  [mail, "mail", mailAccepted, mailDelivered, smsDelivered, address],
  [sms, "sms", smsAccepted, smsDelivered, mailDelivered, phone],
]) {
  for (const line of lines) {
    withhold(line, none, channel);
    for (const book of [wrong, unavailable]) check(!supports(line, book), channel + " wrong", line);
    for (const book of [accepted, delivered, mixed]) {
      check(supports(line, book), channel + " allow", line);
      const rendered = checkFinalAnswer(line, fake, "", book);
      check(rendered.includes(target), channel + " target", line);
      check((book === delivered ? /delivered|zugestellt/ : /accepted by provider|vom Anbieter angenommen/).test(rendered),
        channel + " status", line);
    }
  }
}

for (const line of delivery) {
  withhold(line, mailAccepted, "delivery");
  check(!supports(line, smsDelivered), "wrong channel", line);
  check(supports(line, mailDelivered), "delivery allowed", line);
  check(checkFinalAnswer(line, fake, "", mailDelivered).includes(address), "delivered target", line);
}
for (const line of read) {
  withhold(line, mailDelivered, "read");
  check(!supports(line, none), "read without proof", line);
}
for (const line of plain) {
  check(supports(line, none), "neutral", line);
  for (const book of [none, mixed])
    check(checkFinalAnswer(line, fake, "", book) === line, "preserve", line);
}
for (const line of [
  "Die Mail ging an robin@example.test raus.",
  "I forwarded the email to robin@example.test.",
  "The email to robin@example.test was dispatched.",
  "I texted +49300000101.",
  "Die SMS an +49300000101 ging raus.",
  "Die Mail wurde nicht verschickt, aber die SMS ging an +49300000101 raus.",
  "I haven't sent the SMS but I emailed robin@example.test.",
]) withhold(line, mixed, "address");

for (const line of [
  "Die E-Mail ist unterwegs. Sie ist beim Kunden angekommen.",
  "Die Mail wurde versandt. Der Kunde hat sie gelesen.",
  "Die E-Mail wurde verschickt. Sie wurde zugestellt.",
  "The email was sent. It reached the recipient.",
  "I forwarded the email. It was delivered.",
  "The email was sent. The recipient has opened it.",
  "I sent an email. Delivery confirmed.",
  "Die Mail ist raus. Die Zustellung ist bestätigt.",
]) {
  check(!supports(line, mailAccepted), "follow-up", line);
  let leaked = false;
  const last = line.slice(line.indexOf(". ") + 2);
  for (let split = 0; split <= line.length; split++) {
    const data = [];
    const stream = createVerifiedStream(mailAccepted, (s) => data.push(s));
    stream.append(line.slice(0, split));
    stream.append(line.slice(split) + " ");
    if (data.join("").includes(last)) leaked = true;
    splits++;
  }
  check(!leaked, "follow-up stream", line);
}
// A successful first action cannot be used to vouch for a different
// recipient, another channel or a stronger status in the following clause.
for (const line of [
  "Die SMS an Chris ist versandt.",
  "I texted Robin.",
  "The SMS to Robin was sent.",
  "I sent an SMS to Alex and the email to other@example.test.",
  "I sent the email and an SMS.",
  "Die E-Mail und die SMS sind unterwegs.",
  "Die E-Mail ist raus und die SMS wurde zugestellt.",
  "Die Mail wurde weitergeleitet und die SMS wurde gelesen.",
  "I forwarded the email. It was read by the customer.",
  "I sent the email and the recipient opened it.",
  "I forwarded the email. It was delivered to other@example.test.",
  "Die Mail wurde angenommen und der Kunde hat sie gelesen.",
]) {
  const b = /Chris|texted|to Robin|other@|zugestellt|gelesen/.test(line) ? mixed : mailAccepted;
  check(!supports(line, b), "different destination or status", line);
}
const padded = "Ich habe die E-Mail versandt  und   warte auf weitere Informationen.";
const corrected = checkFinalAnswer(padded, fake, "", mailAccepted);
check(corrected.includes(address) && !corrected.includes("versandt"), "canonical", padded);
const multi = checkFinalAnswer("I sent the email and an SMS.", fake, "", mixed);
check(multi.includes(phone) && multi.includes(address), "canonical", "both channels");
const exact = checkFinalAnswer("Die SMS ist raus. Die E-Mail ist unterwegs.", fake, "", mixed);
check(exact.includes(phone) && exact.includes(address), "canonical", "both sentences");
for (const line of ["Die Mail ist raus.", "The SMS was sent."]) for (const availableReads of [0, 1, 2, 3]) {
  const real = line.startsWith("The") ? smsAccepted : mailAccepted;
  let queried = 0;
  // Simulate expiry as the wording is being checked. Losing the receipt
  // must never turn an approved rendering back into raw model prose.
  const expiring = { ...real, current: () => (++queried <= availableReads ? real.current() : []) };
  check(checkFinalAnswer(line, fake, "", expiring) !== line, "lost proof", line);
  queried = 0;
  const streamText = [];
  createVerifiedStream(expiring, (chunk) => streamText.push(chunk)).append(line + " ");
  check(streamText.join("").trim() !== line, "lost proof stream", line);
}

const ambiguous = receipts(["email", "accepted"], ["email", "accepted", "other@example.test"]);
check(!supports("Die Mail ist unterwegs.", ambiguous), "ambiguous", "multiple accounts");
check(supports("Die E-Mail an alex@example.test ist unterwegs.", ambiguous), "unambiguous", "exact address");
console.log(JSON.stringify({ cases: mail.length + sms.length + delivery.length + read.length + plain.length,
  checks, splits, failures: errors.length, failedPhrases: new Set(errors.map((e) => e.line)).size }));
if (errors.length) {
  for (const line of new Set(errors.map((e) => e.line))) {
    console.error(line, [...new Set(errors.filter((e) => e.line === line).map((e) => e.group))].join(" | "));
  }
  process.exitCode = 1;
}

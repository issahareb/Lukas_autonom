// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Proof of success: "is out" only with successful tool in the same move, and the final answer is the
 * last round instead of all intermediate stages. Counter-test built in: each claim is tested once
 * WITHOUT and once WITH proof — a test that always slips in or never slips up here.
 */
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

let errorValue = 0;
const check = (was, ok) => { if (!ok) { errorValue++; console.error("✗ " + was); } };

const dir = await mkdtemp(join(process.cwd(), ".check-erfolgsbeleg-"));
try {
  const out = join(dir, "action-receipts-compat.mjs");
  await build({ entryPoints: ["src/lib/action-receipts.ts"], outfile: out, bundle: true, platform: "node", format: "esm", logLevel: "error" });
  const { unsupportedClaims, correctionHint, selectFinalAnswer, checkFinalAnswer } = await import(pathToFileURL(out).href);

  const mailOk = [{ name: "email_send", ergebnis: "E-Mail an k@example.de gesendet (Message-ID abc)." }];
  const mailPending = [{ name: "email_send", ergebnis: 'NICHT ausgeführt — "email_send" ist als R2 eingestuft und braucht Annas ausdrückliche Freigabe.' }];
  const mailError = [{ name: "email_send", ergebnis: "Fehler: SMTP-Verbindung abgelehnt" }];

  check("Mail without a tool is recognized", unsupportedClaims("Die Mail an Herrn K. ist raus.", []).length === 1);
  check("initials alone do not identify a mailbox", unsupportedClaims("Die Mail an Herrn K. ist raus.", mailOk).length === 1);
  check("exact address", !unsupportedClaims("Die Mail an k@example.de ist raus.", mailOk).length);
  for (const sentence of [
    "I sent an email.", "The email was sent.", "The email was delivered.", "We called Alex.",
    "I sent the SMS.", "Callback scheduled.", "I did not call, but I sent the email.",
  ]) check(sentence, unsupportedClaims(sentence, []).length === 1);
  for (const sentence of [
    "The email hasn't been sent.", "I never sent the email.", "If the email is sent, call me.",
    "The email isn't sent yet.", "Die Mail kann erst morgen verschickt werden.",
    "Have you sent the email?", "The email will be sent.", "I will call tomorrow.",
  ]) check(sentence, !unsupportedClaims(sentence, []).length);
  for (const sentence of [
    "I sent an email.", "I sent the email to k@example.de.", "The email was sent.",
  ]) check(sentence, !unsupportedClaims(sentence, mailOk).length);
  for (const sentence of [
    "I sent the email to someone@example.de.", "The email was delivered.", "Die Mail an Bruno ist raus.",
    "Die Mail an anna@example.com ist raus.", "I emailed Bruno.", "I sent the email to k@example.de and another@example.de.",
  ]) check(sentence, unsupportedClaims(sentence, mailOk).length === 1);
  const subjectOnly = [{ name: "email_send", ergebnis: "E-Mail vom Mailserver akzeptiert. An: k@example.de | Betreff: anna@example.de | Message-ID: 1." }];
  check("subject cannot supply recipient", unsupportedClaims("I sent the email to anna@example.de.", subjectOnly).length === 1);
  const sms = [{ name: "send_sms", ergebnis: "SMS an +123 ist raus (1 Segment)." }];
  check("wrong number", unsupportedClaims("I sent the SMS to +124.", sms).length === 1);
  check("matching number", !unsupportedClaims("I sent the SMS to +123.", sms).length);
  check("English fallback", checkFinalAnswer("I sent the email.", []).startsWith("I could not verify"));
  check("Waiting authorisation is not a shipment", unsupportedClaims("Ich habe die Mail verschickt.", mailPending).length === 1);
  check("Failed shipment is not shipment", unsupportedClaims("E-Mail versendet.", mailError).length === 1);
  check("Announcement is not an assertion", unsupportedClaims("Sobald du freigibst, wird die Mail verschickt.", []).length === 0);
  check("Denial is not a claim", unsupportedClaims("Die Mail ist noch nicht raus.", []).length === 0);
  check("Question is not an assertion", unsupportedClaims("Soll ich die Mail abschicken?", []).length === 0);
  check("Call without call_an is recognized", unsupportedClaims("Ich habe Herrn K. gerade angerufen.", []).join() .includes("Anruf"));
  check("Call with ruf_an is busy", unsupportedClaims("Ich habe Herrn K. gerade angerufen.", [{ name: "ruf_an", ergebnis: '{"status":"gestartet"}' }]).length === 0);
  check("SMS without send_sms is recognized", unsupportedClaims("Die SMS ist raus.", []).length === 1);
  check("Other tool does not occupy mail", unsupportedClaims("Mail gesendet.", [{ name: "send_sms", ergebnis: "ok" }]).length === 1);
  check("Responses are uncontaminated",
    unsupportedClaims("Ich habe die Website geprüft. Der Build läuft, die Tests sind grün. Hier die Zusammenfassung.", []).length === 0);
  check("Two sets, two findings, no double",
    unsupportedClaims("Mail ist raus. Die Mail an Lisa ist auch verschickt. SMS gesendet.", []).length === 2);
  check("The correction indicates the result", correctionHint(["eine E-Mail sei versendet"]).includes("eine E-Mail sei versendet"));

  for (const result of ["", "ok", "Diese Mail ging vor Kurzem schon an QA — nicht erneut gesendet.",
    '{"status":"pending"}', "NOT-STOPP AKTIV", "E-Mail war nur ein Entwurf"]) {
    check("No positive transit document", unsupportedClaims("Mail gesendet.", [{name:"email_send", ergebnis:result}]).length === 1);
  }
  check("Real acceptance by mail servers", !unsupportedClaims("Mail gesendet.", [
    {name:"email_send",ergebnis:'E-Mail vom Mailserver akzeptiert. An: qa@example.test | Betreff: "Test" | Message-ID: test.'},
  ]).length);
  check("Call scheduled, no call yet", !unsupportedClaims("Rückruf eingeplant.", [
    {name:"plane_rueckruf",ergebnis:JSON.stringify({status:"geplant",id:"qa",hinweis:"Noch kein Anruf gestartet."})},
  ]).length);
  check("Unclear call", unsupportedClaims("Ich habe angerufen.", [{name:"ruf_an",ergebnis:'{"status":"uncertain"}'}]).length === 1);
  check("SMS with document", !unsupportedClaims("SMS gesendet.", [{name:"send_sms",ergebnis:"SMS an +123 ist raus (1 Segment)."}]).length);
  check("Re-examine the last wording", checkFinalAnswer("Mail gesendet.", [], "Entwurf geprüft.") === "Entwurf geprüft.");
  check("Withholding unsupported designs", !checkFinalAnswer("Mail gesendet.", [], "Die Mail ist raus.").includes("ist raus"));
  check("Accepted response received", checkFinalAnswer("Mail gesendet.", mailOk) === "Mail gesendet.");

  check("Acceptance is not proof of delivery", unsupportedClaims("Die Mail wurde zugestellt.", mailOk).length === 1);
  const lang = "Ergebnis: ".padEnd(200, "x");
  check("Long last round replaced intermediate stages", selectFinalAnswer(["Ich schau kurz nach.", "\n\n", lang], lang) === lang);
  check("short last round retains the draft", selectFinalAnswer(["Befund A.", "\n\n", "Erledigt."], "Erledigt.") === "Befund A.\n\nErledigt.");

  const route = readFileSync("src/routes/anthropic.ts", "utf8");
  check("The loop checks every answer including a correction", /toolCalls\.length === 0\) \{\s*const unsupported = unsupportedClaims/.test(route));
  check("Each tool result is noted as proof", route.includes("outcomes.push({ name: toolCall.name"));
  check("Corrections always use the guarded empty tool set", route.includes("receiptChecked ? correction.tools : offeredTools"));
  check("Correction output cannot stream before verification", route.includes("onDelta: receiptChecked ? undefined : onDelta"));
} finally { await rm(dir, { recursive: true, force: true }); }

if (errorValue) { console.error(`${errorValue} Fehler im Erfolgsbeleg.`); process.exit(1); }
console.log("OK — proof of success: no \"is out\" without a successful tool, announcements remain free, final answer without intermediate statuses.");

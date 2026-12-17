// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Erfolgsbeleg: "ist raus" nur mit erfolgreichem Werkzeug im selben Zug,
 * und die Endantwort ist die letzte Runde statt aller Zwischenstaende.
 *
 * Gegenprobe eingebaut: jede Behauptung wird einmal OHNE und einmal MIT Beleg
 * geprueft — eine Pruefung, die immer anschlaegt oder nie, faellt hier auf.
 */
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

let fehler = 0;
const pruefe = (was, ok) => { if (!ok) { fehler++; console.error("✗ " + was); } };

const dir = await mkdtemp(join(process.cwd(), ".check-erfolgsbeleg-"));
try {
  const out = join(dir, "erfolgsbeleg.mjs");
  await build({ entryPoints: ["src/lib/erfolgsbeleg.ts"], outfile: out, bundle: true, platform: "node", format: "esm", logLevel: "error" });
  const { unbelegteErfolge, korrekturHinweis, waehleEndantwort, pruefeEndantwort } = await import(pathToFileURL(out).href);

  const mailOk = [{ name: "email_send", ergebnis: "E-Mail an k@example.de gesendet (Message-ID abc)." }];
  const mailWartet = [{ name: "email_send", ergebnis: 'NICHT ausgeführt — "email_send" ist als R2 eingestuft und braucht Annas ausdrückliche Freigabe.' }];
  const mailFehler = [{ name: "email_send", ergebnis: "Fehler: SMTP-Verbindung abgelehnt" }];

  pruefe("Mail ohne Werkzeug wird erkannt", unbelegteErfolge("Die Mail an Herrn K. ist raus.", []).length === 1);
  pruefe("Mail mit Erfolg ist belegt", unbelegteErfolge("Die Mail an Herrn K. ist raus.", mailOk).length === 0);
  pruefe("wartende Freigabe ist kein Versand", unbelegteErfolge("Ich habe die Mail verschickt.", mailWartet).length === 1);
  pruefe("gescheiterter Versand ist kein Versand", unbelegteErfolge("E-Mail versendet.", mailFehler).length === 1);
  pruefe("Ankuendigung ist keine Behauptung", unbelegteErfolge("Sobald du freigibst, wird die Mail verschickt.", []).length === 0);
  pruefe("Verneinung ist keine Behauptung", unbelegteErfolge("Die Mail ist noch nicht raus.", []).length === 0);
  pruefe("Frage ist keine Behauptung", unbelegteErfolge("Soll ich die Mail abschicken?", []).length === 0);
  pruefe("Anruf ohne ruf_an wird erkannt", unbelegteErfolge("Ich habe Herrn K. gerade angerufen.", []).join() .includes("Anruf"));
  pruefe("Anruf mit ruf_an ist belegt", unbelegteErfolge("Ich habe Herrn K. gerade angerufen.", [{ name: "ruf_an", ergebnis: '{"status":"gestartet"}' }]).length === 0);
  pruefe("SMS ohne send_sms wird erkannt", unbelegteErfolge("Die SMS ist raus.", []).length === 1);
  pruefe("anderes Werkzeug belegt keine Mail", unbelegteErfolge("Mail gesendet.", [{ name: "send_sms", ergebnis: "ok" }]).length === 1);
  pruefe("gewoehnliche Antworten bleiben unberuehrt",
    unbelegteErfolge("Ich habe die Website geprüft. Der Build läuft, die Tests sind grün. Hier die Zusammenfassung.", []).length === 0);
  pruefe("zwei Saetze, zwei Befunde, kein doppelter",
    unbelegteErfolge("Mail ist raus. Die Mail an Lisa ist auch verschickt. SMS gesendet.", []).length === 2);
  pruefe("Korrekturhinweis nennt den Befund", korrekturHinweis(["eine E-Mail sei versendet"]).includes("eine E-Mail sei versendet"));

  for (const result of ["", "ok", "Diese Mail ging vor Kurzem schon an QA — nicht erneut gesendet.",
    '{"status":"pending"}', "NOT-STOPP AKTIV", "E-Mail war nur ein Entwurf"]) {
    pruefe("kein positiver Versandbeleg", unbelegteErfolge("Mail gesendet.", [{name:"email_send", ergebnis:result}]).length === 1);
  }
  pruefe("echte Annahme durch Mailserver", !unbelegteErfolge("Mail gesendet.", [
    {name:"email_send",ergebnis:'E-Mail vom Mailserver akzeptiert. An: qa@example.test | Betreff: "Test" | Message-ID: test.'},
  ]).length);
  pruefe("Rückruf geplant, noch kein Anruf", !unbelegteErfolge("Rückruf eingeplant.", [
    {name:"plane_rueckruf",ergebnis:JSON.stringify({status:"geplant",id:"qa",hinweis:"Noch kein Anruf gestartet."})},
  ]).length);
  pruefe("unklarer Anruf", unbelegteErfolge("Ich habe angerufen.", [{name:"ruf_an",ergebnis:'{"status":"uncertain"}'}]).length === 1);
  pruefe("SMS mit Beleg", !unbelegteErfolge("SMS gesendet.", [{name:"send_sms",ergebnis:"SMS an +123 ist raus (1 Segment)."}]).length);
  pruefe("letzte Formulierung wieder prüfen", pruefeEndantwort("Mail gesendet.", [], "Entwurf geprüft.") === "Entwurf geprüft.");
  pruefe("unbelegte Entwürfe zurückhalten", !pruefeEndantwort("Mail gesendet.", [], "Die Mail ist raus.").includes("ist raus"));
  pruefe("belegte Antwort erhalten", pruefeEndantwort("Mail gesendet.", mailOk) === "Mail gesendet.");

  pruefe("Annahme ist kein Zustellnachweis", unbelegteErfolge("Die Mail wurde zugestellt.", mailOk).length === 1);
  const lang = "Ergebnis: ".padEnd(200, "x");
  pruefe("lange letzte Runde ersetzt Zwischenstaende", waehleEndantwort(["Ich schau kurz nach.", "\n\n", lang], lang) === lang);
  pruefe("kurze letzte Runde behaelt den Entwurf", waehleEndantwort(["Befund A.", "\n\n", "Erledigt."], "Erledigt.") === "Befund A.\n\nErledigt.");

  const route = readFileSync("src/routes/anthropic.ts", "utf8");
  pruefe("die Schleife prueft vor dem Abschluss", /toolCalls\.length === 0\) \{\s*const unbelegt = belegGeprueft \? \[\] : unbelegteErfolge/.test(route));
  pruefe("jedes Werkzeugergebnis wird als Beleg gemerkt", route.includes("ausgaenge.push({ name: toolCall.name"));
  pruefe("hoechstens eine Korrekturrunde", (route.match(/belegGeprueft = true/g) ?? []).length === 1);
} finally { await rm(dir, { recursive: true, force: true }); }

if (fehler) { console.error(`${fehler} Fehler im Erfolgsbeleg.`); process.exit(1); }
console.log("OK — Erfolgsbeleg: kein \"ist raus\" ohne erfolgreiches Werkzeug, Ankündigungen bleiben frei, Endantwort ohne Zwischenstände.");

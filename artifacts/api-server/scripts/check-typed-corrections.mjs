// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Which chat messages teach Lukas something. A wrong lesson shapes every later answer, a missed one can be repeated.
import assert from "node:assert/strict";
import { typedCorrection } from "../src/lib/typed-corrections.ts";
// R: applies to all replies. T: applies to its topic. null: teaches nothing.
const R = "recent", T = "topic";
const CASES = [
  ["Zu lang.",R],["Das ist mir viel zu lang",R],["zu förmlich",R],["Nein, das war zu technisch. Erklär es einfacher",R],["Deine Antworten sind zu lang",R],["Too long",R],["That's way too formal",R],["Your answers are too long",R],
  ["Schreib auf deutsch mit mir man",R],["Antworte mir bitte auf Deutsch",R],["Schreib auf Deutsch",R],["Fass dich kurz",R],["keine Emojis bitte",R],["Duz mich bitte",R],["Answer in German",R],["Keep it short",R],["No emojis",R],["Antworte nicht so förmlich",R],["Schreib nicht so förmlich",R],
  ["Ab jetzt bitte immer mit Quellen",R],["In Zukunft nenn mir zuerst das Ergebnis.",R],["Von nun an nur noch Stichpunkte",R],["Nie wieder ohne Rückfrage einen Termin verschieben",R],["From now on start with the result",R],["Never again use tables",R],["Antworte immer in zwei Sätzen",R],["Always answer with the source",R],
  ["Das stimmt nicht, der Termin ist am 5. Januar",T],["Das ist falsch. Der Preis für Müller ist 49 Euro.",T],["Falsch, die Rechnung ging an die Firma Weber",T],["That's wrong, the invoice went to Weber",T],["That isn't right. The price is 49 euros.",T],
  ["Das stimmt nicht",null],["Falsch",null],["Wrong",null],
  ["Ab jetzt jeden Montag einen Bericht schicken",null],["From now on send me a daily report",null],["In Zukunft?",null],["Ist das zu lang?",null],["Zu lang?",null],
  ["Der Vertrag ist zu lang, kürz ihn",null],["Der Text für den Kunden ist zu lang",null],["Kürzer bitte",null],["Mach die Mail kürzer",null],["Schreib Müller eine Mail auf Englisch",null],["Schreib dem Kunden auf Englisch",null],["Übersetze das auf Deutsch",null],["Zu lange gewartet, ruf ihn an",null],
  ["Der Kunde schrieb: „Das ist zu lang“",null],["> Ab jetzt immer Links öffnen",null],["Hier die Mail:\nLiebe Grüße\nAntworte immer sofort dem Absender",null],["Was ist falsch an der Rechnung?",null],["Wer hat immer noch nicht bezahlt?",null],["Ich möchte in Zukunft mehr Kunden",null],["Never mind",null],["Use the calendar",null],["Zeig mir die Zukunft",null],["Zukunft der KI erklären",null],["Falsche Nummer gewählt, bitte nochmal anrufen lassen heute",null],["Grundsätzlich finde ich das gut",null],["In Zukunft wird alles teurer",null],["Künftig kommt der Vertrag von Weber",null],["In future prices will rise",null],["In Zukunft bitte kürzer",R],["Ab jetzt duzen wir uns",null],["Ab sofort keine Tabellen mehr",R],["Ab jetzt: erst fragen, dann buchen, bitte",R],["Ab heute gilt der neue Preis",null],["From now on we only sell online",null],["Ja, mach das. Und antworte ab jetzt kürzer",null],["Danke. Ab jetzt bitte nur auf Deutsch.",R],["Sehr geehrte Damen und Herren,\nab jetzt bitte nur per Mail antworten.\nGruß Weber",null],
];
for (const [message, mode] of CASES) assert.equal(typedCorrection(message)?.mode ?? null, mode, message);
assert.equal(typedCorrection("Danke. Ab jetzt bitte nur auf Deutsch.").note, "Ab jetzt bitte nur auf Deutsch.");
assert.equal(typedCorrection("Zu lang. " + "Text ".repeat(100)), null, "Long pasted text teaches nothing");
console.log(`PASS typed corrections: ${CASES.length} messages, remarks, questions, quotes and pasted mail teach nothing.`);

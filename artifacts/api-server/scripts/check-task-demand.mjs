// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * What a task needs is calculated before the first request (lib/lukas-core/src/model/task-demand.ts):
 * small for small talk, own data and web lookups, large for analysis and code, top only for work that
 * justifies the question for a frontier model. And what happens when the estimate was too low
 * (ModelSteps in escalation.ts): first the larger normal model, only then a frontier one.
 */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

for (const name of Object.keys(process.env)) if (/^LUKAS_|_API_KEY$|_BASE_URL$/.test(name)) delete process.env[name];
process.env.AI_INTEGRATIONS_OPENAI_API_KEY = "test-not-a-key";
const dir = mkdtempSync(join(process.cwd(), ".demand-check-"));
const entry = join(dir, "entry.ts"), core = "../../../lib/lukas-core/src/model/";
writeFileSync(entry, `export * from "${core}task-demand";
export { ModelSteps } from "${core}escalation";
export { routeLukasModel, demandOf } from "${core}model-router";`);
let m;
try {
  await build({ entryPoints: [entry], outfile: join(dir, "b.mjs"), bundle: true, format: "esm", platform: "node", logLevel: "silent", packages: "external",
    plugins: [{ name: "logger", setup(b) {
      b.onResolve({ filter: /(^|\/)logger(\.ts)?$/ }, () => ({ path: "logger", namespace: "stub" }));
      b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "export const logger = { info() {}, warn() {}, error() {} };" }));
    } }] });
  m = await import(pathToFileURL(join(dir, "b.mjs")));
} finally { rmSync(dir, { recursive: true, force: true }); }

const demand = (task, more = {}) => m.taskDemand({ task, ...more });
let checked = 0;
/** All texts must get this level, and if given one of these kinds. */
function expect(level, kinds, texts) {
  for (const text of texts) {
    const d = demand(text);
    assert.equal(d.level, level, `${text.slice(0, 90)} -> ${JSON.stringify(d)}`);
    if (kinds.length) assert.ok(kinds.includes(d.kind), `${text.slice(0, 90)} -> ${d.kind}`);
    assert.equal(d.points, d.factors.reduce((sum, f) => sum + f.points, 0), "the points add up");
    checked++;
  }
}

expect("small", ["chat"], ["Hallo Lukas!", "Danke dir!", "Alles klar, bis später.", "Guten Morgen", "Vielen Dank für die Hilfe.", "Was ist ein Repository?", "Kannst du programmieren?"]);
expect("small", ["data"], [
  "Wie viel Umsatz haben wir diesen Monat gemacht?", "Wie hoch war der Umsatz im November?", "Welche Termine habe ich morgen?",
  "Zeig mir die offenen Rechnungen.", "Wann ist mein nächster Termin?", "Wie viele Kunden haben wir?", "Wer hat heute angerufen und welche Anrufe sind offen?",
  "Was steht heute im Kalender?", "Hallo Lukas, wie viele neue Mails habe ich?", "Hat sich Frau Berger wegen des Angebots gemeldet?",
  "Kannst du mir mal zeigen, welche Aufgaben noch offen sind?", "How much revenue did we make in May?", "Show me the open invoices", "Which appointments do I have on Friday?",
  "Erinnere mich morgen um 9 an den Steuerberater", "Trag Dienstag 15 Uhr Zahnarzt ein", "Hast du die Mail an Herrn Keller schon geschickt?",
]);
expect("small", ["web"], [
  "Wie wird das Wetter morgen in Essen?", "Such im Internet nach den Öffnungszeiten vom Bürgeramt.", "Wie viel kostet das iPhone 18?",
  "Wer hat gestern in der Bundesliga gewonnen?", "Wie steht der Goldpreis gerade online?", "What's the weather in Berlin?", "Search the web for the opening hours of the Louvre.",
]);
expect("small", ["question", "chat"], ["Wann wurde die Berliner Mauer gebaut?", "Wer ist der Bundeskanzler?", "Wie spät ist es in Tokio?"]);
expect("small", ["question"], ["Fasse das kurz zusammen", "Was habe ich gestern mit dem Steuerberater besprochen?", "Was ist 17% von 2340?"]);
expect("medium", ["text"], ["Übersetze das ins Englische: Guten Tag, wir melden uns.", "Uebersetze das bitte.", "Nenn mir 5 Ideen für einen Firmennamen", "Warum hast du das nicht gemacht?", "Erkläre mir ausführlich, wie Photosynthese funktioniert"]);
expect("medium", ["effect"], ["Lösche den Termin am Montag", "Buche mir einen Tisch für 4 Personen", "Schreib eine Mail an Herrn Keller, dass wir Dienstag kommen.", "Ruf bitte Frau Berger an.", "Erstelle ein Angebot für 40 Stunden Beratung.", "Schick die Rechnung an den Kunden."]);
expect("large", ["analysis"], [
  "Analysiere die Umsätze der letzten drei Monate und begründe den Rückgang.", "Vergleiche die drei Angebote und begründe deine Empfehlung.",
  "Entwickle ein Konzept für unsere Kundengewinnung.", "Warum genau ist der Umsatz im Oktober eingebrochen?",
  "Mach einen Businessplan für mein Taxiunternehmen", "Prüfe den Vertrag auf Risiken", "Finde heraus, warum die Website langsam ist",
]);
expect("large", ["code"], ["Behebe den Fehler im Login-Skript.", "Prüfe den Pull Request 12.", "TypeError: undefined is not a function", "Bau mir eine App", "Kannst du mir eine Landingpage bauen?", "Mach meine Website schöner",
  "Programmier mir ein Snake-Spiel", "Kannst du mir einen kleinen Rechner programmieren?", "Ich will ein Quiz für die Schule programmiert haben", "Program me a chess game"]);
expect("large", ["long"], ["wort ".repeat(3000)]);
expect("top", [], [
  "Entwickle eine komplette Web-App für Terminbuchung mit umfassender Architektur und Tests.",
  "Baue mir von Grund auf einen Online-Shop mit Kundenkonto und Bezahlung.",
  "Das ist eine schwere Aufgabe: finde heraus, warum die Buchungen doppelt ankommen.",
  "Nimm dafür das stärkste Modell.", "Build a booking platform from scratch with a thorough migration plan.",
  "Schreib eine umfassende Strategie für den Markteintritt mit gründlicher Wettbewerbsanalyse.",
]);
// A question about own data that wants a judgement, or a change, is more than a lookup.
for (const text of ["Wie viel Umsatz brauchen wir, und welche Strategie empfiehlst du?", "Welche Kunden sollten wir zuerst anrufen und warum?",
  "Zeig mir die offenen Rechnungen und schick allen eine Mahnung per Mail."]) assert.notEqual(demand(text).level, "small", text);
// A question about building something is not the order to build it.
assert.notEqual(demand("Wie erstelle ich eine App?").level, "top");
assert.equal(demand("Was kostet es, eine App entwickeln zu lassen?").level, "small");

// The work itself says more than the wording.
assert.equal(demand("Hallo", { usedTools: ["execute_command"] }).profile, "code");
assert.equal(demand("ok", { usedTools: ["email_send"] }).kind, "effect");
assert.equal(demand("Wie viele Kunden haben wir?", { iteration: 2 }).profile, "fast");
assert.equal(demand("Wie viele Kunden haben wir?", { iteration: m.LONGER_THAN_EXPECTED }).profile, "general", "a quick task that takes many rounds was not quick");
assert.equal(demand("Hallo", { stuck: true }).profile, "reasoning", "stuck: the large model");
assert.equal(demand("Behebe den Fehler im Login-Skript.", { stuck: true }).profile, "code", "code stays code");

// Stuck: first the larger normal model with a clean slate, then the causes count again for a frontier model.
const small = { provider: "openai", model: "small", profile: "fast", reason: "" }, large = { ...small, model: "large", profile: "reasoning" };
const routes = (stuck) => stuck ? large : small;
let steps = new m.ModelSteps();
let r = steps.next(routes, { schwer: false, fehlrunden: 1, weiterHinweise: 0, runde: 3 });
assert.deepEqual([r.route.model, r.raised], ["small", false], "one failure is nothing special");
r = steps.next(routes, { schwer: false, fehlrunden: 2, weiterHinweise: 0, runde: 4 });
assert.deepEqual([r.route.model, r.raised, r.difficulty.fehlrunden ?? 0], ["large", true, 0], "two failures: larger model, no question yet");
r = steps.next(routes, { schwer: false, fehlrunden: 3, weiterHinweise: 0, runde: 5 });
assert.deepEqual([r.route.model, r.raised, r.difficulty.fehlrunden], ["large", false, 1]);
r = steps.next(routes, { schwer: false, fehlrunden: 4, weiterHinweise: 0, runde: 6 });
assert.equal(r.difficulty.fehlrunden, 2, "it failed twice as well: now a frontier model may come up");
r = steps.next(routes, { schwer: false, fehlrunden: 0, weiterHinweise: 0, runde: 7 });
r = steps.next(routes, { schwer: false, fehlrunden: 1, weiterHinweise: 0, runde: 8 });
assert.equal(r.difficulty.fehlrunden, 1, "a round that worked resets the count");
steps = new m.ModelSteps();
r = steps.next(() => large, { schwer: false, fehlrunden: 2, runde: 4 });
assert.deepEqual([r.raised, r.difficulty.fehlrunden], [false, 2], "nothing larger to go to: the cause counts at once");
r = new m.ModelSteps().next(routes, { schwer: true, fehlrunden: 0, runde: 1 });
assert.deepEqual([r.raised, r.difficulty.schwer], [false, true], "a top task asks right at the start");

// The router uses the calculation.
const route = (userText, more = {}) => m.routeLukasModel({ userText, ...more });
assert.equal(route("Wie viel Umsatz haben wir diesen Monat gemacht?").profile, "fast");
assert.equal(route("weiter", { previousUserText: "Analysiere die Umsätze der letzten drei Monate und begründe den Rückgang." }).profile, "reasoning");
assert.match(route("Wie viel Umsatz haben wir diesen Monat gemacht?").reason, /eigenen Daten|own data/);
console.log(`OK — Task demand: ${checked} texts, tools, rounds and the step to the larger model.`);

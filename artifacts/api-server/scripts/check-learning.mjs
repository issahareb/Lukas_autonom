// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check that Lukas learns from what he actually did. What was there before: a closed learning loop —
 * but only for Moltbook. recordAction → recordActionOutcome → evaluateStrategies → Success Rate →
 * Next Decision. Four types of action, all four Moltbooks. And everywhere else, Lukas did something,
 * it went wrong, and next time, he didn't know about it. Four qualities must be right, and three of
 * them are easy to build wrong: 1. THE KEY. "browser_do has failed" does not help. "blowser_Do at
 * higgsfield has failed three times, always on 'button not found'" helps. Too finely cut (full URL
 * with parameters) there are never two experiences on the same thing - and thus never a lesson. A
 * tool can fail without throwing: "The site could not be used: ..." is a normal back-offer. Without
 * this case, the success rate surged at 100% and nothing would be learned. Conversely, a harmless
 * response must NOT be considered a failure — that would put him off something that works. 3. THE
 * BACK. Once failed, bad luck, three times is a pattern. Whoever writes each individual case in the
 * prompt grasps the lines that matter. 4. A table-only experience is not learning; the text must
 * state the reason, not just the number.
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".lern-check-"));
const out = join(dir, "learning.mjs");
const mock = join(dir, "attrappe.mjs");

/*
 * The database dummy simply returns what's in globalThis.__lines. It doesn't have to do anything —
 * the count is intentionally in TypeScript, not SQL, so that's exactly what's checkable here.
 */
writeFileSync(
  mock,
  `globalThis.__zeilen = [];
globalThis.__eingefuegt = [];
export const erfahrungenTable = new Proxy({}, { get: (_t, k) => String(k) });
export const and = () => ({}); export const eq = () => ({});
export const gte = () => ({}); export const desc = () => ({}); export const ne = () => ({});
export const db = {
  select: () => ({
    from: () => ({
      where: () => ({ limit: async () => globalThis.__zeilen, orderBy: () => ({ limit: async () => globalThis.__korrekturen ?? [] }) }),
      orderBy: () => ({ limit: async () => globalThis.__zeilen }),
    }),
  }),
  insert: () => ({ values: async (w) => { globalThis.__eingefuegt.push(w); } }),
};
export const logger = { info() {}, warn() {}, error() {}, debug() {} };
`,
);

await build({
  entryPoints: ["src/lib/learning.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: out,
  alias: { "@workspace/db": mock, "drizzle-orm": mock },
  plugins: [
    { name: "a", setup(b) { b.onResolve({ filter: /(^|\/)logger$/ }, () => ({ path: mock })); } },
  ],
  logLevel: "silent",
});

const { kontextAus: contextOff, istMisserfolg: isFailure, merkeErfahrung: recordExperience, schlechteLehren: badLessons, lehrenText: lessonsText, bisherGescheitert: previousFailed, merkeBewertung: recordRating, betreiberKorrekturenText: operatorCorrectionsText } =
  await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let errorValue = 0;
const check = (was, condition) => {
  if (!condition) {
    console.error(`FEHLER: ${was}`);
    errorValue++;
  }
};

// ── 1. Der Schlüssel ──────────────────────────────────────────────────────
check(
  "Two sides of the same domain fall on the same key",
  contextOff("browse_page", { url: "https://www.higgsfield.ai/a?x=1" }) ===
    contextOff("browse_page", { url: "https://higgsfield.ai/b/c" }),
);
check(
  "It is the domain, not the entire URL.",
  contextOff("fetch_url", { url: "https://example.com/lang/pfad?q=1" }) === "example.com",
);
check(
  "different domains remain different – otherwise he learned nonsense",
  contextOff("fetch_url", { url: "https://a.test/" }) !==
    contextOff("fetch_url", { url: "https://b.test/" }),
);
check(
  "at browser_do, the session counts",
  contextOff("browser_do", { sitzung: "higgsfield", schritte: [] }) === "higgsfield",
);
check(
  "For commands, only the program, not the arguments",
  contextOff("execute_command", { command: "npm run build --workspace=x" }) === "npm",
);
check(
  "Broken URLs do not result in a key instead of a wrong one",
  contextOff("fetch_url", { url: "keine-url" }) === "",
);

// What counts as failure — — — — — —— —
for (const text of [
  "Fehler: ECONNREFUSED",
  "Error: unavailable file",
  '{"status":"error"}',
  "Die Seite liess sich nicht bedienen: Timeout",
  "SMS an +49… nicht zugestellt: Guthaben",
  "Der Vorschlag konnte nicht übernommen werden",
]) {
  check(`erkannt als Misserfolg: "${text.slice(0, 40)}…"`, isFailure(text));
}
// The opposite is the more important: a false "failed" would get Lukas away from something that
// works.
for (const text of [
  "Alle Schritte durch — jetzt auf: Higgsfield (https://higgsfield.ai/dashboard)",
  "Gefunden: 12 Treffer",
  "Text contains Error: as an example.",
  "Die Mail liegt als Entwurf im Dashboard.",
  "",
]) {
  check(`gilt NICHT als Misserfolg: "${text.slice(0, 40)}…"`, !isFailure(text));
}

// Strategie Modell Strategie Modell Edelstein Edelstein • • — — – – - ++ Protein
globalThis.__eingefuegt = [];
await recordExperience({
  werkzeug: "browser_do",
  eingabe: { sitzung: "higgsfield" },
  ergebnis: "Die Seite liess sich nicht bedienen: Knopf nicht gefunden",
  conversationId: 7,
});
const stored = globalThis.__eingefuegt[0];
check("The experience is taken away", Boolean(stored));
check("With the right outcome", stored.gelungen === false);
check("with the reason", stored.grund.includes("Knopf nicht gefunden"));
check("and the key", stored.kontext === "higgsfield");

// A mistake in learning must NEVER tip the train.
globalThis.__eingefuegt = null; // push() throws the same
let thrown = false;
try {
  await recordExperience({ werkzeug: "x", eingabe: {}, ergebnis: "ok" });
} catch {
  thrown = true;
}
check("a mistake in noting does not throw into the train", !thrown);
globalThis.__eingefuegt = [];

// Edelstein Strategie Strategie Edelstein • • — – — –
const experience = (tool, context, succeeded, reason = "") => ({ werkzeug: tool, kontext: context, gelungen: succeeded, grund: reason });

// Twice failed, no pattern has yet.
globalThis.__zeilen = [
  experience("browser_do", "higgsfield", false, "Knopf nicht gefunden"),
  experience("browser_do", "higgsfield", false, "Knopf nicht gefunden"),
];
check("twice failed yet no teaching", (await badLessons()).length === 0);

// Three times already.
globalThis.__zeilen.push(experience("browser_do", "higgsfield", false, "Cookie-Banner im Weg"));
const lessons = await badLessons();
check("Three times failed gives a lesson", lessons.length === 1);
check("With the correct count", lessons[0].versuche === 3 && lessons[0].gelungen === 0);
check(
  "and the most frequent reason, not the last",
  lessons[0].haeufigsterGrund === "Knopf nicht gefunden",
);

// What works mostly does not belong in the prompt.
globalThis.__zeilen = [
  experience("web_search", "", true),
  experience("web_search", "", true),
  experience("web_search", "", true),
  experience("web_search", "", false, "Timeout"),
];
check("What usually works is not reported", (await badLessons()).length === 0);

// Different contexts are NOT thrown together.
globalThis.__zeilen = [
  experience("browse_page", "a.test", false, "403"),
  experience("browse_page", "a.test", false, "403"),
  experience("browse_page", "a.test", false, "403"),
  experience("browse_page", "b.test", true),
  experience("browse_page", "b.test", true),
  experience("browse_page", "b.test", true),
];
const separated = await badLessons();
check("The broken domain is reported", separated.length === 1 && separated[0].kontext === "a.test");
check("the not functioning", !separated.some((l) => l.kontext === "b.test"));

// Fähigkeiten Strategie Modell Edelstein ++ konzept — – • ≤ Protein
globalThis.__zeilen = [
  experience("browser_do", "higgsfield", false, "Cookie-Banner im Weg"),
  experience("browser_do", "higgsfield", false, "Cookie-Banner im Weg"),
  experience("browser_do", "higgsfield", false, "Knopf nicht gefunden"),
  experience("browser_do", "higgsfield", true),
];
const text = await lessonsText();
check("The prompt block calls the tool", text.includes("browser_do"));
check("and where it was", text.includes("higgsfield"));
check("and the counting", text.includes("1 von 4"));
check(
  "and WORAN it lay – without the reason it would only be a sad number",
  text.includes("Cookie-Banner im Weg"),
);
check(
  "and it remains a count, not a ban",
  text.includes("kein Verbot") || text.includes("Zählung"),
);

globalThis.__zeilen = [];
check("Without experience, nothing is in the prompt", (await lessonsText()) === "");

// The targeted question is Edelstein — — • • Edelstein – –
globalThis.__zeilen = [
  experience("browser_do", "higgsfield", false, "Cookie-Banner im Weg"),
  experience("browser_do", "higgsfield", false, "Cookie-Banner im Weg"),
];
const stand = await previousFailed("browser_do", { sitzung: "higgsfield" });
check("The specific question counts with", stand.versuche === 2 && stand.gelungen === 0);
check("and gives the reason", stand.grund === "Cookie-Banner im Weg");

// Operator thumb Strategie Strategie Strategie — — —
globalThis.__eingefuegt = [];
await recordRating({ conversationId: 3, messageId: 41, gut: false, notiz: "  Zu lang,\n  und der Preis war falsch " });
const rating = globalThis.__eingefuegt[0];
check("The evaluation is filed as a 'response'", rating?.werkzeug === "antwort" && rating.gelungen === false);
check("The note is cleaned", rating?.grund === "Zu lang, und der Preis war falsch");
check("No block without corrections", (await operatorCorrectionsText()) === "");
globalThis.__korrekturen = [{ grund: "Zu lang, und der Preis war falsch", createdAt: new Date("2026-12-01") }];
const correction = await operatorCorrectionsText();
check("The correction is in the prompt block.", correction.includes("Preis war falsch") && correction.includes("{{BETREIBER_GROSS}}S KORREKTUREN"));
globalThis.__zeilen = [];
check("and arrives at the prompt via teachtext", (await lessonsText()).includes("Preis war falsch"));
globalThis.__korrekturen = [];

if (errorValue > 0) process.exit(1);
console.log(
  "OK — Learning: Outputs are noticed, the same things coincide, from three failures the reason is in the prompt, thumb-down notes of the operator also.",
);

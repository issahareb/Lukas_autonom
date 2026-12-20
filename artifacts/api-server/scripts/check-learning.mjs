// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check that Lukas learns from what he actually did. What was there before: a closed learning loop —
 * but only for Moltbook. recordAction → recordActionOutcome → evaluateStrategies → Success Rate →
 * Next Decision. Four types of action, all four Moltbooks. And everywhere else, Luke did something,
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
const attrappe = join(dir, "attrappe.mjs");

/*
 * The database dummy simply returns what's in globalThis.__lines. It doesn't have to do anything —
 * the count is intentionally in TypeScript, not SQL, so that's exactly what's checkable here.
 */
writeFileSync(
  attrappe,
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
  alias: { "@workspace/db": attrappe, "drizzle-orm": attrappe },
  plugins: [
    { name: "a", setup(b) { b.onResolve({ filter: /(^|\/)logger$/ }, () => ({ path: attrappe })); } },
  ],
  logLevel: "silent",
});

const { kontextAus, istMisserfolg, merkeErfahrung, schlechteLehren, lehrenText, bisherGescheitert, merkeBewertung, betreiberKorrekturenText } =
  await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let fehler = 0;
const pruefe = (was, bedingung) => {
  if (!bedingung) {
    console.error(`FEHLER: ${was}`);
    fehler++;
  }
};

// ── 1. Der Schlüssel ──────────────────────────────────────────────────────
pruefe(
  "Two sides of the same domain fall on the same key",
  kontextAus("browse_page", { url: "https://www.higgsfield.ai/a?x=1" }) ===
    kontextAus("browse_page", { url: "https://higgsfield.ai/b/c" }),
);
pruefe(
  "It is the domain, not the entire URL.",
  kontextAus("fetch_url", { url: "https://example.com/lang/pfad?q=1" }) === "example.com",
);
pruefe(
  "different domains remain different – otherwise he learned nonsense",
  kontextAus("fetch_url", { url: "https://a.test/" }) !==
    kontextAus("fetch_url", { url: "https://b.test/" }),
);
pruefe(
  "at browser_do, the session counts",
  kontextAus("browser_do", { sitzung: "higgsfield", schritte: [] }) === "higgsfield",
);
pruefe(
  "For commands, only the program, not the arguments",
  kontextAus("execute_command", { command: "npm run build --workspace=x" }) === "npm",
);
pruefe(
  "Broken URLs do not result in a key instead of a wrong one",
  kontextAus("fetch_url", { url: "keine-url" }) === "",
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
  pruefe(`erkannt als Misserfolg: "${text.slice(0, 40)}…"`, istMisserfolg(text));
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
  pruefe(`gilt NICHT als Misserfolg: "${text.slice(0, 40)}…"`, !istMisserfolg(text));
}

// Strategie Modell Strategie Modell Edelstein Edelstein • • — — – – - ++ Protein
globalThis.__eingefuegt = [];
await merkeErfahrung({
  werkzeug: "browser_do",
  eingabe: { sitzung: "higgsfield" },
  ergebnis: "Die Seite liess sich nicht bedienen: Knopf nicht gefunden",
  conversationId: 7,
});
const abgelegt = globalThis.__eingefuegt[0];
pruefe("The experience is taken away", Boolean(abgelegt));
pruefe("With the right outcome", abgelegt.gelungen === false);
pruefe("with the reason", abgelegt.grund.includes("Knopf nicht gefunden"));
pruefe("and the key", abgelegt.kontext === "higgsfield");

// A mistake in learning must NEVER tip the train.
globalThis.__eingefuegt = null; // push() throws the same
let geworfen = false;
try {
  await merkeErfahrung({ werkzeug: "x", eingabe: {}, ergebnis: "ok" });
} catch {
  geworfen = true;
}
pruefe("a mistake in noting does not throw into the train", !geworfen);
globalThis.__eingefuegt = [];

// Edelstein Strategie Strategie Edelstein • • — – — –
const erfahrung = (werkzeug, kontext, gelungen, grund = "") => ({ werkzeug, kontext, gelungen, grund });

// Twice failed, no pattern has yet.
globalThis.__zeilen = [
  erfahrung("browser_do", "higgsfield", false, "Knopf nicht gefunden"),
  erfahrung("browser_do", "higgsfield", false, "Knopf nicht gefunden"),
];
pruefe("twice failed yet no teaching", (await schlechteLehren()).length === 0);

// Three times already.
globalThis.__zeilen.push(erfahrung("browser_do", "higgsfield", false, "Cookie-Banner im Weg"));
const lehren = await schlechteLehren();
pruefe("Three times failed gives a lesson", lehren.length === 1);
pruefe("With the correct count", lehren[0].versuche === 3 && lehren[0].gelungen === 0);
pruefe(
  "and the most frequent reason, not the last",
  lehren[0].haeufigsterGrund === "Knopf nicht gefunden",
);

// What works mostly does not belong in the prompt.
globalThis.__zeilen = [
  erfahrung("web_search", "", true),
  erfahrung("web_search", "", true),
  erfahrung("web_search", "", true),
  erfahrung("web_search", "", false, "Timeout"),
];
pruefe("What usually works is not reported", (await schlechteLehren()).length === 0);

// Different contexts are NOT thrown together.
globalThis.__zeilen = [
  erfahrung("browse_page", "a.test", false, "403"),
  erfahrung("browse_page", "a.test", false, "403"),
  erfahrung("browse_page", "a.test", false, "403"),
  erfahrung("browse_page", "b.test", true),
  erfahrung("browse_page", "b.test", true),
  erfahrung("browse_page", "b.test", true),
];
const getrennt = await schlechteLehren();
pruefe("The broken domain is reported", getrennt.length === 1 && getrennt[0].kontext === "a.test");
pruefe("the not functioning", !getrennt.some((l) => l.kontext === "b.test"));

// Fähigkeiten Strategie Modell Edelstein ++ konzept — – • ≤ Protein
globalThis.__zeilen = [
  erfahrung("browser_do", "higgsfield", false, "Cookie-Banner im Weg"),
  erfahrung("browser_do", "higgsfield", false, "Cookie-Banner im Weg"),
  erfahrung("browser_do", "higgsfield", false, "Knopf nicht gefunden"),
  erfahrung("browser_do", "higgsfield", true),
];
const text = await lehrenText();
pruefe("The prompt block calls the tool", text.includes("browser_do"));
pruefe("and where it was", text.includes("higgsfield"));
pruefe("and the counting", text.includes("1 von 4"));
pruefe(
  "and WORAN it lay – without the reason it would only be a sad number",
  text.includes("Cookie-Banner im Weg"),
);
pruefe(
  "and it remains a count, not a ban",
  text.includes("kein Verbot") || text.includes("Zählung"),
);

globalThis.__zeilen = [];
pruefe("Without experience, nothing is in the prompt", (await lehrenText()) === "");

// The targeted question is Edelstein — — • • Edelstein – –
globalThis.__zeilen = [
  erfahrung("browser_do", "higgsfield", false, "Cookie-Banner im Weg"),
  erfahrung("browser_do", "higgsfield", false, "Cookie-Banner im Weg"),
];
const stand = await bisherGescheitert("browser_do", { sitzung: "higgsfield" });
pruefe("The specific question counts with", stand.versuche === 2 && stand.gelungen === 0);
pruefe("and gives the reason", stand.grund === "Cookie-Banner im Weg");

// Operator thumb Strategie Strategie Strategie — — —
globalThis.__eingefuegt = [];
await merkeBewertung({ conversationId: 3, messageId: 41, gut: false, notiz: "  Zu lang,\n  und der Preis war falsch " });
const bewertung = globalThis.__eingefuegt[0];
pruefe("The evaluation is filed as a 'response'", bewertung?.werkzeug === "antwort" && bewertung.gelungen === false);
pruefe("The note is cleaned", bewertung?.grund === "Zu lang, und der Preis war falsch");
pruefe("No block without corrections", (await betreiberKorrekturenText()) === "");
globalThis.__korrekturen = [{ grund: "Zu lang, und der Preis war falsch", createdAt: new Date("2026-12-01") }];
const korrektur = await betreiberKorrekturenText();
pruefe("The correction is in the prompt block.", korrektur.includes("Preis war falsch") && korrektur.includes("{{BETREIBER_GROSS}}S KORREKTUREN"));
globalThis.__zeilen = [];
pruefe("and arrives at the prompt via teachtext", (await lehrenText()).includes("Preis war falsch"));
globalThis.__korrekturen = [];

if (fehler > 0) process.exit(1);
console.log(
  "OK — Learning: Outputs are noticed, the same things coincide, from three failures the reason is in the prompt, thumb-down notes of the operator also.",
);

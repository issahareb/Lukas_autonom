// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Betriebseinstellungen: Herzschlag/Ruhetakt-Grenzen (lib/betrieb.ts) und die
 * optionale Premium-Eskalation (lib/lukas-core/src/modell/eskalation.ts).
 *
 * Worauf es ankommt:
 *  - Ohne Freigabe eskaliert NIE etwas, egal wie schwer die Aufgabe wirkt.
 *  - Mit Freigabe nur bei echten Schwierigkeitszeichen, und nie "nach unten".
 *  - Der Ruhetakt ist nie kuerzer als der Herzschlag (sonst wirkungslos).
 */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const dir = mkdtempSync(join(process.cwd(), ".eskalation-check-"));
const eintrag = join(dir, "eintrag.ts");
writeFileSync(eintrag, `
export * from "${process.cwd()}/../../lib/lukas-core/src/modell/eskalation";
export { bereinigeBetrieb, HERZSCHLAG_STANDARD } from "${process.cwd()}/src/lib/betrieb";
`);
await build({
  entryPoints: [eintrag], outfile: join(dir, "b.mjs"), bundle: true, format: "esm", platform: "node", logLevel: "silent",
  // Die Datenbank wird hier nicht gebraucht; bereinigeBetrieb ist rein.
  plugins: [{ name: "ohne-db", setup(b) {
    b.onResolve({ filter: /^@workspace\/db$/ }, () => ({ path: "db", namespace: "attrappe" }));
    b.onLoad({ filter: /.*/, namespace: "attrappe" }, () => ({ contents: "export const db = {}; export const profilTable = {};" }));
  } }],
});
const m = await import(pathToFileURL(join(dir, "b.mjs")));
rmSync(dir, { recursive: true, force: true });

let n = 0;
const ok = (bed, text) => { assert.ok(bed, text); n++; console.log("  OK", text); };

// --- Kandidaten aus dem Katalog ---
const katalog = [
  { id: "openai", verbunden: true, modelle: [{ id: "gpt-6.3-luna" }, { id: "gpt-6.3-terra" }, { id: "gpt-6.3-sol" }, { id: "gpt-6.3-astra" }, { id: "gpt-6.2-astra" }, { id: "gpt-6.4-astra-preview" }] },
  { id: "anthropic", verbunden: true, modelle: [{ id: "claude-haiku-5-5" }, { id: "claude-sonnet-5-5" }, { id: "claude-opus-5-5" }] },
  { id: "google", verbunden: false, modelle: [{ id: "gemini-ultra-9" }] },
];
const k = m.premiumKandidaten(katalog);
ok(k.openai === "openai:gpt-6.3-astra", "OpenAI: neuestes stabiles Premium-Modell (Astra, keine Preview)");
ok(k.anthropic === "anthropic:claude-opus-5-5", "Anthropic ohne Premium-Stufe: neuestes grosses Modell");
ok(!("google" in k), "Nicht verbundene Anbieter liefern keinen Kandidaten");
m.setzePremiumKandidaten(k);

const route = { provider: "openai", model: "gpt-6.3-terra", profile: "general", reason: "test" };
const schwer = { fehlrunden: 2 };

// --- Ohne Freigabe nie ---
m.setzeEskalationErlaubt(false);
ok(m.eskalierteRoute(route, schwer) === null, "Ohne Freigabe: keine Eskalation trotz zwei gescheiterter Runden");
ok(m.eskalierteRoute(route, { weiterHinweise: 2, runde: 60 }) === null, "Ohne Freigabe: auch nicht bei unfertig und langer Arbeit");
m.setzeEskalationErlaubt("true");
ok(m.eskalationErlaubt() === false, "Nur echtes true schaltet frei (kein String)");

// --- Mit Freigabe ---
m.setzeEskalationErlaubt(true);
ok(m.eskalierteRoute(route, { fehlrunden: 1, runde: 3 }) === null, "Mit Freigabe, aber leichte Aufgabe: bleibt beim normalen Modell");
const e = m.eskalierteRoute(route, schwer);
ok(e?.provider === "openai" && e?.model === "gpt-6.3-astra", "Zwei gescheiterte Runden: Wechsel auf Premium desselben Anbieters");
ok(/Eskalation/.test(e?.reason ?? "") && e?.profile === "general", "Grund ist benannt, Profil bleibt");
ok(m.eskalierteRoute(route, { weiterHinweise: 1 })?.model === "gpt-6.3-astra", "Unfertige Antwort: Wechsel");
ok(m.eskalierteRoute(route, { runde: 25 })?.model === "gpt-6.3-astra", "Lange Arbeit (25 Runden): Wechsel");
ok(m.eskalierteRoute({ ...route, model: "gpt-6.3-astra" }, schwer) === null, "Schon Premium: kein Wechsel");
const fremd = m.eskalierteRoute({ provider: "local", model: "llama-4", profile: "code", reason: "t" }, schwer);
ok(fremd?.provider === "openai", "Anbieter ohne Kandidat: weicht auf einen verbundenen aus");
m.setzePremiumKandidaten({});
ok(m.eskalierteRoute(route, schwer) === null, "Kein Kandidat bekannt: kein Wechsel");
m.setzeEskalationErlaubt(false);

// --- Betrieb bereinigen ---
const b = m.bereinigeBetrieb({});
ok(b.herzschlagMin === m.HERZSCHLAG_STANDARD && b.premiumErlaubt === false, "Leer: Standard-Herzschlag, Premium aus");
ok(m.bereinigeBetrieb({ herzschlagMin: 1 }).herzschlagMin === 10, "Herzschlag unter 10 min wird auf 10 angehoben");
ok(m.bereinigeBetrieb({ herzschlagMin: 99999 }).herzschlagMin === 1440, "Herzschlag hoechstens 24 h");
ok(m.bereinigeBetrieb({ herzschlagMin: 0 }).herzschlagMin === 0, "Herzschlag 0 = aus bleibt erhalten");
ok(m.bereinigeBetrieb({ herzschlagMin: 120, ruhetaktMin: 30 }).ruhetaktMin === 120, "Ruhetakt nie kuerzer als der Herzschlag");
ok(m.bereinigeBetrieb({ herzschlagMin: 120, ruhetaktMin: 0 }).ruhetaktMin === 0, "Ruhetakt 0 = nur bei Anlass");
ok(m.bereinigeBetrieb({ premiumErlaubt: "ja" }).premiumErlaubt === false, "premiumErlaubt nur als echtes boolean");
ok(m.bereinigeBetrieb({ herzschlagMin: 60 }, { herzschlagMin: 30, ruhetaktMin: 300, premiumErlaubt: true }).premiumErlaubt === true, "Teilaenderung behaelt die uebrigen Werte");
ok(!("fremd" in m.bereinigeBetrieb({ fremd: 1 })), "Unbekannte Felder fallen weg");

console.log(`OK — Betrieb & Premium-Eskalation: ${n} Prüfungen`);

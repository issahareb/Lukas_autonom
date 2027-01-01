// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Operational settings: heartbeat/rest limits (lib/operation.ts) and the escalation to the strongest model
 * (lib/lukas-core/src/model/escalation.ts). What matters: - Without a setting Lukas never switches on his own, he
 * asks (check-frontier.mjs). "automatisch" switches, but only for real difficulty signs, and never "down". - A provider the privacy rules refuse is never chosen. - The resting beat is never more quiver than the heartbeat (otherwise ineffective).
 */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const dir = mkdtempSync(join(process.cwd(), ".eskalation-check-"));
const entry = join(dir, "eintrag.ts");
writeFileSync(entry, `
export * from "${process.cwd()}/../../lib/lukas-core/src/model/escalation";
export { bereinigeBetrieb, setzeBetrieb, HERZSCHLAG_STANDARD } from "${process.cwd()}/src/lib/runtime-settings";
`);
await build({
  entryPoints: [entry], outfile: join(dir, "b.mjs"), bundle: true, format: "esm", platform: "node", logLevel: "silent",
  // The database is not needed here; cleanup is pure.
  plugins: [{ name: "ohne-db", setup(b) {
    b.onResolve({ filter: /^@workspace\/db$/ }, () => ({ path: "db", namespace: "attrappe" }));
    b.onResolve({ filter: /(^|\/)logger(\.ts)?$/ }, () => ({ path: "logger", namespace: "attrappe" }));
    b.onLoad({ filter: /.*/, namespace: "attrappe" }, () => ({ contents: "export const db = {}; export const profileTable = {}; export const logger = { info() {}, warn() {}, error() {} };" }));
  } }],
});
const m = await import(pathToFileURL(join(dir, "b.mjs")));
rmSync(dir, { recursive: true, force: true });

let n = 0;
const ok = (bed, text) => { assert.ok(bed, text); n++; console.log("  OK", text); };

// --- Candidates from the catalogue ---
const catalog = [
  { id: "openai", verbunden: true, modelle: [{ id: "gpt-6.3-luna" }, { id: "gpt-6.3-terra" }, { id: "gpt-6.3-sol" }, { id: "gpt-6.3-astra" }, { id: "gpt-6.2-astra" }, { id: "gpt-6.4-astra-preview" }] },
  { id: "anthropic", verbunden: true, modelle: [{ id: "claude-haiku-5-5" }, { id: "claude-sonnet-5-5" }, { id: "claude-opus-5-5" }] },
  { id: "google", verbunden: false, modelle: [{ id: "gemini-ultra-9" }] },
];
const k = m.premiumKandidaten(catalog);
ok(k.openai === "openai:gpt-6.3-astra", "OpenAI: neuestes stabiles Premium-Modell (Astra, keine Preview)");
ok(k.anthropic === "anthropic:claude-opus-5-5", "Anthropic ohne Fable: neuestes Opus");
ok(!("google" in k), "Nicht verbundene Anbieter liefern keinen Kandidaten");
m.setzePremiumKandidaten(k);

const route = { provider: "openai", model: "gpt-6.3-terra", profile: "general", reason: "test" };
const severe = { fehlrunden: 2 };

// --- Without any setting Lukas asks, so nothing switches by itself ---
ok(m.eskalierteRoute(route, severe) === null, "Ohne Einstellung: kein Wechsel ohne Freigabe");
m.setzeBetrieb({ premium: "automatisch" });
ok(m.eskalierteRoute(route, { fehlrunden: 1, runde: 3 }) === null, "Leichte Aufgabe: bleibt beim normalen Modell");
const e = m.eskalierteRoute(route, severe);
ok(e?.provider === "openai" && e?.model === "gpt-6.3-astra", "Zwei gescheiterte Runden: Wechsel auf Premium desselben Anbieters");
ok(/Eskalation/.test(e?.reason ?? "") && e?.profile === "general", "Grund ist benannt, Profil bleibt");
ok(m.eskalierteRoute(route, { weiterHinweise: 1 })?.model === "gpt-6.3-astra", "Unfertige Antwort: Wechsel");
ok(m.eskalierteRoute(route, { runde: 25 })?.model === "gpt-6.3-astra", "Lange Arbeit (25 Runden): Wechsel");
ok(m.eskalierteRoute({ ...route, model: "gpt-6.3-astra" }, severe) === null, "Schon Premium: kein Wechsel");
const local = { provider: "local", model: "llama-4", profile: "code", reason: "t" };
process.env.ANTHROPIC_API_KEY = "test-not-a-key";
process.env.LUKAS_LOCAL_BASE_URL = "http://127.0.0.1:11434/v1";
ok(m.eskalierteRoute(local, severe)?.model === "gpt-6.3-astra", "Anbieter ohne staerkeres Modell: naechster verbundener uebernimmt");
ok(m.eskalierteRoute({ ...route, provider: "anthropic", model: "claude-sonnet-5-5" }, severe)?.model === "claude-opus-5-5", "Eigener Anbieter hat ein staerkeres Modell: bleibt dort");
ok(m.eskalierteRoute({ ...route, provider: "anthropic", model: "claude-opus-5-5" }, severe) === null, "Opus ist schon ein Spitzenmodell: kein Wechsel zu einem anderen");
m.setzePremiumKandidaten({ anthropic: k.anthropic });
ok(m.eskalierteRoute({ ...route, model: "gpt-6.2-sol" }, severe)?.model === "claude-opus-5-5", "Opus ist ein Spitzenmodell: Wechsel vom grossen Modell eines anderen Anbieters");
m.setzePremiumKandidaten({ google: "google:gemini-3.1-pro" });
process.env.GEMINI_API_KEY = "test-not-a-key";
ok(m.eskalierteRoute({ ...route, model: "gpt-6.2-sol" }, severe) === null, "Kein seitlicher Wechsel zwischen grossen Modellen verschiedener Anbieter");
delete process.env.GEMINI_API_KEY;
delete process.env.ANTHROPIC_API_KEY;
m.setzePremiumKandidaten({ anthropic: k.anthropic });
ok(m.eskalierteRoute(route, severe) === null, "Nicht verbundener Anbieter wird nicht gewaehlt");
m.setzePremiumKandidaten(k);
process.env.LUKAS_MODEL_PRIVACY = "local";
ok(m.eskalierteRoute(local, severe) === null, "Nur lokale Modelle erlaubt: kein Wechsel in die Cloud");
delete process.env.LUKAS_MODEL_PRIVACY;
process.env.LUKAS_ROUTE_POLICY = JSON.stringify({ chat: ["openai:gpt-6.3-astra"], privat: [["local:llama-4", "http://127.0.0.1:11434/v1"]] });
ok(m.eskalierteRoute(local, severe, "privat") === null, "Datenregel verbietet das Premium-Modell: kein Wechsel");
ok(m.eskalierteRoute(local, severe, "chat")?.model === "gpt-6.3-astra", "Datenregel erlaubt es: Wechsel");
delete process.env.LUKAS_ROUTE_POLICY;
m.leereModellWechselProtokoll();
m.eskalierteRoute(local, severe); m.eskalierteRoute(route, severe);

// --- Turned off in the dashboard ---
m.setzeBetrieb({ premiumErlaubt: false });
ok(m.eskalierteRoute(route, severe) === null, "Schalter aus: kein Wechsel, auch nicht bei schweren Aufgaben");
m.setzeBetrieb({ premiumErlaubt: true });
ok(m.eskalierteRoute(route, severe) === null, "Frueher gespeichertes An fragt jetzt zuerst");
m.setzeBetrieb({ premium: "automatisch" });
m.leereModellWechselProtokoll();
m.eskalierteRoute(local, severe); m.eskalierteRoute(route, severe);

// --- Protokoll ---
const prot = m.modellWechselProtokoll();
ok(prot.length >= 2, "Jeder Wechsel steht im Protokoll");
ok(prot[0].von === "openai:gpt-6.3-terra" && prot[1].von === "local:llama-4", "Neuester zuerst");
ok(prot[1].nach === "openai:gpt-6.3-astra" && prot[1].anbieterGewechselt === true, "Anbieterwechsel markiert");
ok(prot.some((w) => w.von === "openai:gpt-6.3-terra" && w.anbieterGewechselt === false), "Wechsel beim selben Anbieter ohne Markierung");
m.leereModellWechselProtokoll();
let reported = 0;
m.beiModellWechsel(() => { reported++; });
m.eskalierteRoute(route, severe); m.eskalierteRoute(route, { fehlrunden: 3 }); m.eskalierteRoute(route, { runde: 30 });
ok(m.modellWechselProtokoll().length === 1 && reported === 1, "Dieselbe Eskalation in Folgerunden zaehlt einmal");
m.beiModellWechsel(() => { throw new Error("kaputt"); });
m.leereModellWechselProtokoll();
ok(m.eskalierteRoute(route, severe)?.model === "gpt-6.3-astra", "Fehler beim Melden haelt den Wechsel nicht auf");
m.beiModellWechsel(null);
m.setzePremiumKandidaten({});
ok(m.eskalierteRoute(route, severe) === null, "Kein Kandidat bekannt: kein Wechsel");

// - Clean up the operation ---
const b = m.bereinigeBetrieb({});
ok(b.herzschlagMin === m.HERZSCHLAG_STANDARD && b.premium === "fragen", "Leer: Standard-Herzschlag, Lukas fragt");
const old = m.bereinigeBetrieb({ herzschlagMin: 60, premiumErlaubt: false, anbieterWechselErlaubt: false });
ok(old.premium === "aus" && !("anbieterWechselErlaubt" in old) && !("premiumErlaubt" in old), "Gespeichertes Aus bleibt aus, die frueheren Schalter fallen weg");
ok(m.bereinigeBetrieb({ premium: "immer" }).premium === "fragen", "Unbekannter Wert: Lukas fragt");
ok(m.bereinigeBetrieb({ herzschlagMin: 1 }).herzschlagMin === 10, "Herzschlag unter 10 min wird auf 10 angehoben");
ok(m.bereinigeBetrieb({ herzschlagMin: 99999 }).herzschlagMin === 1440, "Herzschlag hoechstens 24 h");
ok(m.bereinigeBetrieb({ herzschlagMin: 0 }).herzschlagMin === 0, "Herzschlag 0 = aus bleibt erhalten");
ok(m.bereinigeBetrieb({ herzschlagMin: 120, ruhetaktMin: 30 }).ruhetaktMin === 120, "Ruhetakt nie kuerzer als der Herzschlag");
ok(m.bereinigeBetrieb({ herzschlagMin: 120, ruhetaktMin: 0 }).ruhetaktMin === 0, "Ruhetakt 0 = nur bei Anlass");
ok(m.bereinigeBetrieb({ herzschlagMin: 60 }, { herzschlagMin: 30, ruhetaktMin: 300, premium: "aus" }).premium === "aus", "Teilaenderung behaelt die uebrigen Werte");
ok(m.bereinigeBetrieb({}).farbe === "#c8f04a", "Ohne Wahl trägt Lukas Limette");
ok(m.bereinigeBetrieb({ farbe: "#a9c4ff" }).farbe === "#a9c4ff", "Gewähltes Eisblau bleibt erhalten");
ok(m.bereinigeBetrieb({ farbe: "#FF9E8A" }).farbe === "#ff9e8a", "Gewaehlte Farbe bleibt, klein geschrieben");
ok(["rot", "#fff", "#a9c4ff80", "url(x)", 7, null].every((farbe) => m.bereinigeBetrieb({ farbe }, { ...m.bereinigeBetrieb({}), farbe: "#a8e6c3" }).farbe === "#a8e6c3"), "Keine Farbe: die bisherige bleibt");
ok(!("fremd" in m.bereinigeBetrieb({ fremd: 1 })), "Unbekannte Felder fallen weg");

console.log(`OK — Betrieb & Premium-Eskalation: ${n} Prüfungen`);

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Modellwahl aus dem Dashboard: Vorrang, Ersatz, Katalog.
 *
 * Teuer wird es, wenn das Dashboard ein Modell anzeigt, Lukas aber auf einem
 * anderen laeuft; wenn ein Betreiber ohne OpenAI beim Ausfall doch auf OpenAI
 * landet; oder wenn ein API-Schluessel im Katalog an die Oberflaeche geraet.
 */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const dir = mkdtempSync(join(process.cwd(), ".modellwahl-check-"));
const stub = join(dir, "stub.mjs"), entry = join(dir, "entry.mjs");
writeFileSync(stub, "export const logger = { info(){}, warn(){}, error(){}, debug(){} };");
writeFileSync(entry, [
  'export * from "../src/lib/ai/model-router.ts";',
  'export * from "../../../lib/lukas-core/src/modell/modellwahl.ts";',
  'export * from "../src/lib/modell-katalog.ts";',
  'export * from "../../../lib/lukas-core/src/modell/auto-wahl.ts";',
  'export * from "../src/lib/selbstbild.ts";',
].join("\n"));
await build({
  entryPoints: [entry], outfile: join(dir, "test.mjs"), bundle: true, format: "esm", platform: "node",
  plugins: [{ name: "logger", setup(b) { b.onResolve({ filter: /(^|\/)logger$/ }, () => ({ path: stub })); } }],
  logLevel: "silent",
});
const m = await import(pathToFileURL(join(dir, "test.mjs")));
const savedEnv = { ...process.env };
let checks = 0;
const equal = (name, actual, expected) => { assert.deepEqual(actual, expected, name); checks++; };
const ok = (name, value) => { assert.ok(value, name); checks++; };
const SCHLUESSEL = ["AI_INTEGRATIONS_OPENAI_API_KEY", "AI_INTEGRATIONS_OPENAI_BASE_URL", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "GOOGLE_API_KEY", "OPENROUTER_API_KEY"];
function reset() {
  for (const k of Object.keys(process.env)) if (/^LUKAS_(MODEL|CORE_MODEL|FAST_MODEL|LOCAL)/.test(k) || SCHLUESSEL.includes(k)) delete process.env[k];
  process.env.AI_INTEGRATIONS_OPENAI_API_KEY = "sk-openai-GEHEIM";
  m.setzeModellWahl({});
  m.setzeAutoWahl({});
}
const spec = (r) => r.provider + ":" + r.model;

try {
  reset();
  equal("Ohne Wahl: Standard im Code", spec(m.directRoute("general")), m.MODEL_DEFAULTS.general);
  equal("Quelle Standard", m.profilAngabe("general").quelle, "standard");

  process.env.ANTHROPIC_API_KEY = "sk-ant-GEHEIM";
  m.setzeModellWahl({ haupt: "anthropic:claude-opus-5" });
  equal("Hauptmodell gilt fuer Allgemein", spec(m.directRoute("general")), "anthropic:claude-opus-5");
  equal("Hauptmodell gilt auch fuer Schnell", spec(m.directRoute("fast")), "anthropic:claude-opus-5");
  equal("Quelle Hauptmodell", m.profilAngabe("code").quelle, "dashboard_haupt");
  equal("Routing folgt der Wahl", spec(m.routeLukasModel({ userText: "Analysiere unsere Strategie" })), "anthropic:claude-opus-5");

  m.setzeModellWahl({ haupt: "anthropic:claude-opus-5", fast: "openai:gpt-6.3-luna", reasoning: "openai:gpt-6.3-astra" });
  equal("Aufgabe schlaegt Hauptmodell", spec(m.directRoute("fast")), "openai:gpt-6.3-luna");
  equal("Denken eigene Wahl", spec(m.directRoute("reasoning")), "openai:gpt-6.3-astra");
  equal("Andere Aufgaben bleiben beim Hauptmodell", spec(m.directRoute("code")), "anthropic:claude-opus-5");
  equal("Stimme erbt Schnell", spec(m.routeLukasVoiceModel()), "openai:gpt-6.3-luna");

  process.env.LUKAS_MODEL_FAST = "openai:gpt-6-luna";
  equal("Variable des Profils schlaegt Dashboard", spec(m.directRoute("fast")), "openai:gpt-6-luna");
  equal("Quelle Variable", m.profilAngabe("fast").quelle, "variable");
  delete process.env.LUKAS_MODEL_FAST;

  process.env.LUKAS_CORE_MODEL = "openai:gpt-6-sol";
  equal("Dashboard schlaegt alten LUKAS_CORE_MODEL", spec(m.directRoute("code")), "anthropic:claude-opus-5");
  delete process.env.LUKAS_CORE_MODEL;

  delete process.env.LUKAS_CROSS_PROVIDER;
  ok("Standard bleibt beim Anbieter trotz abweichendem Hauptmodell", m.fallbackRoutes({
    provider:"openai", model:"gpt-6.3-astra", profile:"reasoning", reason:"t"
  }).every(route=>route.provider==="openai"));
  process.env.LUKAS_CROSS_PROVIDER="true";
  const ersatz = m.fallbackRoutes({ provider: "openai", model: "gpt-6.3-astra", profile: "reasoning", reason: "t" }).map(spec);
  equal("Erster Ersatz ist das gewaehlte Hauptmodell", ersatz[0], "anthropic:claude-opus-5");

  delete process.env.ANTHROPIC_API_KEY;
  ok("Nicht verbundener Anbieter wird ersetzt statt stumm zu scheitern", m.directRoute("code").provider === "openai");
  delete process.env.LUKAS_CROSS_PROVIDER;
  ok("anbieterVerbunden erkennt fehlenden Schluessel", !m.anbieterVerbunden("anthropic:claude-opus-5"));
  ok("anbieterVerbunden erkennt OpenAI", m.anbieterVerbunden("openai:gpt-6.3-luna"));

  equal("Bereinigung: unbekannte Plaetze und Unsinn fallen weg",
    m.bereinigeModellWahl({ haupt: "claude ohne anbieter", fast: "google:gemini-3-pro", hack: "openai:x", code: 5 }),
    { fast: "google:gemini-3-pro" });
  ok("Angabe ohne Anbieter ungueltig", !m.istModellSpec("gpt-6.3-luna"));
  ok("Angabe mit Leerzeichen ungueltig", !m.istModellSpec("openai:gpt 6"));
  ok("OpenRouter-ID mit Schraegstrich gueltig", m.istModellSpec("local:anthropic/claude-opus-5"));

  reset();
  process.env.OPENROUTER_API_KEY = "sk-or-GEHEIM";
  equal("OpenRouter-Schluessel ergibt OpenRouter-Endpunkt", m.localBaseUrl(), m.OPENROUTER_BASE_URL);
  equal("OpenRouter-Schluessel wird fuer local genutzt", m.localApiKey(), "sk-or-GEHEIM");
  ok("local verbunden", m.anbieterVerbunden("local:moonshotai/kimi-k3"));
  process.env.LUKAS_LOCAL_BASE_URL = "http://127.0.0.1:11434/v1";
  equal("Eigener Endpunkt schlaegt OpenRouter", m.localBaseUrl(), "http://127.0.0.1:11434/v1");
  equal("OpenRouter-Schluessel nicht an fremden Endpunkt", m.localApiKey(), undefined);
  delete process.env.LUKAS_LOCAL_BASE_URL;

  // Katalog: live abgefragt, gefiltert, ohne Schluessel in der Antwort.
  process.env.ANTHROPIC_API_KEY = "sk-ant-GEHEIM";
  const urls = [];
  globalThis.fetch = async (url, init) => {
    urls.push({ url: String(url), headers: init?.headers ?? {} });
    const u = String(url);
    const body = u.includes("api.openai.com") ? { data: [{ id: "gpt-6.3-luna" }, { id: "gpt-6.3-astra" }, { id: "text-embedding-3-large" }, { id: "gpt-live-1" }, { id: "dall-e-3" }] }
      : u.includes("anthropic.com") ? { data: [{ id: "claude-opus-5", display_name: "Claude Opus 5" }] }
      : u.includes("openrouter.ai") ? { data: [{ id: "moonshotai/kimi-k3", name: "Kimi K3" }] }
      : {};
    return new Response(JSON.stringify(body), { status: 200 });
  };
  const katalog = await m.modellKatalog(true);
  const nach = Object.fromEntries(katalog.map((a) => [a.id, a]));
  equal("OpenAI nur Chatmodelle", nach.openai.modelle.map((x) => x.id).sort(), ["gpt-6.3-astra", "gpt-6.3-luna"]);
  equal("Anthropic mit Anzeigenamen", nach.anthropic.modelle, [{ id: "claude-opus-5", name: "Claude Opus 5" }]);
  equal("OpenRouter als local", nach.local.name, "OpenRouter");
  ok("Google ohne Schluessel nicht verbunden und nicht abgefragt", !nach.google.verbunden && !urls.some((x) => x.url.includes("googleapis")));
  equal("Schluessel-Variable genannt", nach.google.schluessel, "GEMINI_API_KEY");
  ok("Kein Schluesselwert im Katalog", !/GEHEIM/.test(JSON.stringify(katalog)));
  ok("Anthropic-Schluessel nur im Header", urls.find((x) => x.url.includes("anthropic.com")).headers["x-api-key"] === "sk-ant-GEHEIM");

  const vorher = urls.length;
  await m.modellKatalog();
  equal("Zwischenspeicher: keine neue Abfrage", urls.length, vorher);

  globalThis.fetch = async () => new Response("nein", { status: 401 });
  const kaputt = await m.modellKatalog(true);
  ok("Fehler je Anbieter statt Absturz", kaputt.find((a) => a.id === "openai").fehler && kaputt.find((a) => a.id === "openai").modelle.length === 2);

  m.setzeModellWahl({ haupt: "anthropic:claude-opus-5" });
  const plaetze = m.modellPlaetze();
  equal("Plaetze: Haupt, sechs Profile, Stimme", plaetze.map((p) => p.platz), ["haupt", "fast", "general", "reasoning", "code", "vision", "long_context", "voice"]);
  equal("Platz zeigt aktive Route", plaetze.find((p) => p.platz === "general").aktiv, "anthropic:claude-opus-5");

  // --- Automatische Wahl aus dem Live-Katalog ---
  reset();
  const kat = (id, ids) => [{ id, verbunden: true, modelle: ids.map((x) => ({ id: x })) }];
  const oa = m.automatischeWahl(kat("openai", [
    "gpt-6.3-luna", "gpt-6.3-terra", "gpt-6.3-sol", "gpt-6.3-astra", "gpt-6-luna", "gpt-6.1-sol",
    "gpt-6.3-sol-2026-11-01", "gpt-6.4-sol-preview", "text-embedding-3-large", "gpt-realtime", "o3",
  ]));
  equal("Auto OpenAI fast: neuestes kleines", oa.fast, "openai:gpt-6.3-luna");
  equal("Auto OpenAI general: neuestes mittleres", oa.general, "openai:gpt-6.3-terra");
  equal("Auto OpenAI reasoning: neuestes stabiles grosses, keine Vorschau", oa.reasoning, "openai:gpt-6.3-sol");
  ok("Auto nie Premium (Astra)", !Object.values(oa).some((v) => /astra/.test(v)));
  ok("Auto nie Embedding/Realtime", !Object.values(oa).some((v) => /embedding|realtime/.test(v)));
  const oa2 = m.automatischeWahl(kat("openai", ["gpt-6.3-sol", "gpt-6.3-sol-2026-11-01"]));
  equal("Stabiler Alias schlaegt datierten Schnappschuss", oa2.code, "openai:gpt-6.3-sol");
  const an = m.automatischeWahl([{ id: "openai", verbunden: false, modelle: [] }, ...kat("anthropic", [
    "claude-fable-5-2", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-opus-4-6", "claude-3-5-sonnet-20241022",
  ])]);
  equal("Auto Claude", [an.fast, an.general, an.reasoning], ["anthropic:claude-haiku-5-5", "anthropic:claude-sonnet-5-5", "anthropic:claude-opus-5-5"]);
  const go = m.automatischeWahl(kat("google", ["gemini-3.1-pro", "gemini-3.1-flash", "gemini-3.1-flash-lite", "gemini-2.5-pro", "gemini-3.2-pro-preview"]));
  equal("Auto Gemini fast", go.fast, "google:gemini-3.1-flash");
  equal("Auto Gemini reasoning: stabil vor Vorschau", go.reasoning, "google:gemini-3.1-pro");
  ok("Gemini nicht als mini erkannt", m.stufe("gemini-3.1-pro") === "gross");
  equal("Ohne verbundenen Anbieter: nichts", m.automatischeWahl([{ id: "openai", verbunden: false, modelle: [] }]), {});

  m.setzeAutoWahl(oa);
  equal("Router nutzt Automatik vor Standard", m.profilAngabe("general"), { spec: "openai:gpt-6.3-terra", quelle: "automatisch" });
  m.setzeModellWahl({ haupt: "anthropic:claude-opus-5" });
  equal("Dashboard schlaegt Automatik", m.profilAngabe("general").quelle, "dashboard_haupt");
  m.setzeModellWahl({});
  process.env.LUKAS_MODEL_GENERAL = "openai:gpt-x";
  equal("Variable schlaegt Automatik", m.profilAngabe("general").quelle, "variable");
  reset();
  equal("Ohne Katalog: Standard im Code", m.profilAngabe("general").quelle, "standard");

  globalThis.fetch = async (url) => new Response(JSON.stringify({ data: [{ id: "gpt-7-luna" }, { id: "gpt-7-terra" }, { id: "gpt-7-sol" }] }), { status: 200 });
  await m.modellKatalog(true);
  equal("Katalogabruf setzt Automatik", m.profilAngabe("fast"), { spec: "openai:gpt-7-luna", quelle: "automatisch" });
  globalThis.fetch = async () => new Response("nein", { status: 500 });
  reset(); m.setzeAutoWahl({ fast: "openai:gpt-7-luna" });
  await m.modellKatalog(true);
  equal("Ausfall laesst letzte Automatik stehen", m.profilAngabe("fast").spec, "openai:gpt-7-luna");

  // --- Selbstbild: Lukas sieht, worauf er laeuft ---
  reset();
  m.setzeAutoWahl({ general: "openai:gpt-7-terra" });
  process.env.ANTHROPIC_API_KEY = "sk-ant-GEHEIM";
  const bild = m.selbstbild({ provider: "openai", model: "gpt-7-terra", profile: "general" });
  ok("Selbstbild nennt aktuelles Modell", bild.includes("Diese Antwort schreibst du mit openai:gpt-7-terra (Aufgabe: Allgemein)"));
  ok("Selbstbild nennt Quelle der Wahl", /Allgemein: openai:gpt-7-terra \(automatisch/.test(bild));
  ok("Selbstbild nennt verbundene Anbieter", bild.includes("OpenAI, Anthropic (Claude)"));
  ok("Selbstbild ohne Schluessel", !/GEHEIM/.test(bild));
  m.setzeModellWahl({ haupt: "anthropic:claude-opus-5" });
  ok("Selbstbild folgt Dashboard", m.selbstbild().includes("Allgemein: anthropic:claude-opus-5 (Hauptmodell aus dem Dashboard)"));

  console.log("OK — " + checks + " Modellwahl-Pruefungen: Vorrang Variable > Dashboard > Standard, Ersatz ohne OpenAI-Zwang, OpenRouter, Katalog ohne Schluessel.");
} finally {
  for (const k of Object.keys(process.env)) if (!(k in savedEnv)) delete process.env[k];
  Object.assign(process.env, savedEnv);
  rmSync(dir, { recursive: true, force: true });
}

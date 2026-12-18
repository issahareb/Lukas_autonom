// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Gemeinsamer L.U.K.A.S.-Kern (lib/lukas-core): Grenzen und Enterprise-Pfade.
 *
 * 1. Der Kern kennt kein Produkt: kein Import aus artifacts/ oder services/,
 *    keine Produktmodule ueber relative Pfade nach draussen.
 * 2. Eigener Kundenschluessel (providerKey): genau dieser Anbieter, kein
 *    Ausweichen auf einen anderen, keine Weiterleitungen, der Schluessel
 *    landet nicht in der Messung.
 * 3. Verbrauch pro Aufruf ist als gemessen markiert, ein fehlender Beleg
 *    als nicht gemessen (nie eine gemessene Null).
 * 4. Das Tagesbudget haengt am Haken des Produkts, nicht im Kern.
 */
import { build } from "esbuild";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve, dirname } from "node:path";
import assert from "node:assert/strict";

const kern = resolve("../../lib/lukas-core/src");
let pruefungen = 0;
const ok = (was, bedingung) => { assert.ok(bedingung, was); pruefungen++; };

// ── 1. Grenzen ────────────────────────────────────────────────────────────
const dateien = [];
const sammle = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); statSync(p).isDirectory() ? sammle(p) : /\.ts$/.test(n) && dateien.push(p); } };
sammle(kern);
for (const datei of dateien) {
  const text = readFileSync(datei, "utf8");
  for (const [, ziel] of text.matchAll(/(?:from\s+|import\()\s*["']([^"']+)["']/g)) {
    const name = relative(kern, datei);
    ok(`${name}: kein Produktimport (${ziel})`, !/artifacts\/|services\/|@workspace\/(api-server|lukas-ui|enterprise)/.test(ziel));
    if (ziel.startsWith(".")) ok(`${name}: relativer Import bleibt im Kern (${ziel})`, resolve(dirname(datei), ziel).startsWith(kern + "/"));
  }
}

// ── 2.–4. Modellclient mit Kundenschluessel ───────────────────────────────
const dir = mkdtempSync(join(tmpdir(), "kern-check-"));
const out = join(dir, "kern.mjs");
try {
  await build({
    stdin: { contents: `export * from "${kern}/modell/model-client.ts"; export * from "${kern}/haken.ts"; export * from "${kern}/agent/runden.ts"; export * from "${kern}/agent/arbeitsschleife.ts"; export * from "${kern}/agent/memory-relevance.ts"; export { mitFortsetzung } from "${kern}/modell/fortsetzung.ts"; export * from "${kern}/prompt-filter.ts";`, resolveDir: process.cwd(), loader: "ts" },
    bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "silent", packages: "external",
    plugins: [{ name: "attrappen", setup(b) {
      b.onResolve({ filter: /^@workspace\/(db|integrations-openai-ai)$|(^|\/)logger$/ }, (a) => ({ path: a.path, namespace: "attrappe" }));
      b.onLoad({ filter: /.*/, namespace: "attrappe" }, (a) => ({ loader: "js", contents: a.path.endsWith("logger")
        ? "export const logger = { info(){}, warn(){}, error(){}, debug(){}, child(){ return this; } };"
        : a.path.endsWith("db") ? "export const db = {}; export const verbrauchAuftraege = {}; export const verbrauchAufrufe = {};"
        : "export const openai = { responses: { create: async () => { throw new Error('Plattformschluessel benutzt'); } } };" }));
    } }],
  });
  const m = await import(`file://${out}`);

  assert.strictEqual(m.recordUsage, m.merkeVerbrauch);
  assert.strictEqual(m.AgentLoop, m.Arbeitsschleife);
  const budget = new m.Arbeitsschleife();
  const fakeRound = async i => ({
    content: "", toolCalls: [{ id: String(i), name: "test", arguments: "{}" }],
    usage: { rein: 2, raus: 1 },
  });
  const calls = [];
  for await (const runde of m.agentenRunden(budget, fakeRound, undefined, 2)) {
    calls.push(runde.assistant.tool_calls[0].id);
  }
  ok("Produktgrenze und Verbrauch", calls.join() === "0,1" && budget.verbrauchteTokens === 6);
  const cancel = new AbortController();
  const loop = m.agentenRunden(new m.Arbeitsschleife(), async i => {
    cancel.abort();
    return fakeRound(i);
  }, cancel.signal);
  await assert.rejects(loop.next(), { name: "AbortError" });
  ok("kein Werkzeug nach Abbruch", (await loop.next()).done);
  const allowed = await m.sucheFreigegeben(async () => ["Bäume", "Quartalsziele", "Budget"],
    text => m.lexicalRelevance("Quartalsziel", text), 5);
  ok("Wissenssuche verwendet nur freigegebene Kandidaten", allowed.join() === "Quartalsziele");
  await assert.rejects(m.sucheFreigegeben(async () => { throw Error("denied"); }, () => 1, 1), /denied/);

  // Kontrollkorpus mit genau einem Solltreffer pro Anfrage.
  const corpus = ["München", "Köln", "Zürich", "Düsseldorf", "Wien", "Berlin"];
  let top1 = 0;
  for (const target of corpus) {
    const hits = await m.sucheFreigegeben(async () => corpus,
      text => m.lexicalRelevance(target.normalize("NFD"), text), 1);
    if (hits[0] === target) top1++;
  }
  console.log("Memory NFC/NFD Top-1:", top1, "/", corpus.length);
  ok("Unicode-Varianten finden denselben Ort", top1 === corpus.length);
  ok("keine generische Preisübereinstimmung", m.lexicalRelevance("Was kostet Tokio?", "Berlin kostet mehr") === 0);
  const anfragen = [];
  let antwort = () => new Response(JSON.stringify({ id: "msg_1", model: "claude-x", content: [{ type: "text", text: "ok" }], stop_reason: "end_turn", usage: { input_tokens: 12, output_tokens: 3 } }), { status: 200 });
  globalThis.fetch = async (url, init) => { anfragen.push({ url: String(url), init }); return antwort(); };
  process.env.ANTHROPIC_API_KEY = "plattform-schluessel";
  process.env.LUKAS_MODEL_FALLBACK_GENERAL = "openai:gpt-x";
  const gebucht = [];
  const gaps = [];
  m.setzeTagesbudgetHaken(async (b) => { gebucht.push(b); }, provider => gaps.push(provider));

  const route = { provider: "anthropic", model: "claude-x", profile: "general", reason: "test" };
  const r = await m.callLukasModel({ route, messages: [{ role: "user", content: "Hallo" }], providerKey: "kunden-schluessel" });
  ok("Kundenschluessel geht an den Anbieter", anfragen[0].init.headers["x-api-key"] === "kunden-schluessel");
  ok("keine Weiterleitungen (redirect: error)", anfragen[0].init.redirect === "error");
  ok("Verbrauch pro Aufruf gemessen", r.usage?.measured === true && r.usage.rein === 12 && r.usage.raus === 3);
  await new Promise((s) => setTimeout(s, 0));
  ok("Tagesbudget ueber den Haken des Produkts gebucht", gebucht.length === 1 && gebucht[0].rein === 12);

  anfragen.length = 0;
  antwort = () => new Response("overloaded", { status: 529 });
  await assert.rejects(m.callLukasModel({ route, messages: [{ role: "user", content: "Hallo" }], providerKey: "kunden-schluessel" }));
  ok("mit Kundenschluessel kein Ausweichen auf einen anderen Anbieter", anfragen.length === 1);

  anfragen.length = 0;
  antwort = () => new Response(JSON.stringify({ id: "msg_2", model: "claude-x", content: [{ type: "text", text: "ok" }], stop_reason: "end_turn" }), { status: 200 });
  const ohne = await m.callLukasModel({ route, messages: [{ role: "user", content: "Hallo" }], providerKey: "kunden-schluessel" });
  ok("fehlender Beleg ist nicht gemessen (keine gemessene Null)", ohne.usage?.measured === false);

  assert.deepEqual(gaps, ["anthropic"]);
  assert.equal(gebucht.length, 1, "an unmeasured completion must not create a zero booking");
  for (const fail of [async () => { throw Error("offline"); }, () => { throw Error("sync"); }]) {
    m.setzeTagesbudgetHaken(fail, provider => gaps.push(provider));
    const recorded = m.recordUsage("fixture", {prompt_tokens:2,completion_tokens:1}, "local");
    await new Promise(resolve => setTimeout(resolve,0));
    ok("accounting errors do not replay completed work", recorded.measured && gaps.at(-1) === "local");
  }
  assert.deepEqual(gaps, ["anthropic", "local", "local"]);
  m.setzeTagesbudgetHaken(undefined);
  m.recordUsage("fixture", null, "other");
  assert.equal(gaps.length, 3);
  gebucht.length = 0;
  antwort = () => new Response(JSON.stringify({ id: "msg_3", model: "claude-x", content: [{ type: "text", text: "ok" }], stop_reason: "end_turn", usage: { input_tokens: 5, output_tokens: 1 } }), { status: 200 });
  await m.callLukasModel({ route, messages: [{ role: "user", content: "Hallo" }] });
  ok("ohne Haken bucht der Kern kein Tagesbudget", gebucht.length === 0);
  ok("ohne Kundenschluessel der Plattformschluessel", anfragen.at(-1).init.headers["x-api-key"] === "plattform-schluessel");

  // Nur der Transport zum selben Modell darf die Anbieterblöcke sehen.
  const local = { ...route, provider: "local", model: "test/a" };
  const details = [{ type: "reasoning.encrypted", data: "test-block" }];
  process.env.LUKAS_LOCAL_BASE_URL = "https://openrouter.ai/api/v1";
  antwort = () => Response.json({ choices: [{ message: { content: "", reasoning_details: details } }] });
  const start = await m.callLukasModel({ route: local, messages: [{ role: "user", content: "Test" }], allowFallback: false });
  const sent = () => JSON.parse(anfragen.at(-1).init.body);
  ok("ohne Vorgabe keine Denktiefe", !sent().reasoning);
  const assistant = m.mitFortsetzung({ role: "assistant", content: "Antwort" }, start);
  const messages = [{ role: "user", content: "Test" }, assistant, { role: "user", content: "Weiter" }];
  const weiter = (ziel) => m.callLukasModel({ route: ziel, messages, effort: "high", allowFallback: false });
  ok("keine Speicherung der Bloecke im Verlauf oder Ergebnis", !JSON.stringify([messages, start]).includes("test-block"));
  m.setzePromptFilter(text => text.replaceAll("{{BETREIBER}}","Alex"));
  const blank = [{role:"assistant",content:null}, {role:"user",content:[{type:"text",text:"{{unknown}}"}]}];
  const noChange = m.filtereAufruf(blank);
  assert.strictEqual(noChange.messages[0],blank[0]);
  assert.strictEqual(noChange.messages[1],blank[1]);
  const changed = m.mitFortsetzung({ role:"assistant", content:"Hallo {{BETREIBER}}" },start);
  const parts = [{ type:"text",text:"{{BETREIBER}}" },{ type:"text",text:"as is" }];
  const updated = m.filtereAufruf([{ role:"user",content:parts }]);
  assert.equal(updated.messages[0].content[0].text,"Alex");
  assert.equal(parts[0].text,"{{BETREIBER}}");
  assert.equal(updated.messages[0].content[1], parts[1]);
  await m.callLukasModel({route:local,messages:[messages[0],changed,messages[2]],allowFallback:false});
  ok("No private continuation after a content substitution", sent().messages[1].content === "Hallo Alex" &&
    !anfragen.at(-1).init.body.includes("test-block") && !JSON.stringify(changed).includes("test-block"));
  await weiter(local);
  ok("Fortsetzung unveraendert", JSON.stringify(sent().messages[1].reasoning_details) === JSON.stringify(details));
  ok("Denktiefe fuer OpenRouter", sent().reasoning?.effort === "high");
  await m.callLukasModel({ route: local, messages, effort: "xhigh", allowFallback: false });
  ok("xhigh geht unveraendert an OpenRouter (Protokoll der Rangliste)", sent().reasoning?.effort === "xhigh");

  // Dynamisches Kontextfenster: Stufe 0 schneidet und meldet es, Stufe 2 nicht.
  {
    const vorher = process.env.LUKAS_CONTEXT_MAX_CHARS;
    process.env.LUKAS_CONTEXT_MAX_CHARS = "20000";
    antwort = () => Response.json({ choices: [{ message: { content: "ok" } }] });
    const lang = [];
    for (let i = 0; i < 8; i++) lang.push({ role: "user", content: `Frage ${i} ` + "x".repeat(4000) }, { role: "assistant", content: `Antwort ${i}` });
    lang.push({ role: "user", content: "Letzte Frage" });
    const klein = await m.callLukasModel({ route: local, messages: lang, allowFallback: false });
    const n0 = sent().messages.length;
    ok("Stufe 0: volles Fenster wird gemeldet (kontextVoll)", klein.kontextVoll === true);
    const gross = await m.callLukasModel({ route: local, messages: lang, allowFallback: false, kontext: { faktor: 4, geschont: 12, abZeichen: 32000 } });
    ok("Stufe 2: viermal so viel Platz, nichts weggelassen", gross.kontextVoll !== true && sent().messages.length > n0);
    if (vorher === undefined) delete process.env.LUKAS_CONTEXT_MAX_CHARS; else process.env.LUKAS_CONTEXT_MAX_CHARS = vorher;
  }
  await weiter({ ...local, model: "test/b" });
  ok("Modellwechsel ohne Bloecke", !anfragen.at(-1).init.body.includes("test-block"));
  process.env.LUKAS_LOCAL_BASE_URL = "https://openrouter.ai.example.org/v1";
  await weiter(local);
  ok("anderer Endpunkt ohne Bloecke und Sonderfelder", !anfragen.at(-1).init.body.includes("test-block") && !sent().reasoning);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(`OK — Kern: ${dateien.length} Dateien ohne Produktimport, Kundenschlüssel strikt (kein Ausweichen, keine Weiterleitung), Verbrauch gemessen/ungemessen, Tagesbudget über Haken (${pruefungen} Prüfungen).`);

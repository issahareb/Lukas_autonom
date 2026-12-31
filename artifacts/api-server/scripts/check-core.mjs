// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Common L.U.K.A.S. core (lib/lukas-core): boundaries and enterprise paths. 1. The core knows no
 * product: no import from artifacts/ or services/, no product modules via relative paths outside. 2.
 * Own customer lock (providerKey): exactly this provider, no evasion to another, no forwarding, the
 * key does not land in the measurement. Consumption per call is marked as measured, a missing
 * receipt as not measured (never a measured zero).
 */
import { build } from "esbuild";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve, dirname } from "node:path";
import assert from "node:assert/strict";

const core = resolve("../../lib/lukas-core/src");
let checks = 0;
const ok = (was, condition) => { assert.ok(condition, was); checks++; };

// Strategy model gemstone skills strategy concept ++ philosophy ÷ – – Protein –
const files = [];
const collect = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); statSync(p).isDirectory() ? collect(p) : /\.ts$/.test(n) && files.push(p); } };
collect(core);
for (const file of files) {
  const text = readFileSync(file, "utf8");
  for (const [, goal] of text.matchAll(/(?:from\s+|import\()\s*["']([^"']+)["']/g)) {
    const name = relative(core, file);
    ok(`${name}: kein Produktimport (${goal})`, !/artifacts\/|services\/|@workspace\/(api-server|lukas-ui|enterprise)/.test(goal));
    if (goal.startsWith(".")) ok(`${name}: relativer Import bleibt im Kern (${goal})`, resolve(dirname(file), goal).startsWith(core + "/"));
  }
}

// 2.–4. Customer-facing model client — — – -
const dir = mkdtempSync(join(tmpdir(), "kern-check-"));
const out = join(dir, "kern.mjs");
try {
  await build({
    stdin: { contents: `export * from "${core}/model/model-client.ts"; export * from "${core}/hooks.ts"; export * from "${core}/agent/rounds.ts"; export * from "${core}/agent/agent-loop.ts"; export * from "${core}/agent/memory-relevance.ts"; export { mitFortsetzung } from "${core}/model/continuation.ts"; export * from "${core}/prompt-filter.ts";`, resolveDir: process.cwd(), loader: "ts" },
    bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "silent", packages: "external",
    plugins: [{ name: "attrappen", setup(b) {
      b.onResolve({ filter: /^@workspace\/(db|integrations-openai-ai)$|(^|\/)logger$/ }, (a) => ({ path: a.path, namespace: "attrappe" }));
      b.onResolve({ filter: /^@workspace\/integrations-openai-ai\/fetch$/ }, () => ({ path: new URL("../../../lib/integrations-openai-ai/src/fetch.ts", import.meta.url).pathname }));
      b.onLoad({ filter: /.*/, namespace: "attrappe" }, (a) => ({ loader: "js", contents: a.path.endsWith("logger")
        ? "export const logger = { info(){}, warn(){}, error(){}, debug(){}, child(){ return this; } };"
        : a.path.endsWith("db") ? "export const db = {}; export const usageJobs = {}; export const usageCalls = {};"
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
  for await (const round of m.agentenRunden(budget, fakeRound, undefined, 2)) {
    calls.push(round.assistant.tool_calls[0].id);
  }
  ok("Product limit and consumption", calls.join() === "0,1" && budget.verbrauchteTokens === 6);
  const cancel = new AbortController();
  const loop = m.agentenRunden(new m.Arbeitsschleife(), async i => {
    cancel.abort();
    return fakeRound(i);
  }, cancel.signal);
  await assert.rejects(loop.next(), { name: "AbortError" });
  ok("No tool after termination", (await loop.next()).done);
  const allowed = await m.sucheFreigegeben(async () => ["Bäume", "Quartalsziele", "Budget"],
    text => m.lexicalRelevance("Quartalsziel", text), 5);
  ok("Knowledge search only uses released candidates", allowed.join() === "Quartalsziele");
  await assert.rejects(m.sucheFreigegeben(async () => { throw Error("denied"); }, () => 1, 1), /denied/);

  // Control body with exactly one target hit per request.
  const corpus = ["München", "Köln", "Zürich", "Düsseldorf", "Wien", "Berlin"];
  let top1 = 0;
  for (const target of corpus) {
    const hits = await m.sucheFreigegeben(async () => corpus,
      text => m.lexicalRelevance(target.normalize("NFD"), text), 1);
    if (hits[0] === target) top1++;
  }
  console.log("Memory NFC/NFD Top-1:", top1, "/", corpus.length);
  ok("Unicode variants find the same place", top1 === corpus.length);
  ok("No generic price match", m.lexicalRelevance("Was kostet Tokio?", "Berlin kostet mehr") === 0);
  const enquiries = [];
  let answer = () => new Response(JSON.stringify({ id: "msg_1", model: "claude-x", content: [{ type: "text", text: "ok" }], stop_reason: "end_turn", usage: { input_tokens: 12, output_tokens: 3 } }), { status: 200 });
  globalThis.fetch = async (url, init) => { enquiries.push({ url: String(url), init }); return answer(); };
  process.env.ANTHROPIC_API_KEY = "plattform-schluessel";
  process.env.LUKAS_MODEL_FALLBACK_GENERAL = "openai:gpt-x";
  const booked = [];
  const gaps = [];
  m.setzeTagesbudgetHaken(async (b) => { booked.push(b); }, provider => gaps.push(provider));

  const route = { provider: "anthropic", model: "claude-x", profile: "general", reason: "test" };
  const r = await m.callLukasModel({ route, messages: [{ role: "user", content: "Hallo" }], providerKey: "kunden-schluessel" });
  ok("Customer locks go to the provider", enquiries[0].init.headers["x-api-key"] === "kunden-schluessel");
  ok("No redirects (redirect: error)", enquiries[0].init.redirect === "error");
  ok("Consumption measured per call", r.usage?.measured === true && r.usage.rein === 12 && r.usage.raus === 3);
  await new Promise((s) => setTimeout(s, 0));
  ok("Daily budget booked via the product’s hook", booked.length === 1 && booked[0].rein === 12);

  enquiries.length = 0;
  answer = () => new Response("overloaded", { status: 529 });
  await assert.rejects(m.callLukasModel({ route, messages: [{ role: "user", content: "Hallo" }], providerKey: "kunden-schluessel" }));
  ok("with customer locket no evasion of another provider", enquiries.length === 1);

  enquiries.length = 0;
  answer = () => new Response(JSON.stringify({ id: "msg_2", model: "claude-x", content: [{ type: "text", text: "ok" }], stop_reason: "end_turn" }), { status: 200 });
  const without = await m.callLukasModel({ route, messages: [{ role: "user", content: "Hallo" }], providerKey: "kunden-schluessel" });
  ok("Missing document is not measured (no measured zero)", without.usage?.measured === false);

  assert.deepEqual(gaps, ["anthropic"]);
  assert.equal(booked.length, 1, "an unmeasured completion must not create a zero booking");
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
  booked.length = 0;
  answer = () => new Response(JSON.stringify({ id: "msg_3", model: "claude-x", content: [{ type: "text", text: "ok" }], stop_reason: "end_turn", usage: { input_tokens: 5, output_tokens: 1 } }), { status: 200 });
  await m.callLukasModel({ route, messages: [{ role: "user", content: "Hallo" }] });
  ok("without hooks, the core does not book a daily budget", booked.length === 0);
  ok("without customer lock of the platform lock", enquiries.at(-1).init.headers["x-api-key"] === "plattform-schluessel");

  // Only the transport to the same model may see the provider blocks.
  const local = { ...route, provider: "local", model: "test/a" };
  const details = [{ type: "reasoning.encrypted", data: "test-block" }];
  process.env.LUKAS_LOCAL_BASE_URL = "https://openrouter.ai/api/v1";
  answer = () => Response.json({ choices: [{ message: { content: "", reasoning_details: details } }] });
  const start = await m.callLukasModel({ route: local, messages: [{ role: "user", content: "Test" }], allowFallback: false });
  const sent = () => JSON.parse(enquiries.at(-1).init.body);
  ok("No depth of thought without specifications", !sent().reasoning);
  const assistant = m.mitFortsetzung({ role: "assistant", content: "Antwort" }, start);
  const messages = [{ role: "user", content: "Test" }, assistant, { role: "user", content: "Weiter" }];
  const nextValue = (goal) => m.callLukasModel({ route: goal, messages, effort: "high", allowFallback: false });
  ok("no storage of the blocks in the course or result", !JSON.stringify([messages, start]).includes("test-block"));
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
    !enquiries.at(-1).init.body.includes("test-block") && !JSON.stringify(changed).includes("test-block"));
  await nextValue(local);
  ok("Continuation unchanged", JSON.stringify(sent().messages[1].reasoning_details) === JSON.stringify(details));
  ok("Thinking depth for OpenRouter", sent().reasoning?.effort === "high");
  await m.callLukasModel({ route: local, messages, effort: "xhigh", allowFallback: false });
  ok("xhigh goes unchanged to OpenRouter (protocol of the ranking)", sent().reasoning?.effort === "xhigh");

  // Dynamic context window: Level 0 cuts and reports it, Level 2 does not.
  {
    const before = process.env.LUKAS_CONTEXT_MAX_CHARS;
    process.env.LUKAS_CONTEXT_MAX_CHARS = "20000";
    answer = () => Response.json({ choices: [{ message: { content: "ok" } }] });
    const lang = [];
    for (let i = 0; i < 8; i++) lang.push({ role: "user", content: `Frage ${i} ` + "x".repeat(4000) }, { role: "assistant", content: `Antwort ${i}` });
    lang.push({ role: "user", content: "Letzte Frage" });
    const small = await m.callLukasModel({ route: local, messages: lang, allowFallback: false });
    const n0 = sent().messages.length;
    ok("Level 0: full window is reported (contextful)", small.kontextVoll === true);
    const gross = await m.callLukasModel({ route: local, messages: lang, allowFallback: false, kontext: { faktor: 4, geschont: 12, abZeichen: 32000 } });
    ok("Level 2: Four times as much space, nothing left out", gross.kontextVoll !== true && sent().messages.length > n0);
    if (before === undefined) delete process.env.LUKAS_CONTEXT_MAX_CHARS; else process.env.LUKAS_CONTEXT_MAX_CHARS = before;
  }
  await nextValue({ ...local, model: "test/b" });
  ok("Change of model without bloc", !enquiries.at(-1).init.body.includes("test-block"));
  process.env.LUKAS_LOCAL_BASE_URL = "https://openrouter.ai.example.org/v1";
  await nextValue(local);
  ok("Other endpoints without blocks and special fields", !enquiries.at(-1).init.body.includes("test-block") && !sent().reasoning);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(`OK — Kern: ${files.length} Dateien ohne Produktimport, Kundenschlüssel strikt (kein Ausweichen, keine Weiterleitung), Verbrauch gemessen/ungemessen, Tagesbudget über Haken (${checks} Prüfungen).`);

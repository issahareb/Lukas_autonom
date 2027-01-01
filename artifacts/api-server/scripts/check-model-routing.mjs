// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { readLocalizedSource } from "./localized-source.mjs";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
const dir = mkdtempSync(join(process.cwd(), ".routing-check-"));
const stub = join(dir, "stub.mjs"), entry = join(dir, "entry.mjs");
writeFileSync(stub, [
  "export const logger = { info(){}, warn(){}, error(){}, debug(){} };",
  "export const recordDailyUsage = async (u) => { globalThis.__booked.push(u); };",
  "export const openai = { responses: { create: async (r, options) => { globalThis.__requests.push(r); return globalThis.__reply(r, options); } } };",
].join("\n"));
writeFileSync(entry, ["model-router", "model-client", "context-window", "voice-renderer"]
  .map((n) => 'export * from "../src/lib/ai/' + n + '.ts";')
  .concat('export {checkRoute} from "../../../lib/lukas-core/src/model/route-policy.ts";').join("\n"));
await build({
  entryPoints: [entry], outfile: join(dir, "test.mjs"), bundle: true, format: "esm", platform: "node",
  alias: { "@workspace/integrations-openai-ai/fetch": new URL("../../../lib/integrations-openai-ai/src/fetch.ts", import.meta.url).pathname, "@workspace/integrations-openai-ai": stub },
  plugins: [{ name: "providers", setup(b) {
    b.onResolve({ filter: /(^|\/)(logger|daily-budget)$/ }, () => ({ path: stub }));
  } }], logLevel: "silent",
});
const { checkRoute, routeLukasModel, previousRoutingTask, directRoute, callLukasModel, fitLukasContext, renderLukasVoice, isModelBroken } =
  await import(pathToFileURL(join(dir, "test.mjs")));
const savedEnv = { ...process.env };
let checks = 0;
const equal = (name, actual, expected) => { assert.deepEqual(actual, expected, name); checks++; };
const ok = (name, value) => { assert.ok(value, name); checks++; };
function reset() {
  for (const k of Object.keys(process.env)) if (/^LUKAS_(MODEL|CORE_MODEL|FAST_MODEL|PUBLIC_MODEL|MAX_OUTPUT|REASONING_EFFORT|CONTEXT|VOICE)/.test(k)) delete process.env[k];
  globalThis.__requests = []; globalThis.__booked = [];
  globalThis.__reply = async () => ({ output: [], output_text: "Antwort.", status: "completed", usage: { input_tokens: 100, output_tokens: 20 } });
}
const messages = [{ role: "system", content: "Lukas <<<LUKAS_CACHE_TRENNER>>> Kontext" }, { role: "user", content: "Hallo" }];
const call = (profile = "fast", extra = {}) => callLukasModel({ route: directRoute(profile), messages, ...extra });
try {
  reset();
  const local = {provider:"local",model:"fixture"};
  const base = "http://127.0.0.1:8081/v1";
  process.env.LUKAS_ROUTE_POLICY = JSON.stringify({"*":["openai:fixture"], private:[["local:fixture",base]]});
  checkRoute(local, "private", base);
  checkRoute({provider:"openai",model:"fixture"}, "other");
  for (const endpoint of [undefined, base+"/extra", "https://example.org/v1", "http://user@127.0.0.1:8081/v1"]) {
    assert.throws(() => checkRoute(local,"private",endpoint));
  }
  assert.throws(() => checkRoute({provider:"openai",model:"fixture"}, "private"));
  process.env.LUKAS_ROUTE_POLICY = '{"private":[],"private":["openai:fixture"]}';
  assert.throws(() => checkRoute({provider:"openai",model:"fixture"}, "private"));
  delete process.env.LUKAS_ROUTE_POLICY;
  process.env.LUKAS_MODEL_PRIVACY="restricted";
  assert.throws(()=>checkRoute(local,"private",base));
  process.env.LUKAS_ROUTE_POLICY=JSON.stringify({"*":["openai:fixture"],private:[["local:fixture",base]]});
  assert.throws(()=>checkRoute({provider:"openai",model:"fixture"},"other"));
  checkRoute(local,"private",base);
  process.env.LUKAS_MODEL_PRIVACY="loopback";
  assert.throws(()=>checkRoute({provider:"openai",model:"fixture"},"other"));
  delete process.env.LUKAS_ROUTE_POLICY;
  for (const endpoint of [undefined,"https://example.org/v1","http://127.0.0.1@example.org/","file:///tmp/test"])
    assert.throws(()=>checkRoute(local,"private",endpoint));
  for (const provider of ["voyage","openai-live","openai","higgsfield"])
    assert.throws(()=>checkRoute({provider,model:"fixture"},"private",base));
  checkRoute(local,"private",base);
  checkRoute(local,"private","http://[::1]:11434/v1");
  process.env.LUKAS_MODEL_PRIVACY="typo";
  assert.throws(()=>checkRoute(local,"private",base));
  delete process.env.LUKAS_MODEL_PRIVACY;
  for (const f of JSON.parse(readFileSync("bench/fixtures/routing.json", "utf8"))) {
    const actual = routeLukasModel({ userText: f.text, ...f }).profile;
    ok("Bestehender Fall: " + f.text.slice(0, 90) + " -> " + actual, [f.soll, ...(f.auchOk ?? [])].includes(actual));
  }
  for (const text of ["Was ist Python?", "Was bedeutet JSON?", "Erklär mir kurz Docker", "Was ist eine API?", "Was ist eine Strategie?", "Danke für den Commit!", "Danke für die Analyse!", "Wie spät ist es?", "Hallo", "Was heißt SQL?", "What is React?"]) {
    equal("Billige Frage: " + text, routeLukasModel({ userText: text }).profile, "fast");
  }
  equal("Analyse auf Sol", routeLukasModel({ userText: "Analysiere die Ursachen und begründe deine Empfehlung" }).model, "gpt-6.2-sol");
  equal("Code auf Sol", routeLukasModel({ userText: "Fix den Fehler in router.ts" }).model, "gpt-6.2-sol");
  equal("FAST auf Luna", directRoute("fast").model, "gpt-6-luna");
  equal("GENERAL auf Terra", directRoute("general").model, "gpt-6.1-terra");
  for (const profile of ["fast", "general", "reasoning", "code", "vision", "long_context"]) ok("Astra nur explizit: " + profile, !directRoute(profile).model.includes("astra"));
  equal("Code-Fortsetzung", routeLukasModel({ userText: "Ja, mach das", previousUserText: "Implementiere den Cache in router.ts" }).profile, "code");
  const continued = [{ role: "user", content: "Fix router.ts" }, { role: "assistant", content: "Entwurf" }, { role: "user", content: "weiter" }, { role: "user", content: "weiter" }];
  equal("Mehrere Fortsetzungen behalten Auftrag", previousRoutingTask(continued, "weiter"), "Fix router.ts");
  equal("Wiederholter gleicher echter Auftrag bleibt erhalten", previousRoutingTask([{ role: "user", content: "Fix router.ts" }, { role: "user", content: "Fix router.ts" }], "Fix router.ts"), "Fix router.ts");
  equal("Textanhang plus Werkzeugbild nutzt Vision", routeLukasModel({ userText: "weiter", hasAttachments: true, attachmentKinds: ["text", "image"] }).profile, "vision");
  equal("Neues Danke bleibt billig", routeLukasModel({ userText: "Danke!", previousUserText: "Analysiere unsere Strategie" }).profile, "fast");
  equal("Text braucht keine Vision", routeLukasModel({ userText: "Fasse das kurz zusammen", hasAttachments: true, attachmentKinds: ["text"] }).profile, "fast");
  equal("Mail an Dritte nicht auf dem kleinsten Modell", routeLukasModel({ userText: "Schreib Herrn Krause eine Mail, dass es Donnerstag wird" }).profile, "general");
  equal("Anruf nicht auf dem kleinsten Modell", routeLukasModel({ userText: "Ruf die Werkstatt an" }).profile, "general");
  equal("Nach email_send keine Billigrunde", routeLukasModel({ userText: "ok", usedTools: ["email_send"] }).profile, "general");
  equal("Bild bleibt sichtbar", routeLukasModel({ userText: "Was siehst du?", attachmentKinds: ["image"] }).profile, "vision");
  equal("Langer Code", routeLukasModel({ userText: "const x = 1;\n".repeat(1500) }).profile, "long_context");
  process.env.LUKAS_PUBLIC_MODEL = "public-only";
  equal("Oeffentlicher Chat steuert FAST nicht", directRoute("fast").model, "gpt-6-luna");
  reset();
  for (const [profile, limit, effort] of [["fast", 4096, "low"], ["general", 16384, "low"], ["vision", 16384, "low"], ["code", 32000, "medium"], ["reasoning", 32000, "medium"], ["long_context", 32000, "medium"]]) {
    await call(profile);
    equal("Ausgabelimit " + profile, globalThis.__requests.at(-1).max_output_tokens, limit);
    equal("Denkaufwand " + profile, globalThis.__requests.at(-1).reasoning?.effort, effort);
  }
  process.env.LUKAS_MAX_OUTPUT_TOKENS = "NaN"; process.env.LUKAS_MAX_OUTPUT_TOKENS_FAST = "-9";
  await call(); equal("Ungueltige Limits", globalThis.__requests.at(-1).max_output_tokens, 4096);
  process.env.LUKAS_MAX_OUTPUT_TOKENS = "5000"; process.env.LUKAS_MAX_OUTPUT_TOKENS_FAST = "3000";
  await call(); equal("Profil vor global", globalThis.__requests.at(-1).max_output_tokens, 3000);
  await call("fast", { maxTokens: 1400 }); equal("Aufruf vor Profil", globalThis.__requests.at(-1).max_output_tokens, 1400);
  process.env.LUKAS_MODEL_FAST = "gpt-4.1-mini";
  await call(); equal("4.1 ohne Reasoning-Parameter", globalThis.__requests.at(-1).reasoning, undefined);

  reset(); process.env.LUKAS_MODEL_FAST = "missing-luna"; process.env.LUKAS_CORE_MODEL = "gpt-6-astra";
  globalThis.__reply = async (r) => {
    if (r.model === "missing-luna") throw Object.assign(new Error("The model does not exist"), { status: 404, code: "model_not_found" });
    return { output_text: "Ersatz", output: [], status: "completed" };
  };
  const fallback = await call();
  equal("Billiger Ersatz trotz Core", fallback.route.model, "gpt-4.1-mini");
  equal("Profil bleibt erhalten", fallback.route.profile, "fast");
  equal("Begrenzter Rueckfall", globalThis.__requests.map((r) => r.model), ["missing-luna", "gpt-4.1-mini"]);
  ok("No cache mark in replacement", !JSON.stringify(globalThis.__requests.at(-1)).includes("LUKAS_CACHE_TRENNER"));
  await call();
  equal("Defekte ID nicht erneut gefragt", globalThis.__requests.filter((r) => r.model === "missing-luna").length, 1);
  ok("Sperre aktiv", isModelBroken("missing-luna"));
  const now = Date.now;
  try { Date.now = () => now() + 3_600_001; ok("Expiry of the lock", !isModelBroken("missing-luna")); }
  finally { Date.now = now; }
  for (const status of [400, 401, 429, 500]) {
    reset(); globalThis.__reply = async () => { throw Object.assign(new Error("request failed"), { status }); };
    await assert.rejects(call());
    equal("Kein Modellwechsel bei " + status, globalThis.__requests.length, 1);
    ok("Kein Modelldefekt bei " + status, !isModelBroken("gpt-6-luna"));
  }
  reset(); process.env.LUKAS_MODEL_FAST = "anthropic:missing-key"; delete process.env.ANTHROPIC_API_KEY;
  delete process.env.LUKAS_CROSS_PROVIDER;
  equal("Kein Wechsel vor dem Versand", directRoute("fast").provider, "anthropic");
  process.env.LUKAS_CROSS_PROVIDER = "true";
  equal("Fehlender Provider: billiger Ersatz", directRoute("fast").model, "gpt-4.1-mini");
  equal("Fehlender Provider: gleiches Profil", directRoute("fast").profile, "fast");
  delete process.env.LUKAS_CROSS_PROVIDER;
  reset(); process.env.LUKAS_MODEL_FAST = "unavailable-primary"; process.env.LUKAS_MODEL_FALLBACK_FAST = "unavailable-secondary";
  globalThis.__reply = async () => { throw Object.assign(new Error("model not found"), { status: 404 }); };
  await assert.rejects(call()); equal("Kein Retry-Kreis", globalThis.__requests.length, 2);
  await assert.rejects(call()); equal("Defekter Ersatz wird uebersprungen", globalThis.__requests.length, 2);
  reset();
  const result = await call();
  equal("Verbrauch pro Zug", result.usage, { rein: 100, raus: 20, cacheRead: 0, cacheWrite: 0, measured: true });
  await new Promise((r) => setTimeout(r, 0));
  equal("Verbrauch dauerhaft gebucht", globalThis.__booked.length, 1);

  // Caller cancellation must not start another paid provider.
  reset();
  {
    const controller = new AbortController(); let receivedSignal;
    globalThis.__reply = async (_request, options) => {
      receivedSignal = options.signal; controller.abort(); throw controller.signal.reason;
    };
    await assert.rejects(call("fast", { signal: controller.signal }), { name: "AbortError" });
    equal("OpenAI bekommt das Abbruchsignal", receivedSignal, controller.signal);
    equal("OpenAI-Abbruch startet keinen Ersatz", globalThis.__requests.length, 1);
    await assert.rejects(call("fast", { signal: controller.signal }), { name: "AbortError" });
    equal("Bereits abgebrochen startet keinen Request", globalThis.__requests.length, 1);
  }
  reset();
  {
    const originalFetch = globalThis.fetch;
    try {
      process.env.ANTHROPIC_API_KEY = "test-only";
      process.env.GEMINI_API_KEY = "test-only";
      process.env.LUKAS_LOCAL_BASE_URL = "http://test.invalid/v1";
      for (const provider of ["anthropic", "google", "local"]) {
        const controller = new AbortController(); let fetches = 0, receivedSignal;
        globalThis.fetch = async (_url, options) => {
          fetches++; receivedSignal = options.signal; controller.abort(); throw controller.signal.reason;
        };
        await assert.rejects(call("fast", {
          route: { provider, model: "abort-test", profile: "fast", reason: "test" }, signal: controller.signal,
        }), { name: "AbortError" });
        equal(provider + " beginnt genau einen Request", fetches, 1);
        ok(provider + " kombiniert Caller-Abbruch mit Timeout", receivedSignal.aborted);
        equal(provider + " startet bei Abbruch kein OpenAI", globalThis.__requests.length, 0);
      }
    } finally {
      globalThis.fetch = originalFetch;
      for (const key of ["ANTHROPIC_API_KEY", "GEMINI_API_KEY", "LUKAS_LOCAL_BASE_URL"]) {
        if (savedEnv[key] === undefined) delete process.env[key]; else process.env[key] = savedEnv[key];
      }
    }
  }
  // Exercise the actual tool dispatcher across an asynchronous policy boundary.
  {
    const source = readLocalizedSource("src/lib/lukas-tools.ts");
    // Dispatcher plus execution (since the action book two functions in a row).
    const start = source.indexOf("export async function executeLukasTool("), end = source.indexOf("\n}\n", source.indexOf("async function runToolImplementation(", start));
    assert.ok(start >= 0 && end > start);
    const connectors = readLocalizedSource("src/lib/connector-discovery.ts");
    const binding = connectors.indexOf("async function connectorFor(");
    const bindingEnd = connectors.indexOf("\n}\n", binding);
    assert.ok(binding >= 0 && bindingEnd > binding);
    const toolEntry = join(dir, "tool-abort.mjs");
    await build({
      stdin: {
        contents: [
          'const currentPlan = () => globalThis.__testGoal;',
          'const MCP_TOOL_PREFIX = "mcp__"; const LUKAS_TOOLS = [];',
          'const checkPolicy = (...args) => globalThis.__abortPolicy(...args);',
          'const markExternalContent = () => {};',
          'const riskFor = () => "R1"; const emergencyStopActive = () => false; const emergencyStopNotice = (n) => n;',
          'const needsActionLedger = () => false; const withActionLedger = (_n, _i, _c, arbeit) => arbeit();',
          'const canCacheRead = () => false; const readOnce = (_n, _i, load) => load(); const invalidateReads = () => {};',
          'const toolEnabled = () => true; const moduleFor = n => n === "execute_command" ? "sandbox" : undefined;',
          'const executeCommand = (...args) => globalThis.__abortExecute(...args);',
          readLocalizedSource("src/lib/handler-sandbox.ts").split("export async function handle(").map((text,index) => index ? "async function sandboxHandle("+text : "").join(""),
          'const resolveConnector = (...args) => globalThis.__resolveConnector(...args);',
          connectors.slice(binding, bindingEnd + 3),
          source.slice(start, end + 3).replace('import("./handler-sandbox")', 'Promise.resolve({handle:sandboxHandle})'),
        ].join("\n"), loader: "ts", resolveDir: process.cwd(),
      },
      outfile: toolEntry, bundle: false, format: "esm", platform: "node", logLevel: "silent",
    });
    const { executeLukasTool } = await import(pathToFileURL(toolEntry));
    let policyCalls = 0, effects = 0;
    globalThis.__abortExecute = async () => { effects++; return "executed"; };
    globalThis.__abortPolicy = async () => { policyCalls++; return { allow: true }; };
    globalThis.__testGoal = { goalId: 9 };
    try {
      for (const [name, input] of [["create_goal", {}], ["update_goal", { id: 8 }]]) {
        await assert.rejects(executeLukasTool(name, input, { conversationId: 1 }), /freigegebene Ziel/);
      }
      equal("Geplante Aufträge bleiben vor der Policy an ihr Ziel gebunden", policyCalls, 0);
    } finally { delete globalThis.__testGoal; }
    const cancelled = new AbortController(); cancelled.abort();
    await assert.rejects(executeLukasTool("execute_command", { command: "test-only" }, {
      conversationId: 1, signal: cancelled.signal,
    }), { name: "AbortError" });
    equal("Abbruch vor Policy startet keine Prüfung", policyCalls, 0);
    equal("Abbruch vor Policy startet keinen Effekt", effects, 0);
    const duringResolution = new AbortController();
    globalThis.__resolveConnector = async (tool, server) => {
      assert.equal(tool, "lookup");
      assert.equal(server, "catalog");
      duringResolution.abort();
      return { tool, slug: server };
    };
    try {
      await assert.rejects(executeLukasTool("mcp_call", { tool: "lookup", server: "catalog" }, {
        conversationId: 1, signal: duringResolution.signal,
      }), { name: "AbortError" });
      equal("Cancellation during connector resolution cannot request approval", policyCalls, 0);
    } finally { delete globalThis.__resolveConnector; }
    let releasePolicy, markPolicyStarted;
    const policyStarted = new Promise((resolve) => { markPolicyStarted = resolve; });
    globalThis.__abortPolicy = () => {
      policyCalls++; markPolicyStarted();
      return new Promise((resolve) => { releasePolicy = resolve; });
    };
    const controller = new AbortController();
    const pending = executeLukasTool("execute_command", { command: "test-only" }, { conversationId: 1, signal: controller.signal });
    await policyStarted; controller.abort(); releasePolicy({ allow: true });
    await assert.rejects(pending, { name: "AbortError" });
    equal("Auflegen während Policy verhindert Effekt", effects, 0);
    globalThis.__abortPolicy = async () => ({ allow: true });
    equal("Ohne Abbruch bleibt Tool erreichbar", await executeLukasTool(
      "execute_command", { command: "test-only" }, { conversationId: 1, signal: new AbortController().signal },
    ), "executed");
    equal("Kontrollfall hat genau einen Effekt", effects, 1);
    delete globalThis.__abortPolicy; delete globalThis.__abortExecute;
  }
  reset();
  const voiceOpts = { systemPrompt: "Du bist Lukas", conversation: messages, draft: "Fertig: Ergebnis 42." };
  equal("Fertige Antwort bleibt erhalten", await renderLukasVoice(voiceOpts), voiceOpts.draft);
  equal("Kein zweiter Modellaufruf", globalThis.__requests.length, 0);
  process.env.LUKAS_VOICE_POLISH = "true"; await renderLukasVoice(voiceOpts);
  equal("Politur explizit aktivierbar", globalThis.__requests.length, 1);
  equal("Politur auf Luna", globalThis.__requests[0].model, "gpt-6-luna");
  process.env.LUKAS_VOICE_HISTORY = "0"; globalThis.__requests = [];
  await renderLukasVoice({ ...voiceOpts, conversation: [{ role: "user", content: "OLD_HISTORY_MARKER" }] });
  ok("History limit 0 does not send a history", !JSON.stringify(globalThis.__requests[0]).includes("OLD_HISTORY_MARKER"));

  reset(); process.env.LUKAS_CONTEXT_MAX_CHARS = "12000";
  const transaction = [
    { role: "user", content: "CURRENT_QUESTION" },
    { role: "assistant", content: null, tool_calls: ["a", "b"].map((id) => ({ id, type: "function", function: { name: "read", arguments: "{}" } })) },
    { role: "tool", tool_call_id: "a", content: "A".repeat(2000) },
    { role: "tool", tool_call_id: "b", content: "B".repeat(2000) },
  ];
  const context = [{ role: "system", content: "S".repeat(4000) }, { role: "user", content: "OLD".repeat(5000) }, { role: "assistant", content: "old answer" }, { role: "user", content: "PREVIOUS" }, { role: "assistant", content: "previous answer" }, ...transaction];
  const packed = fitLukasContext(context);
  ok("Alter Dialog entfernt", !packed.some((m) => String(m.content).startsWith("OLD")));
  ok("Previous answer remains for follow-up questions", packed.some(m => m.content === "previous answer"));
  equal("Aktuelle Frage samt Werkzeugpaaren", packed.slice(-transaction.length), transaction);
  ok("No hidden 20k minimum", JSON.stringify(packed).length < 12000);
  equal("Originalarchiv vollstaendig", context.length, 9);
  const screenshot = { role: "user", content: [{ type: "text", text: "Browser \u2009[Werkzeugbild]" }, { type: "image_url", image_url: { url: "data:image/png;base64,AAA" } }] };
  const withScreenshot = fitLukasContext([...context, screenshot]);
  ok("Tool image retains original user question", withScreenshot.some((m) => m.content === "CURRENT_QUESTION"));
  equal("Werkzeugbild behaelt beide Ergebnisse", withScreenshot.filter((m) => m.role === "tool").length, 2);
  process.env.LUKAS_CONTEXT_MAX_CHARS = "NaN";
  equal("Ungueltiges Kontextlimit", fitLukasContext(messages), messages);
  reset();
  const eu = "https://eu.openrouter.ai/api/v1";
  const previousFetch = globalThis.fetch;
  const sent = [];
  let status = 200;
  globalThis.fetch = async (url, init) => {
    sent.push([String(url), init.redirect, init.headers.Authorization, JSON.parse(init.body).reasoning]);
    return Response.json({ choices: [{ message: { content: "fixture" } }] }, { status });
  };
  try {
    Object.assign(process.env, {
      LUKAS_MODEL_PRIVACY: "europe", LUKAS_LOCAL_BASE_URL: base, LUKAS_LOCAL_API_KEY: "private",
      OPENROUTER_API_KEY: "regional", LUKAS_CROSS_PROVIDER: "true",
      LUKAS_MODEL_FALLBACK_FAST: "openai:forbidden", LUKAS_MODEL_FAST: "local:vendor/model",
    });
    for (const bad of [base, undefined, "https://openrouter.ai/api/v1", eu + "?q=1", eu + "/other",
      eu.replace("ai/", "ai.invalid/"), eu.replace("https:", "http:")])
      assert.throws(() => checkRoute(local, "chat", bad));
    for (const provider of ["openai","anthropic","google","openai-live","voyage","elevenlabs-tts","higgsfield"])
      assert.throws(() => checkRoute({ ...local, provider }, "chat", eu));
    process.env.LUKAS_ROUTE_POLICY = JSON.stringify({ chat: [["local:fixture", eu]] });
    checkRoute(local, "chat", eu);
    assert.throws(() => checkRoute(local, "enterprise", eu));
    delete process.env.LUKAS_ROUTE_POLICY;
    equal("European reply", (await call("fast", { effort: "high", fixedEffort: "high" })).content, "fixture");
    equal("Regional key and reasoning", sent, [[eu + "/chat/completions", "error", "Bearer regional", { effort: "high" }]]);
    status = 503;
    await assert.rejects(call());
    equal("No external fallback", globalThis.__requests, []);
    equal("Only regional requests", sent.map(x => x[0]), Array(2).fill(eu + "/chat/completions"));
    delete process.env.OPENROUTER_API_KEY;
    await assert.rejects(call());
    await assert.rejects(call("fast", { route: { ...directRoute("fast"), provider: "openai" }, providerKey: "custom" }));
    equal("Missing regional key blocks before fetch", sent.length, 2);
    status = 200;
    process.env.OPENROUTER_API_KEY = "regional";
    process.env.LUKAS_MODEL_PRIVACY = "local";
    process.env.LUKAS_MODEL_FAST = "local:my-model";
    await call();
    equal("Local endpoint and separate credential", sent.at(-1).slice(0,3), [base + "/chat/completions", "error", "Bearer private"]);
    for (const bad of ["", eu, "http://127.0.0.1@outside.test/v1", base+"?token", base+"#x"]) {
      process.env.LUKAS_LOCAL_BASE_URL = bad;
      await assert.rejects(call());
    }
    equal("No local escape", sent.length, 3);
    process.env.LUKAS_MODEL_PRIVACY = "global";
    checkRoute({provider:"openai",model:"fixture"}, "chat");
  } finally { globalThis.fetch = previousFetch; }
  console.log("OK — " + checks + " Routing-/Kostenpruefungen: Profile, Request-Payloads, Fallback, Sperre, Politur, Buchhaltung, Kontext.");
} finally {
  for (const k of Object.keys(process.env)) if (!(k in savedEnv)) delete process.env[k];
  Object.assign(process.env, savedEnv);
  rmSync(dir, { recursive: true, force: true });
}

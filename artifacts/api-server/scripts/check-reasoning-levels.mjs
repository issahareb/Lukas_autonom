// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Thinking level and model choice in the chat. A level the model does not know makes the provider
 * reject the whole request, so this checks the bodies that really leave the process.
 */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const dir = mkdtempSync(join(process.cwd(), ".reasoning-check-"));
const stub = join(dir, "stub.mjs"), openai = join(dir, "openai.mjs"), entry = join(dir, "entry.mjs");
const core = "../../../lib/lukas-core/src";
writeFileSync(stub, "export const logger = { info(){}, warn(){}, error(){}, debug(){} };");
writeFileSync(openai, `export const openai = { responses: { create: async (body) => { globalThis.sent.push(body); return { id: "r", output: [], output_text: "ok", usage: {} }; } } };`);
writeFileSync(entry, [
  `export * from "${core}/model/reasoning.ts";`,
  `export { callLukasModel, requestEffort } from "${core}/model/model-client.ts";`,
  `export { chosenRoute } from "${core}/model/model-router.ts";`,
  `export { modelCatalog } from "../src/lib/model-catalog.ts";`,
].join("\n"));
for (const name of Object.keys(process.env)) {
  if (/^LUKAS_|_API_KEY$|^OPENROUTER|^AI_INTEGRATIONS/.test(name)) delete process.env[name];
}
Object.assign(process.env, {
  AI_INTEGRATIONS_OPENAI_API_KEY: "x", ANTHROPIC_API_KEY: "x", GEMINI_API_KEY: "x", OPENROUTER_API_KEY: "x",
  DATABASE_URL: "postgres://unused:unused@127.0.0.1:1/unused",
});
globalThis.sent = [];
const yes = { supported: true }, no = { supported: false };
const lists = {
  "api.openai.com": { data: [{ id: "gpt-6-luna" }, { id: "gpt-4.1" }] },
  "api.anthropic.com": { data: [
    { id: "claude-new", display_name: "Claude New", capabilities: { thinking: { types: { adaptive: yes } }, effort: { supported: true, low: yes, medium: yes, high: yes, xhigh: yes, max: yes } } },
    { id: "claude-middle", capabilities: { thinking: { types: { adaptive: yes } }, effort: { supported: true, low: yes, medium: yes, high: yes, xhigh: no, max: yes } } },
    { id: "claude-old", capabilities: { thinking: { types: { adaptive: no } }, effort: { supported: false } } },
  ] },
  "generativelanguage.googleapis.com": { models: [{ name: "models/gemini-3.8-flash", supportedGenerationMethods: ["generateContent"] }] },
  "openrouter.ai": { data: [
    { id: "a/three", name: "Three", supported_parameters: ["tools", "reasoning"], reasoning: { supported_efforts: ["max", "high", "low", "none"] } },
    { id: "a/any", supported_parameters: ["tools"], reasoning: { supported_efforts: null } },
    { id: "a/plain", supported_parameters: ["temperature"] },
  ] },
};
globalThis.fetch = async (url, init) => {
  const host = new URL(url).host;
  if (!init?.body) return Response.json(lists[host]);
  globalThis.sent.push(JSON.parse(init.body));
  return Response.json(host === "api.anthropic.com"
    ? { content: [{ type: "text", text: "ok" }], stop_reason: "end_turn", usage: {} }
    : { choices: [{ message: { content: "ok" }, finish_reason: "stop" }], usage: {} });
};

try {
  await build({
    entryPoints: [entry], outfile: join(dir, "test.mjs"), bundle: true, format: "esm", platform: "node", logLevel: "silent",
    external: ["pg", "pg-native"], banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
    plugins: [{ name: "stubs", setup(b) {
      b.onResolve({ filter: /(^|\/)logger(\.ts)?$/ }, () => ({ path: stub }));
      b.onResolve({ filter: /^@workspace\/integrations-openai-ai$/ }, () => ({ path: openai }));
    } }],
  });
  const m = await import(pathToFileURL(join(dir, "test.mjs")));

  // The dashboard offers exactly what each provider reports.
  const catalog = await m.modelCatalog(true);
  const model = (provider, id) => catalog.find(entry => entry.id === provider).modelle.find(entry => entry.id === id);
  const all = ["low", "medium", "high", "xhigh", "max"];
  assert.deepEqual(model("anthropic", "claude-new").denken, all);
  assert.deepEqual(model("anthropic", "claude-middle").denken, ["low", "medium", "high", "max"]);
  assert.equal(model("anthropic", "claude-old").denken, undefined, "no level, nothing to choose");
  assert.deepEqual(model("local", "a/three").denken, ["low", "high", "max"]);
  assert.deepEqual(model("local", "a/any").denken, all, "null: OpenRouter accepts every level");
  assert.equal(model("local", "a/plain").ohneWerkzeuge, true);
  assert.equal(model("local", "a/three").ohneWerkzeuge, undefined);
  assert.deepEqual(model("google", "gemini-3.8-flash").denken, ["low", "medium", "high"]);
  assert.equal(model("openai", "gpt-4.1").denken, undefined);

  // OpenAI publishes no levels in its list. These follow its documentation.
  const named = (id) => m.reasoningLevels({ provider: "openai", model: id }).efforts.join(" ");
  for (const [id, expected] of Object.entries({
    "gpt-6.3-astra": all.join(" "), "gpt-6-luna": all.join(" "), "gpt-5.6-terra": all.join(" "), "gpt-5.5": "low medium high xhigh",
    "gpt-5.5-pro": "medium high xhigh", "gpt-5.1": "low medium high", "gpt-5-mini": "low medium high", "gpt-4o": "", "gpt-5.2-chat-latest": "",
    "gpt-6.2-cyber": "", "o3": "low medium high",
  })) assert.equal(named(id), expected, id);

  // Never above the wish; if everything is above it, the lowest level.
  assert.equal(m.fitEffort("max", ["low", "high"]), "high");
  assert.equal(m.fitEffort("medium", ["low", "high", "max"]), "low");
  assert.equal(m.fitEffort("low", ["medium", "high"]), "medium");
  assert.equal(m.fitEffort("high", []), undefined);
  assert.equal(m.fitEffort("nonsense", ["low"]), undefined);

  const send = async (spec, profile, options) => {
    globalThis.sent.length = 0;
    await m.callLukasModel({ quelle: "chat", route: m.chosenRoute(spec, profile), messages: [{ role: "user", content: "Hi" }], allowFallback: false, ...options });
    assert.equal(globalThis.sent.length, 1, spec);
    return globalThis.sent[0];
  };
  const auto = { adaptiveEffort: true };

  // By hand.
  assert.deepEqual((await send("openai:gpt-6-luna", "fast", { fixedEffort: "max" })).reasoning, { effort: "max" });
  let body = await send("anthropic:claude-new", "fast", { fixedEffort: "xhigh" });
  assert.deepEqual([body.output_config, body.thinking], [{ effort: "xhigh" }, { type: "adaptive", display: "summarized" }]);
  assert.ok(body.max_tokens >= 32000, "deep thinking needs room even for a short question");
  assert.deepEqual((await send("anthropic:claude-middle", "code", { fixedEffort: "xhigh" })).output_config, { effort: "high" });
  body = await send("anthropic:claude-old", "code", { fixedEffort: "max" });
  assert.equal(body.output_config, undefined);
  assert.equal(body.thinking, undefined);
  assert.equal((await send("google:gemini-3.8-flash", "general", { fixedEffort: "max" })).reasoning_effort, "high");
  assert.deepEqual((await send("local:a/three", "general", { fixedEffort: "low" })).reasoning, { effort: "low" });
  assert.equal((await send("local:a/plain", "general", { fixedEffort: "low" })).reasoning, undefined);
  assert.equal((await send("openai:gpt-4.1", "general", { fixedEffort: "high" })).reasoning, undefined);

  // Automatic: the task decides, repeated failures raise the level.
  for (const [profile, expected] of [["fast", "low"], ["general", "medium"], ["reasoning", "high"], ["code", "high"]]) {
    assert.deepEqual((await send("anthropic:claude-new", profile, auto)).output_config, { effort: expected }, profile);
  }
  assert.deepEqual((await send("anthropic:claude-new", "fast", { ...auto, effort: "high" })).output_config, { effort: "high" });
  assert.deepEqual((await send("openai:gpt-6-luna", "fast", auto)).reasoning, { effort: "low" });
  assert.deepEqual((await send("openai:gpt-6-luna", "code", auto)).reasoning, { effort: "medium" });
  assert.deepEqual((await send("openai:gpt-5.5-pro", "fast", auto)).reasoning, { effort: "medium" }, "the pro model rejects low");

  // Everything outside the chat keeps its previous request.
  body = await send("anthropic:claude-new", "code", {});
  assert.deepEqual([body.output_config, body.thinking], [undefined, undefined]);
  assert.equal((await send("google:gemini-3.8-flash", "code", {})).reasoning_effort, undefined);
  assert.equal((await send("local:a/three", "code", {})).reasoning, undefined);

  // The display reports the level that is sent.
  assert.equal(m.requestEffort({ route: m.chosenRoute("anthropic:claude-middle", "code"), fixedEffort: "xhigh" }), "high");
  console.log("Thinking levels: catalogue, limits and requests of all four providers correct");
} finally {
  rmSync(dir, { recursive: true, force: true });
}

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/* The web search of the model provider: what leaves the process, what Lukas reads and what it costs. */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const dir = mkdtempSync(join(process.cwd(), ".provider-search-check-"));
const stub = join(dir, "stub.mjs"), openai = join(dir, "openai.mjs"), entry = join(dir, "entry.mjs");
const core = "../../../lib/lukas-core/src";
writeFileSync(stub, "export const logger = { info(){}, warn(){}, error(){}, debug(){} };");
writeFileSync(openai, "export const openai = { responses: { create: async (body) => { globalThis.sent.push(body); return globalThis.answer(body); } } };");
writeFileSync(entry, [
  'export { providerSearch } from "../src/lib/provider-search.ts";',
  'export { webSearch } from "../src/lib/web-search.ts";',
  `export { callLukasModel, readWebSearch } from "${core}/model/model-client.ts";`,
  `export { chosenRoute } from "${core}/model/model-router.ts";`,
  `export { withAttemptObserver } from "${core}/usage/job.ts";`,
].join("\n"));
for (const name of Object.keys(process.env)) if (/^LUKAS_|_API_KEY$|^OPENROUTER|^AI_INTEGRATIONS/.test(name)) delete process.env[name];
Object.assign(process.env, { AI_INTEGRATIONS_OPENAI_API_KEY: "x", DATABASE_URL: "postgres://unused:unused@127.0.0.1:1/unused" });

const text = "**L.U.K.A.S.** ist ein KI-Agent von Issa Hareb. (hareb.digital)\nQuelltext auf GitHub. (github.com)";
const usage = { input_tokens: 20_000, output_tokens: 400, total_tokens: 20_400 };
const good = () => ({
  id: "r", model: "gpt-6-luna", status: "completed", output_text: text, usage,
  output: [
    { type: "web_search_call", status: "completed", action: { type: "search", queries: ["lukas"], sources: [{ type: "url", url: "https://hareb.digital/lukas/" }, { type: "url", url: "https://example.org/read" }, { url: "javascript:alert(1)" }] } },
    { type: "web_search_call", status: "completed", action: { type: "open_page", url: "https://hareb.digital/lukas/" } },
    { type: "message", content: [{ type: "output_text", text, annotations: [
      { type: "url_citation", start_index: 48, end_index: 63, url: "https://hareb.digital/lukas/", title: "LUKAS" },
      { type: "url_citation", start_index: text.length - 12, end_index: text.length, url: "https://github.com/issahareb/Lukas_autonom", title: "GitHub" },
    ] }] },
  ],
});
let reached = 0;
globalThis.sent = [];
globalThis.answer = good;
globalThis.fetch = async () => { reached++; return new Response("", { status: 202 }); };

try {
  await build({
    entryPoints: [entry], outfile: join(dir, "test.mjs"), bundle: true, format: "esm", platform: "node", logLevel: "silent",
    external: ["pg", "pg-native"], banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
    plugins: [{ name: "stubs", setup(b) {
      b.onResolve({ filter: /(^|\/)logger(\.ts)?$/ }, () => ({ path: stub }));
      b.onResolve({ filter: /^@workspace\/integrations-openai-ai/ }, () => ({ path: openai }));
    } }],
  });
  const m = await import(pathToFileURL(join(dir, "test.mjs")));
  const search = (signal) => m.webSearch("L.U.K.A.S. Issa Hareb", page => seen.push(page), { provider: m.providerSearch, signal });
  let seen = [];

  // The request: the provider's search and nothing else, forced and bounded.
  const calls = [];
  const found = await m.withAttemptObserver(call => calls.push(call), () => search());
  const body = globalThis.sent[0];
  assert.equal(body.model, "gpt-6-luna", "the cheapest model reads the hits");
  assert.deepEqual(body.tools, [{ type: "web_search", search_context_size: "medium" }]);
  assert.equal(body.tool_choice, "required");
  assert.equal(body.max_tool_calls, 3);
  assert.deepEqual(body.include, ["web_search_call.action.sources"]);
  assert.deepEqual(body.reasoning, { effort: "low" });
  assert.equal(reached, 0, "no public search page is asked");

  // What Lukas reads: the summary, then every page once, the cited ones first with their words.
  assert.match(found, /KI-Agent von Issa Hareb/);
  assert.deepEqual(seen, ["https://hareb.digital/lukas/", "https://github.com/issahareb/Lukas_autonom", "https://example.org/read"].map(url => ({ kind: "listing", url })));
  assert.match(found, /1\. LUKAS\n {3}https:\/\/hareb\.digital\/lukas\/\n {3}\*\*L\.U\.K\.A\.S\.\*\* ist ein KI-Agent/);
  assert.doesNotMatch(found, /javascript/);

  // The fee is booked with the tokens: 20,000 × 0.1 + 400 × 0.5 USD per million, plus one search.
  assert.equal(calls.length, 1);
  assert.ok(Math.abs(calls[0].costUsd - 0.0122) < 1e-9, `booked ${calls[0].costUsd}`);
  assert.equal(m.readWebSearch(good().output).searches, 1, "opening a page is no second search");

  // A refusal, a silent provider or an answer without a source is no dead end.
  for (const answer of [() => { throw Object.assign(Error("no access"), { status: 403 }); }, () => ({ ...good(), output: [] })]) {
    globalThis.answer = answer; reached = 0;
    assert.match(await search(), /keine Suchergebnisse verifiziert/);
    assert.ok(reached > 0, "the free ways follow");
  }

  // Stopped by the person: nothing else starts.
  const stop = new AbortController();
  globalThis.answer = () => { stop.abort(); throw Object.assign(Error("aborted"), { name: "AbortError" }); };
  reached = 0;
  await assert.rejects(search(stop.signal));
  assert.equal(reached, 0);

  // Switched off, or bound to an account that cannot hold the fee: not even asked.
  globalThis.answer = good; globalThis.sent = [];
  for (const [name, value] of [["LUKAS_PROVIDER_SEARCH", "off"], ["LUKAS_SPEND_ACCOUNT", "a"]]) {
    process.env[name] = value;
    assert.equal(await m.providerSearch("test"), undefined);
    delete process.env[name];
  }
  assert.equal(globalThis.sent.length, 0);
  // Never on another provider and never beside Lukas' own tools.
  const messages = [{ role: "user", content: "x" }];
  await assert.rejects(m.callLukasModel({ route: m.chosenRoute("anthropic:claude-opus-5-6", "general"), messages, webSearch: true }));
  await assert.rejects(m.callLukasModel({ route: m.chosenRoute("openai:gpt-6-luna", "fast"), messages, webSearch: true, tools: [{ type: "function", function: { name: "x", parameters: {} } }] }));
  assert.equal(globalThis.sent.length, 0);
  console.log("Provider web search: request, sources, fee and fallback PASS");
} finally {
  rmSync(dir, { recursive: true, force: true });
}

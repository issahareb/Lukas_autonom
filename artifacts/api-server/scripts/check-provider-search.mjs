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
  'export { searchProviders } from "../src/lib/provider-search.ts";',
  'export { webSearch } from "../src/lib/web-search.ts";',
  'export { forgetSearches } from "../src/lib/search-choice.ts";',
  `export { callLukasModel, readClaudeSearch, readWebSearch } from "${core}/model/model-client.ts";`,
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
// Who refused rests for a while. "later()" lets that time pass.
const clock = Date.now;
let ahead = 0;
Date.now = () => clock() + ahead;
const later = () => { ahead += 3_700_000; };
globalThis.sent = [];
globalThis.answer = good;
globalThis.fetch = async () => { reached++; return new Response("", { status: 202 }); };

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
  // A question about places: the providers suit it best. How the choice is made is checked in check-web-search-paths.mjs.
  const search = (signal) => { m.forgetSearches(); return again(signal); };
  const again = (signal) => m.webSearch("L.U.K.A.S. Issa Hareb", page => seen.push(page), { kind: "places", providers: m.searchProviders(), signal });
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

  assert.match(found, /über OpenAI|by OpenAI/);

  // Nobody needs OpenAI: with a Claude key alone Claude searches, on its cheapest model.
  delete process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
  process.env.ANTHROPIC_API_KEY = "y";
  const page = (url, title) => ({ type: "web_search_result", url, title, encrypted_content: "x" });
  const claude = {
    id: "m", model: "claude-haiku-5-5", stop_reason: "end_turn",
    usage: { input_tokens: 20_000, output_tokens: 400, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, server_tool_use: { web_search_requests: 2 } },
    content: [
      { type: "server_tool_use", id: "s1", name: "web_search", input: { query: "lukas" } },
      { type: "web_search_tool_result", tool_use_id: "s1", content: [page("https://example.org/read", "Gelesen"), page("https://hareb.digital/lukas/", "LUKAS"), page("javascript:alert(1)", "x")] },
      { type: "server_tool_use", id: "s2", name: "web_search", input: { query: "lukas agent" } },
      { type: "web_search_tool_result", tool_use_id: "s2", content: { type: "web_search_tool_result_error", error_code: "unavailable" } },
      { type: "text", text: "L.U.K.A.S. ist " },
      { type: "text", text: "ein KI-Agent von Issa Hareb.", citations: [{ type: "web_search_result_location", url: "https://hareb.digital/lukas/", title: "LUKAS", encrypted_index: "x", cited_text: "Der KI-Agent aus Essen" }] },
    ],
  };
  const pages = globalThis.fetch, asked = [];
  let reply = () => new Response(JSON.stringify(claude), { status: 200, headers: { "content-type": "application/json" } });
  globalThis.fetch = async (url, init) => String(url).startsWith("https://api.anthropic.com/") ? (asked.push(JSON.parse(init.body)), reply()) : pages(url, init);
  seen = []; calls.length = 0; globalThis.sent = [];
  const byClaude = await m.withAttemptObserver(call => calls.push(call), () => search());
  assert.equal(globalThis.sent.length, 0);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].model, "claude-haiku-5-5");
  assert.deepEqual(asked[0].tools, [{ type: "web_search_20250305", name: "web_search", max_uses: 3 }]);
  assert.equal(asked[0].tool_choice, undefined, "newer Claude models refuse a forced tool");
  assert.match(byClaude, /Claude/);
  assert.match(byClaude, /L\.U\.K\.A\.S\. ist ein KI-Agent von Issa Hareb/);
  assert.match(byClaude, /1\. LUKAS\n {3}https:\/\/hareb\.digital\/lukas\/\n {3}Der KI-Agent aus Essen/);
  assert.deepEqual(seen.map(s => s.url), ["https://hareb.digital/lukas/", "https://example.org/read"]);
  // The same tokens as above, and two searches.
  assert.ok(Math.abs(calls[0].costUsd - 0.0222) < 1e-9, `booked ${calls[0].costUsd}`);
  assert.deepEqual(m.readClaudeSearch({}), { searches: 0, sources: [] });

  // With both keys OpenAI is asked first and Claude helps out.
  process.env.AI_INTEGRATIONS_OPENAI_API_KEY = "x";
  globalThis.answer = () => { throw Object.assign(Error("no balance"), { status: 429 }); };
  asked.length = 0; globalThis.sent = [];
  assert.match(await search(), /Claude/);
  assert.ok(globalThis.sent.length >= 1 && asked.length === 1);
  // The full account is left alone for a minute, then it is asked again.
  asked.length = 0; globalThis.sent = [];
  assert.match(await again(), /Claude/);
  assert.deepEqual([globalThis.sent.length, asked.length], [0, 1]);
  later();
  assert.match(await search(), /Claude/);
  assert.equal(globalThis.sent.length, 1);
  later();
  // Sent, but no answer: it may be billed. Claude is not paid on top of that.
  globalThis.answer = () => { throw Object.assign(Error("Request timed out."), { name: "APIConnectionTimeoutError" }); };
  asked.length = 0; globalThis.sent = [];
  assert.match(await search(), /keine Suchergebnisse verifiziert/);
  assert.deepEqual([globalThis.sent.length, asked.length], [1, 0]);
  globalThis.answer = () => { throw Object.assign(Error("no balance"), { status: 429 }); };
  // Switched off by the organization: the free ways follow.
  reply = () => new Response('{"error":{"message":"web search is not enabled"}}', { status: 400 });
  reached = 0;
  assert.match(await search(), /keine Suchergebnisse verifiziert/);
  assert.ok(reached > 0);
  delete process.env.ANTHROPIC_API_KEY;
  globalThis.fetch = pages;

  // A refusal, a silent provider or an answer without a source is no dead end.
  for (const answer of [() => { throw Object.assign(Error("no access"), { status: 403 }); }, () => ({ ...good(), output: [] })]) {
    globalThis.answer = answer; reached = 0; later();
    assert.match(await search(), /keine Suchergebnisse verifiziert/);
    assert.ok(reached > 0, "the free ways follow");
  }

  // Stopped by the person: nothing else starts.
  const stop = new AbortController();
  later();
  globalThis.answer = () => { stop.abort(); throw Object.assign(Error("aborted"), { name: "AbortError" }); };
  reached = 0;
  await assert.rejects(search(stop.signal));
  assert.equal(reached, 0);

  // Switched off, or bound to an account that cannot hold the fee: not even asked.
  globalThis.answer = good; globalThis.sent = [];
  for (const [name, value] of [["LUKAS_PROVIDER_SEARCH", "off"], ["LUKAS_SPEND_ACCOUNT", "a"]]) {
    process.env[name] = value;
    assert.deepEqual(m.searchProviders(), []);
    delete process.env[name];
  }
  assert.equal(globalThis.sent.length, 0);
  // Never on another provider and never beside Lukas' own tools.
  const messages = [{ role: "user", content: "x" }];
  await assert.rejects(m.callLukasModel({ route: m.chosenRoute("google:gemini-x", "general"), messages, webSearch: true }));
  await assert.rejects(m.callLukasModel({ route: m.chosenRoute("openai:gpt-6-luna", "fast"), messages, webSearch: true, tools: [{ type: "function", function: { name: "x", parameters: {} } }] }));
  assert.equal(globalThis.sent.length, 0);
  console.log("Provider web search: request, sources, fee and fallback PASS");
} finally {
  rmSync(dir, { recursive: true, force: true });
}

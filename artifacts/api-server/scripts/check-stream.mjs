// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Chat stream: response text tokens for tokens, thought path, tool calls from pieces. It is
 * expensive if the streamed path gives a different result than the single call (tool arguments
 * tickled, consumption lost), if a proxy without streaming paralyzes the chat, or if an error in the
 * ad costs the model call.
 */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const dir = mkdtempSync(join(process.cwd(), ".strom-check-"));
const mock = join(dir, "attrappe.mjs");
writeFileSync(mock, `
globalThis.__oa = { anfragen: [], modus: "strom" };
export const openai = { responses: { create: async (req) => {
  globalThis.__oa.anfragen.push(req);
  const fertig = { id: "resp_1", model: req.model, status: "completed", usage: { input_tokens: 10, output_tokens: 5 },
    output: [{ type: "reasoning" }, { type: "message", content: [{ type: "output_text", text: "Hallo Welt" }] }] };
  if (!req.stream) return { ...fertig, output_text: "Hallo Welt" };
  if (globalThis.__oa.modus === "kaputt") throw new Error("stream not supported by proxy");
  if (globalThis.__oa.modus === "verifiziert" && req.reasoning?.summary) throw new Error("Your organization must be verified to generate reasoning summaries");
  return (async function* () {
    yield { type: "response.reasoning_summary_text.delta", delta: "Ich ueberlege" };
    yield { type: "response.reasoning_summary_part.done" };
    yield { type: "response.output_text.delta", delta: "Hallo " };
    yield { type: "response.output_text.delta", delta: "Welt" };
    yield { type: "response.completed", response: fertig };
  })();
} } };
export const logger = { info() {}, warn() {}, error() {}, debug() {} };
`);
const entry = join(dir, "entry.mjs");
writeFileSync(entry, [
  'export * from "../src/lib/ai/model-client.ts";',
  'export * from "../../../lib/lukas-core/src/model/stream.ts";',
].join("\n"));
await build({
  entryPoints: [entry], bundle: true, format: "esm", platform: "node", outfile: join(dir, "t.mjs"),
  alias: { "@workspace/integrations-openai-ai/fetch": new URL("../../../lib/integrations-openai-ai/src/fetch.ts", import.meta.url).pathname, "@workspace/integrations-openai-ai": mock },
  plugins: [{ name: "a", setup(b) { b.onResolve({ filter: /(^|\/)logger$/ }, () => ({ path: mock })); } }],
  logLevel: "silent",
});
const m = await import(pathToFileURL(join(dir, "t.mjs")));
rmSync(dir, { recursive: true, force: true });

let checks = 0;
const equal = (n, a, e) => { assert.deepEqual(a, e, n); checks++; };
const ok = (n, v) => { assert.ok(v, n); checks++; };
const collect = () => { const d = []; return { d, on: (x) => d.push(x), text: () => d.filter((x) => x.art === "text").map((x) => x.text).join(""), denken: () => d.filter((x) => x.art === "denken").map((x) => x.text).join("") }; };
const sse = (parts) => new Response(new ReadableStream({ start(c) { const e = new TextEncoder(); for (const t of parts) c.enqueue(e.encode(t)); c.close(); } }), { headers: { "content-type": "text/event-stream" } });
const route = (provider, model = "m") => ({ provider, model, profile: "general", reason: "Test" });
const tools = [{ type: "function", function: { name: "web_search", description: "s", parameters: { type: "object", properties: {} } } }];

// --- SSE readers: rows on packet limits, comments, event:-lines ---
const ev = [];
for await (const e of m.sseEreignisse(sse(["event: a\nda", "ta: {\"x\":1}\n\n: ping\n\n", "data: [DONE]\n\n"]).body)) ev.push(e);
equal("SSE ueber Paketgrenzen", ev, [{ event: "a", data: '{"x":1}' }, { event: undefined, data: "[DONE]" }]);

// --- OpenAI Responses-Stream ---
const s1 = collect();
const r1 = await m.callLukasModel({ route: { ...route("openai", "gpt-6.3-sol"), profile: "reasoning" }, messages: [{ role: "user", content: "Hi" }], onDelta: s1.on });
equal("OpenAI: Text gestreamt", s1.text(), "Hallo Welt");
equal("OpenAI: Denkweg gestreamt", s1.denken(), "Ich ueberlege\n\n");
equal("OpenAI: Endtext wie Einzelaufruf", r1.content, "Hallo Welt");
ok("OpenAI: Summary requested", globalThis.__oa.anfragen.at(-1).reasoning?.summary === "auto" || !globalThis.__oa.anfragen.at(-1).reasoning);
await m.callLukasModel({ route: route("openai", "gpt-6.3-terra"), messages: [{ role: "user", content: "Hi" }] });
equal("OpenAI ohne onDelta: kein Stream", globalThis.__oa.anfragen.at(-1).stream, undefined);
globalThis.__oa.modus = "kaputt";
const s2 = collect();
const r2 = await m.callLukasModel({ route: route("openai", "gpt-6.3-terra"), messages: [{ role: "user", content: "Hi" }], onDelta: s2.on });
equal("Proxy ohne Stream: Einzelaufruf liefert trotzdem", r2.content, "Hallo Welt");
globalThis.__oa.modus = "verifiziert";
const before = globalThis.__oa.anfragen.length;
const r3 = await m.callLukasModel({ route: { ...route("openai", "gpt-6.3-sol"), profile: "reasoning" }, messages: [{ role: "user", content: "Hi" }], onDelta: () => {} });
equal("Ohne Verifizierung: weiter ohne Denk-Zusammenfassung", r3.content, "Hallo Welt");
ok("...and streamed", globalThis.__oa.anfragen.slice(before).some((a) => a.stream && !a.reasoning?.summary));
globalThis.__oa.modus = "strom";
const r4 = await m.callLukasModel({ route: route("openai", "gpt-6.3-terra"), messages: [{ role: "user", content: "Hi" }], onDelta: () => { throw new Error("Anzeige kaputt"); } });
equal("Fehler in der Anzeige kostet den Aufruf nicht", r4.content, "Hallo Welt");

// --- OpenRouter / lokal: chat/completions-Stream ---
process.env.OPENROUTER_API_KEY = "or-test";
const realFetch = globalThis.fetch;
let lastEnquiry;
globalThis.fetch = async (url, init) => {
  lastEnquiry = { url: String(url), body: JSON.parse(init.body) };
  if (!lastEnquiry.body.stream) return new Response(JSON.stringify({ choices: [{ message: { content: "einzeln" }, finish_reason: "stop" }] }), { status: 200 });
  const c = (o) => `data: ${JSON.stringify(o)}\n\n`;
  return sse([
    c({ id: "gen-1", model: "x", choices: [{ delta: { reasoning: "Denke…", reasoning_details: [{ type: "reasoning.text", text: "Den", index: 0 }] } }] }),
    c({ choices: [{ delta: { reasoning_details: [{ type: "reasoning.text", text: "ke…", index: 0, signature: "sig" }] } }] }),
    c({ choices: [{ delta: { content: "Ich such" } }] }),
    c({ choices: [{ delta: { content: "e.", tool_calls: [{ index: 0, id: "call_1", function: { name: "web_", arguments: '{"q":' } }] } }] }),
    c({ choices: [{ delta: { tool_calls: [{ index: 0, function: { name: "search", arguments: '"lukas"}' } }] }, finish_reason: "tool_calls" }] }),
    c({ choices: [], usage: { prompt_tokens: 20, completion_tokens: 7, cost: 0.001 } }),
    "data: [DONE]\n\n",
  ]);
};
const s5 = collect();
const r5 = await m.callLukasModel({ route: route("local", "moonshotai/kimi-k3"), messages: [{ role: "user", content: "Hi" }], tools, onDelta: s5.on });
ok("Local: stream + include_usage requested", lastEnquiry.body.stream === true && lastEnquiry.body.stream_options?.include_usage === true);
equal("Lokal: Text gestreamt", s5.text(), "Ich suche.");
equal("Lokal: Denkweg gestreamt", s5.denken(), "Denke…");
equal("Lokal: Werkzeug aus Stuecken", r5.toolCalls, [{ id: "call_1", name: "web_search", arguments: '{"q":"lukas"}' }]);
equal("Lokal: reasoning_details zusammengefuegt", r5.reasoningDetails, [{ type: "reasoning.text", text: "Denke…", index: 0, signature: "sig" }]);
equal("Lokal: Kosten aus Stream-Verbrauch", r5.kostenUsd, 0.001);
await m.callLukasModel({ route: route("local", "moonshotai/kimi-k3"), messages: [{ role: "user", content: "Hi" }] });
equal("Lokal ohne onDelta: kein Stream", lastEnquiry.body.stream, false);

// --- Anthropic ---
process.env.ANTHROPIC_API_KEY = "ant-test";
globalThis.fetch = async (url, init) => {
  lastEnquiry = { url: String(url), body: JSON.parse(init.body) };
  const e = (typeValue, o) => `event: ${typeValue}\ndata: ${JSON.stringify({ type: typeValue, ...o })}\n\n`;
  return sse([
    e("message_start", { message: { id: "msg_1", model: "claude-sonnet-5-5", usage: { input_tokens: 30, cache_read_input_tokens: 4 } } }),
    e("content_block_start", { index: 0, content_block: { type: "text", text: "" } }),
    e("content_block_delta", { index: 0, delta: { type: "text_delta", text: "Moment" } }),
    e("content_block_stop", { index: 0 }),
    e("content_block_start", { index: 1, content_block: { type: "tool_use", id: "tu_1", name: "web_search", input: {} } }),
    e("content_block_delta", { index: 1, delta: { type: "input_json_delta", partial_json: '{"q":"wet' } }),
    e("content_block_delta", { index: 1, delta: { type: "input_json_delta", partial_json: 'ter"}' } }),
    e("content_block_stop", { index: 1 }),
    e("message_delta", { delta: { stop_reason: "tool_use" }, usage: { output_tokens: 12 } }),
    e("message_stop", {}),
  ]);
};
const s6 = collect();
const r6 = await m.callLukasModel({ route: route("anthropic", "claude-sonnet-5-5"), messages: [{ role: "user", content: "Hi" }], tools, onDelta: s6.on });
ok("Anthropic: Stream Requested", lastEnquiry.body.stream === true);
equal("Anthropic: Text gestreamt", s6.text(), "Moment");
equal("Anthropic: Werkzeug mit Argumenten", r6.toolCalls, [{ id: "tu_1", name: "web_search", arguments: '{"q":"wetter"}' }]);
equal("Anthropic: Abschlussgrund", r6.finishReason, "tool_calls");
ok("Anthropic: Consumption from Start and End", r6.usage?.rein > 0 && r6.usage?.raus === 12);

// --- Google: 400 on stream -> Single call ---
process.env.GEMINI_API_KEY = "g-test";
const googleEnquiries = [];
globalThis.fetch = async (url, init) => {
  const body = JSON.parse(init.body);
  googleEnquiries.push(body);
  if (body.stream) return new Response("stream_options unbekannt", { status: 400 });
  return new Response(JSON.stringify({ choices: [{ message: { content: "von Gemini" }, finish_reason: "stop" }] }), { status: 200 });
};
const r7 = await m.callLukasModel({ route: route("google", "gemini-3.1-pro"), messages: [{ role: "user", content: "Hi" }], onDelta: () => {} });
equal("Google: ohne Stream-Unterstuetzung trotzdem Antwort", r7.content, "von Gemini");
equal("Google: genau ein Einzel-Nachversuch", googleEnquiries.map((b) => b.stream), [true, false]);

globalThis.fetch = realFetch;
console.log(`OK — ${checks} Stream-Pruefungen: OpenAI, OpenRouter/lokal, Anthropic, Google, Rueckfall ohne Stream, Denkweg.`);

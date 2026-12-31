// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Cut-off responses: if a model hits the output limit, the call is repeated ONCE with a larger limit
 * (local server and OpenAI responses).
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:http";
import assert from "node:assert/strict";

const dir = mkdtempSync(join(process.cwd(), ".nachschlag-check-"));
const out = join(dir, "client.mjs");
const mock = join(dir, "attrappe.mjs");
writeFileSync(mock, `
globalThis.__oa = [];
export const openai = { responses: { create: async (req) => {
  globalThis.__oa.push(req);
  if (globalThis.__queue) return globalThis.__queue.shift();
  if (globalThis.__oa.length === 1) return { output: [], output_text: "", status: "incomplete", incomplete_details: { reason: "max_output_tokens" } };
  return { output: [], output_text: "fertig", status: "completed" };
} } };
export const logger = { info() {}, warn() {}, error() {} };
`);
await build({
  entryPoints: ["src/lib/ai/model-client.ts"], bundle: true, format: "esm", platform: "node", outfile: out,
  alias: { "@workspace/integrations-openai-ai/fetch": new URL("../../../lib/integrations-openai-ai/src/fetch.ts", import.meta.url).pathname, "@workspace/integrations-openai-ai": mock },
  plugins: [{ name: "attrappen", setup(b) { b.onResolve({ filter: /(^|\/)logger$/ }, () => ({ path: mock })); } }],
  logLevel: "silent",
});

const enquiries = [];
let answers = [];
const server = createServer((req, res) => {
  let body = ""; req.on("data", (c) => (body += c));
  req.on("end", () => {
    enquiries.push(JSON.parse(body || "{}"));
    const [content, finish] = answers.shift() ?? ["?", "stop"];
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content }, finish_reason: finish }] }));
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
process.env.LUKAS_LOCAL_BASE_URL = `http://127.0.0.1:${server.address().port}/v1`;
const { callLukasModel, istAbgeschnitten: isTruncated, nachschlagGrenze: extensionLimit } = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });
const local = { provider: "local", model: "m", profile: "general", reason: "Test" };
const msg = [{ role: "user", content: "Schreib eine lange Datei" }];

try {
  // Hilfsfunktionen
  assert.equal(isTruncated({ finishReason: "length" }), true);
  assert.equal(isTruncated({ finishReason: "max_tokens" }), true);
  assert.equal(isTruncated({ finishReason: "incomplete" }), false);
  assert.equal(isTruncated({ finishReason: "stop" }), false);
  assert.equal(isTruncated({ finishReason: "tool_calls" }), false);
  assert.equal(extensionLimit(4096), 32000);
  assert.equal(extensionLimit(16384), 64000);
  process.env.LUKAS_MAX_OUTPUT_TOKENS_NACHSCHLAG = "40000";
  assert.equal(extensionLimit(16384), 40000);
  delete process.env.LUKAS_MAX_OUTPUT_TOKENS_NACHSCHLAG;

  // Local: cut off -> exactly one lookup with a larger border
  answers = [["halb", "length"], ["ganz", "stop"]];
  let r = await callLukasModel({ route: local, messages: msg });
  assert.equal(r.content, "ganz");
  assert.equal(enquiries.length, 2);
  assert.equal(enquiries[0].max_tokens, 16384);
  assert.equal(enquiries[1].max_tokens, 64000);

  // Also cut off the lookup: no third attempt
  enquiries.length = 0; answers = [["a", "length"], ["b", "length"]];
  r = await callLukasModel({ route: local, messages: msg });
  assert.equal(enquiries.length, 2);
  assert.equal(r.content, "b");

  // Own limit of the caller: no look-up
  enquiries.length = 0; answers = [["kurz", "length"]];
  r = await callLukasModel({ route: local, messages: msg, maxTokens: 50 });
  assert.equal(enquiries.length, 1);
  assert.equal(enquiries[0].max_tokens, 50);

  // Normally finished: an appeal
  enquiries.length = 0; answers = [["ok", "stop"]];
  await callLukasModel({ route: local, messages: msg });
  assert.equal(enquiries.length, 1);

  // OpenAI responses: blank + incomplete(max_output_tokens) -> lookup instead of error
  r = await callLukasModel({ route: { provider: "openai", model: "gpt-6-luna", profile: "general", reason: "Test" }, messages: msg });
  assert.equal(r.content, "fertig");
  assert.equal(globalThis.__oa.length, 2);
  assert.equal(globalThis.__oa[0].max_output_tokens, 16384);
  assert.equal(globalThis.__oa[1].max_output_tokens, 64000);

  const open = () => callLukasModel({route:{provider:"openai",model:"gpt-6-luna",profile:"general",reason:"Test"},messages:msg});
  const partial = { output: [], output_text: "partial", status: "incomplete", incomplete_details: {reason:"max_output_tokens"} };
  const empty = { ...partial, output_text:"" };
  const tool = { ...partial, output:[{type:"function_call",name:"write",arguments:"{}"}] };
  globalThis.__oa = [];
  globalThis.__queue = [empty, partial];
  assert.equal((await open()).content,"partial");
  assert.equal(globalThis.__oa.length,2);
  globalThis.__oa = [];
  globalThis.__queue = [tool, tool];
  await assert.rejects(open(), /Unvollständiger Werkzeugaufruf/);
  assert.equal(globalThis.__oa.length,2);
  globalThis.__oa = [];
  globalThis.__queue = [{...partial,incomplete_details:{reason:"content_filter"}}];
  assert.equal((await open()).finishReason,"incomplete");
  assert.equal(globalThis.__oa.length,1);
  for (const [key,value] of [["LUKAS_MAX_OUTPUT_TOKENS","512"],["LUKAS_MAX_OUTPUT_TOKENS_GENERAL","512"],["LUKAS_MAX_OUTPUT_TOKENS_NACHSCHLAG","8"],["LUKAS_MAX_OUTPUT_TOKENS_NACHSCHLAG","0"]]) {
    process.env[key]=value;
    globalThis.__oa=[];
    globalThis.__queue=[tool];
    await assert.rejects(open(), /Unvollständiger Werkzeugaufruf/);
    assert.equal(globalThis.__oa.length,1);
    delete process.env[key];
  }
  // Completed without text or tool call: asked again exactly once, history unchanged in front.
  const silent = { output: [{ type: "message", content: [] }], output_text: "", status: "completed" };
  const answered = { output: [], output_text: "Erledigt.", status: "completed" };
  const history = [...msg, { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "lies", arguments: "{}" } }] }, { role: "tool", tool_call_id: "c1", content: "Wartet auf Freigabe" }];
  const luna = { provider: "openai", model: "gpt-6-luna", profile: "fast", reason: "Test" };
  globalThis.__oa = [];
  globalThis.__queue = [silent, answered];
  r = await callLukasModel({ route: luna, messages: history });
  assert.equal(r.content, "Erledigt.");
  assert.equal(globalThis.__oa.length, 2);
  const [first, second] = globalThis.__oa;
  assert.equal(second.max_output_tokens, first.max_output_tokens);
  assert.equal(second.input.length, first.input.length + 1);
  assert.deepEqual(second.input.slice(0, 1), first.input.slice(0, 1));
  assert.match(JSON.stringify(second.input.at(-1)), /war leer/);
  // Twice empty: a clear message without the hint about the output budget, no third request.
  globalThis.__oa = [];
  globalThis.__queue = [silent, silent, answered];
  await assert.rejects(callLukasModel({ route: luna, messages: history }), e => /keine Antwort geliefert/.test(e.message) && !/max_output/.test(e.message));
  assert.equal(globalThis.__oa.length, 2);
  // The second attempt may still ask for a tool.
  globalThis.__oa = [];
  globalThis.__queue = [silent, { output: [{ type: "function_call", call_id: "c2", name: "lies", arguments: "{}" }], output_text: "", status: "completed" }];
  assert.equal((await callLukasModel({ route: luna, messages: history })).toolCalls.length, 1);
  // Compatible servers behave the same; a second empty answer is returned as before.
  enquiries.length = 0; answers = [["", "stop"], ["da", "stop"]];
  assert.equal((await callLukasModel({ route: local, messages: msg })).content, "da");
  assert.equal(enquiries.length, 2);
  enquiries.length = 0; answers = [["", "stop"], ["", "stop"], ["zu viel", "stop"]];
  assert.equal((await callLukasModel({ route: local, messages: msg })).content, "");
  assert.equal(enquiries.length, 2);
  enquiries.length = 0; answers = [["", "content_filter"]];
  await callLukasModel({ route: local, messages: msg });
  assert.equal(enquiries.length, 1);
  console.log("PASS output limits, single retry, empty answers, incomplete tools, content filters and operator caps");
} finally {
  await new Promise((r) => server.close(r));
}

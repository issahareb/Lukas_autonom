// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Abgeschnittene Antworten: stoesst ein Modell an die Ausgabegrenze, wird der
 * Aufruf EINMAL mit groesserer Grenze wiederholt (lokaler Server und
 * OpenAI-Responses). Setzt der Aufrufer selbst eine Grenze, bleibt es dabei.
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:http";
import assert from "node:assert/strict";

const dir = mkdtempSync(join(process.cwd(), ".nachschlag-check-"));
const out = join(dir, "client.mjs");
const attrappe = join(dir, "attrappe.mjs");
writeFileSync(attrappe, `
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
  alias: { "@workspace/integrations-openai-ai": attrappe },
  plugins: [{ name: "attrappen", setup(b) { b.onResolve({ filter: /(^|\/)logger$/ }, () => ({ path: attrappe })); } }],
  logLevel: "silent",
});

const anfragen = [];
let antworten = [];
const server = createServer((req, res) => {
  let body = ""; req.on("data", (c) => (body += c));
  req.on("end", () => {
    anfragen.push(JSON.parse(body || "{}"));
    const [content, finish] = antworten.shift() ?? ["?", "stop"];
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content }, finish_reason: finish }] }));
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
process.env.LUKAS_LOCAL_BASE_URL = `http://127.0.0.1:${server.address().port}/v1`;
const { callLukasModel, istAbgeschnitten, nachschlagGrenze } = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });
const lokal = { provider: "local", model: "m", profile: "general", reason: "Test" };
const msg = [{ role: "user", content: "Schreib eine lange Datei" }];

try {
  // Hilfsfunktionen
  assert.equal(istAbgeschnitten({ finishReason: "length" }), true);
  assert.equal(istAbgeschnitten({ finishReason: "max_tokens" }), true);
  assert.equal(istAbgeschnitten({ finishReason: "incomplete" }), false);
  assert.equal(istAbgeschnitten({ finishReason: "stop" }), false);
  assert.equal(istAbgeschnitten({ finishReason: "tool_calls" }), false);
  assert.equal(nachschlagGrenze(4096), 32000);
  assert.equal(nachschlagGrenze(16384), 64000);
  process.env.LUKAS_MAX_OUTPUT_TOKENS_NACHSCHLAG = "40000";
  assert.equal(nachschlagGrenze(16384), 40000);
  delete process.env.LUKAS_MAX_OUTPUT_TOKENS_NACHSCHLAG;

  // 1. Lokal: abgeschnitten -> genau ein Nachschlag mit groesserer Grenze
  antworten = [["halb", "length"], ["ganz", "stop"]];
  let r = await callLukasModel({ route: lokal, messages: msg });
  assert.equal(r.content, "ganz");
  assert.equal(anfragen.length, 2);
  assert.equal(anfragen[0].max_tokens, 16384);
  assert.equal(anfragen[1].max_tokens, 64000);

  // 2. Auch der Nachschlag abgeschnitten: kein dritter Versuch
  anfragen.length = 0; antworten = [["a", "length"], ["b", "length"]];
  r = await callLukasModel({ route: lokal, messages: msg });
  assert.equal(anfragen.length, 2);
  assert.equal(r.content, "b");

  // 3. Eigene Grenze des Aufrufers: kein Nachschlag
  anfragen.length = 0; antworten = [["kurz", "length"]];
  r = await callLukasModel({ route: lokal, messages: msg, maxTokens: 50 });
  assert.equal(anfragen.length, 1);
  assert.equal(anfragen[0].max_tokens, 50);

  // 4. Normal fertig: ein Aufruf
  anfragen.length = 0; antworten = [["ok", "stop"]];
  await callLukasModel({ route: lokal, messages: msg });
  assert.equal(anfragen.length, 1);

  // 5. OpenAI-Responses: leer + incomplete(max_output_tokens) -> Nachschlag statt Fehler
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
  console.log("PASS output limits, single retry, incomplete tools, content filters and operator caps");
} finally {
  await new Promise((r) => server.close(r));
}

#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Lets the core of the app talk to a real Lukas server: fresh local database, simulated
 * model, no key and no outside service. Needs `npm run build` first, and Swift 6.
 *
 *   node apps/ios/scripts/live-check.mjs
 *   node apps/ios/scripts/live-check.mjs -- <command>   runs another command beside that server
 */
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { createInterface } from "node:readline";
import { mkdtemp, rm } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const code = randomBytes(24).toString("hex");
const folder = await mkdtemp(join(tmpdir(), "lukas-app-"));

const model = createServer((request, response) => {
  let raw = "";
  request.on("data", (piece) => { raw += piece; });
  request.on("end", async () => {
    if (request.url.endsWith("/models")) {
      return response.setHeader("content-type", "application/json").end(JSON.stringify({ object: "list", data: [{ id: "test-model", object: "model" }] }));
    }
    const { messages = [], tools = [], stream } = JSON.parse(raw || "{}");
    const asked = messages.findLastIndex((m) => m.role === "user");
    const question = JSON.stringify(messages[asked]?.content ?? "");
    // Calls the tool once per message: when asked, and again after the yes, like a real model.
    const wanted = "firmenwissen_speichern";
    const call = question.includes("Firmenwissen") && !messages.slice(asked).some((m) => m.role === "tool") && tools.some((tool) => tool.function?.name === wanted)
      ? { name: wanted, arguments: JSON.stringify({ titel: "Testpreis", inhalt: "Der Test kostet 1 Euro.", bereich: "angebot", oeffentlich: true }) } : null;
    const answer = "Hallo aus dem Testmodell. Größe und Umlaute kommen an.";
    const usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 };
    const calls = call ? [{ index: 0, id: "call_1", type: "function", function: call }] : undefined;
    if (!stream) {
      const message = { role: "assistant", content: call ? null : answer, ...(calls ? { tool_calls: calls } : {}) };
      return response.setHeader("content-type", "application/json")
        .end(JSON.stringify({ id: "x", object: "chat.completion", created: 1, model: "test-model", choices: [{ index: 0, message, finish_reason: call ? "tool_calls" : "stop" }], usage }));
    }
    response.setHeader("content-type", "text/event-stream");
    const send = (choices, more = {}) => response.write(`data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 1, model: "test-model", choices, ...more })}\n\n`);
    if (calls) send([{ index: 0, delta: { role: "assistant", tool_calls: calls }, finish_reason: null }]);
    else for (const word of answer.split(/(?<= )/)) {
      send([{ index: 0, delta: { content: word }, finish_reason: null }]);
      await new Promise((next) => setTimeout(next, question.includes("langsam") ? 300 : 10));
    }
    send([{ index: 0, delta: {}, finish_reason: calls ? "tool_calls" : "stop" }]);
    send([], { usage });
    response.end("data: [DONE]\n\n");
  });
});
await new Promise((ready) => model.listen(0, "127.0.0.1", ready));
const free = createServer();
await new Promise((ready) => free.listen(0, "127.0.0.1", ready));
const port = free.address().port;
await new Promise((done) => free.close(done));

const log = [];
let received = 0;
const server = spawn(process.execPath, ["scripts/start-local.mjs", "--embedded"], {
  cwd: root,
  env: {
    PATH: process.env.PATH, HOME: folder, LUKAS_PGLITE_DIR: join(folder, "pg"), PORT: String(port), LUKAS_API_TOKEN: code,
    LUKAS_LOCAL_BASE_URL: `http://127.0.0.1:${model.address().port}/v1`, LUKAS_LOCAL_MODEL: "test-model",
    NODE_OPTIONS: `--import=${new URL("./trace-message.mjs", import.meta.url).href}`,
  },
  stdio: ["ignore", "pipe", "pipe"],
});
// Only forward a fixed diagnostic. Never print the chat, headers or access code.
createInterface({ input: server.stdout }).on("line", (line) => {
  if (line === "[ios-test] message POST received") {
    received++;
    console.log(line);
  }
});
for (const stream of [server.stdout, server.stderr]) stream.on("data", (piece) => { log.push(String(piece)); if (log.length > 400) log.shift(); });
const stopped = new Promise((done) => server.once("close", done));

let result = 1;
try {
  const address = `http://127.0.0.1:${port}`;
  for (let attempt = 0; ; attempt++) {
    if (await fetch(`${address}/api/healthz`).then((r) => r.ok, () => false)) break;
    if (attempt > 90 || server.exitCode !== null) throw new Error(`The server did not start.\n${log.join("").slice(-4000)}`);
    await new Promise((next) => setTimeout(next, 500));
  }
  const local = "127.0.0.1,localhost";
  result = await new Promise((done, fail) => {
    const own = process.argv.indexOf("--");
    const [command, ...args] = own >= 0 ? process.argv.slice(own + 1)
      : ["swift", "test", "--package-path", "apps/ios/LukasKit", "--filter", "LiveServer", ...process.argv.slice(2)];
    const tests = spawn(command, args, {
      cwd: root, stdio: "inherit",
      env: {
        ...process.env, NO_PROXY: local, no_proxy: local, LUKAS_TEST_SERVER: address, LUKAS_TEST_CODE: code,
        // xcodebuild hands variables with this prefix on to the tests in the simulator.
        TEST_RUNNER_LUKAS_TEST_SERVER: address, TEST_RUNNER_LUKAS_TEST_CODE: code,
      },
    });
    tests.once("error", fail);
    tests.once("close", done);
  });
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
} finally {
  server.kill("SIGTERM");
  await stopped;
  console.log(`[ios-test] message POSTs received by the local API: ${received}`);
  model.closeAllConnections();
  model.close();
  await rm(folder, { recursive: true, force: true, maxRetries: 3 });
}
process.exitCode = result ?? 1;

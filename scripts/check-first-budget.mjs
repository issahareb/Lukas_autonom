// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// A new user's first scheduled task, from an empty database to its result.
// Uses the built server, the embedded database and a fake loopback model.
import { startPglite } from "../lib/db/pglite.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import pg from "pg";

const home = await mkdtemp(join(tmpdir(), "lukas-budget-"));
const directory = join(home, "data");
// The schedule checks once a minute. Shorten only that timer in the child.
const clock = join(home, "clock.mjs");
await writeFile(clock, `const every = globalThis.setInterval;
globalThis.setInterval = (run, ms, ...rest) => every(run, ms === 60_000 ? 1_000 : ms, ...rest);`);

const prompts = [];
const model = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (req.method !== "POST") { res.setHeader("Content-Type", "application/json"); return res.end('{"data":[{"id":"fixture"}]}'); }
  const request = JSON.parse(Buffer.concat(chunks).toString());
  prompts.push(JSON.stringify(request.messages));
  const usage = { prompt_tokens: 1000, completion_tokens: 20, total_tokens: 1020 };
  const content = "Synthetic report finished.";
  if (request.stream) {
    res.setHeader("Content-Type", "text/event-stream");
    res.write(`data: ${JSON.stringify({ id: "x", model: request.model, choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason: null }] })}\n\n`);
    res.write(`data: ${JSON.stringify({ id: "x", model: request.model, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage })}\n\n`);
    return res.end("data: [DONE]\n\n");
  }
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify({ id: "x", model: request.model, choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }], usage }));
}).listen(0, "127.0.0.1");
await once(model, "listening");

async function run(work) {
  const socket = createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const { port } = socket.address();
  await new Promise(done => socket.close(done));
  // No spending setting at all: exactly what a new installation has.
  const child = spawn(process.execPath, ["scripts/start-local.mjs", "--embedded"], {
    env: {
      HOME: home, PATH: process.env.PATH, PORT: String(port), LUKAS_PGLITE_DIR: directory,
      LUKAS_LOCAL_BASE_URL: `http://127.0.0.1:${model.address().port}/v1`, LUKAS_MODEL: "local:fixture",
      LUKAS_BACKGROUND_PAUSED: "true", NODE_OPTIONS: "--import=" + pathToFileURL(clock).href,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const done = once(child, "exit");
  let log = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", data => { log += data; });
  const base = `http://127.0.0.1:${port}/api`;
  try {
    for (let i = 0; ; i++) {
      assert.ok(i < 240 && child.exitCode === null, "Local startup failed\n" + log.slice(-2000));
      if (await fetch(base + "/healthz", { signal: AbortSignal.timeout(1000) }).then(r => r.ok, () => false)) break;
      await wait(250);
    }
    const { LUKAS_API_TOKEN: token } = JSON.parse(await readFile(directory + ".zugang/geheimnisse.json", "utf8"));
    const api = async (path, method = "GET", body) => {
      const answer = await fetch(base + "/lukas" + path, { method, body: body && JSON.stringify(body),
        headers: { authorization: "Bearer " + token, ...(body && { "Content-Type": "application/json" }) } });
      const text = await answer.text();
      assert.ok(answer.ok, `${method} ${path}: ${answer.status} ${text}`);
      return JSON.parse(text);
    };
    const until = async (what, probe) => {
      for (let i = 0; i < 80; i++) { const value = await probe(); if (value) return value; await wait(250); }
      throw Error("Timed out: " + what + "\n" + log.slice(-3000));
    };
    assert.equal((await fetch(base + "/lukas/work-budget")).status, 401, "The budget must need a sign-in");
    assert.equal((await fetch(base + "/lukas/work-budget", { method: "PUT", headers: { "Content-Type": "application/json" }, body: '{"monthlyUsd":20}' })).status, 401);
    await work(api, until);
  } finally {
    child.kill("SIGTERM");
    const force = setTimeout(() => child.kill("SIGKILL"), 15_000);
    try { assert.equal((await done)[0], 0, "Local API did not stop cleanly"); } finally { clearTimeout(force); }
  }
}
const inbox = async (api, pattern) => (await api("/meldungen")).filter(message => pattern.test(message.betreff + "\n" + message.text));

try {
  let id;
  await run(async api => {
    const budget = await api("/work-budget");
    assert.equal(budget.status, "missing");
    assert.equal(budget.monthlyUsd, null, "A suggestion must not be an approval");
    assert.equal(budget.suggestedUsd, 20);
    ({ id } = await api("/dauerauftraege", "POST", { titel: "Synthetic weekly report", auftrag: "Write the synthetic report.", plan: { art: "intervall", minuten: 60 } }));
  });
  // The task becomes due while the server is off.
  const database = await startPglite({ directory });
  try {
    const client = new pg.Client({ connectionString: database.url });
    await client.connect();
    assert.equal((await client.query("UPDATE lukas_dauerauftraege SET naechster_lauf=now() - interval '2 hours' WHERE id=$1", [id])).rowCount, 1);
    await client.end();
  } finally { await database.stop(); }

  await run(async (api, until) => {
    const [notice] = await until("message about waiting work", async () => {
      const found = await inbox(api, /Synthetic weekly report/); return found.length && found;
    });
    assert.match(notice.text, /Budget/);
    await wait(2500);
    assert.equal((await inbox(api, /Synthetic weekly report/)).length, 1, "One pause, one message");
    assert.equal(prompts.length, 0, "No paid request without an approved amount");
    assert.equal((await api("/work-budget")).waitingJobs, 1);

    assert.equal((await api("/work-budget", "PUT", { monthlyUsd: 20 })).status, "available");
    const job = await until("scheduled task", async () => {
      const found = (await api("/dauerauftraege")).find(entry => entry.id === id);
      return found.letzter_lauf && found.letzter_status !== "laeuft" && found;
    });
    assert.match(job.letzter_status, /Synthetic report finished/);
    const requests = prompts.length;
    assert.ok(requests > 0);
    await wait(2500);
    assert.equal(prompts.length, requests, "The waiting task must run once");
    const budget = await api("/work-budget");
    assert.equal(budget.waitingJobs, 0);
    assert.ok(budget.spentUsd > 0 && budget.spentUsd < 1, "Settled cost: " + budget.spentUsd);
    assert.equal(budget.heldUsd, 0, "Nothing stays reserved after a complete answer");
    assert.equal((await inbox(api, /^Dauerauftrag: Synthetic weekly report/)).length, 1);
  });
  await run(async api => {
    const budget = await api("/work-budget");
    assert.equal(budget.monthlyUsd, 20);
    assert.ok(budget.spentUsd > 0, "Spending must survive a restart");
  });
  console.log("PASS fresh installation: no preset budget, waiting task reported once, runs once after approval, cost kept after restart");
} finally {
  model.close();
  await rm(home, { recursive: true, force: true });
}

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The operator's own model servers for quick answers, against real HTTP servers. What matters: small
 * tasks go there and larger ones do not, the right model of a server is picked, a server that is slow,
 * broken or gone never costs the person more than a moment, and data rules and budgets still decide.
 */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createServer } from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

for (const name of Object.keys(process.env)) if (/^LUKAS_|_API_KEY$|_BASE_URL$/.test(name)) delete process.env[name];
process.env.AI_INTEGRATIONS_OPENAI_API_KEY = "test-not-a-key";
process.env.LUKAS_TRESOR_SCHLUESSEL = "a-long-random-passphrase-for-this-test-only";
process.env.LUKAS_FAST_SERVER_WAIT_MS = "1000";
globalThis.__rows = []; globalThis.__cloud = [];

const dir = mkdtempSync(join(process.cwd(), ".servers-check-"));
const stub = join(dir, "stub.mjs"), entry = join(dir, "entry.ts"), core = "../../../lib/lukas-core/src/model/";
writeFileSync(stub, `export const logger = { info() {}, warn() {}, error() {}, debug() {} };
const rows = () => globalThis.__rows;
const done = (list) => Object.assign(Promise.resolve(list), { returning: async () => list });
export const aiCredentialsTable = { id: "id" }, usageCalls = {}, usageJobs = {}, pool = { query: async () => ({ rows: [], rowCount: 0 }) };
export const eq = (_c, value) => (row) => row.id === value;
export const like = (_c, value) => (row) => row.id.startsWith(value.slice(0, -1));
export const db = {
  select: () => ({ from: () => ({ where: async (test) => rows().filter(test) }) }),
  insert: (table) => ({ values: (row) => {
    if (table !== aiCredentialsTable) return Object.assign(Promise.resolve(), { onConflictDoNothing: async () => {}, onConflictDoUpdate: async () => {} });
    return { onConflictDoUpdate: async ({ set }) => { const old = rows().find((r) => r.id === row.id); old ? Object.assign(old, set) : rows().push(row); } };
  } }),
  update: () => ({ set: () => ({ where: async () => {} }) }),
  delete: () => ({ where: (test) => { const gone = rows().filter(test); globalThis.__rows = rows().filter((r) => !test(r)); return done(gone); } }),
};
export const openai = { responses: { create: async (body) => { globalThis.__cloud.push(body.model); return { output: [], output_text: "cloud", status: "completed" }; } } };`);
writeFileSync(entry, `export * from "${core}fast-servers";
export { callLukasModel } from "${core}model-client";
export { routeLukasModel, fallbackRoutes } from "${core}model-router";
export { withoutThinking, readChatStream } from "${core}stream";
export { inSpendScope } from "../../../lib/lukas-core/src/usage/spend-policy";
export { quickTask } from "../src/lib/ai/quick-task";
export * from "../src/lib/model-servers";
export * from "../src/lib/own-servers";`);
let m;
try {
  await build({ entryPoints: [entry], outfile: join(dir, "b.mjs"), bundle: true, format: "esm", platform: "node", logLevel: "silent",
    external: ["pg", "pino", "pino-pretty", "undici"],
    plugins: [{ name: "stub", setup(b) {
      b.onResolve({ filter: /(^|\/)logger(\.ts)?$|^@workspace\/db$|^drizzle-orm$|^@workspace\/integrations-openai-ai$/ }, () => ({ path: stub }));
    } }] });
  m = await import(pathToFileURL(join(dir, "b.mjs")));
} finally { rmSync(dir, { recursive: true, force: true }); }

/** One server with the OpenAI interface, as Ollama, vLLM, llama.cpp and LM Studio offer it. */
async function start(models, more = {}) {
  const state = { asked: [], models, ...more };
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (part) => { body += part; }).on("end", async () => {
      const reply = (data, status = 200) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(data)); };
      if (state.key && req.headers.authorization !== "Bearer " + state.key) return reply({ error: "key" }, 401);
      if (state.redirect) { res.writeHead(302, { Location: state.redirect }); return res.end(); }
      if (req.url === "/v1/models") return reply({ data: state.models });
      if (req.url === "/api/ps" && state.running) return reply({ models: state.running });
      if (req.url === "/api/show" && state.capabilities) return reply({ capabilities: state.capabilities[JSON.parse(body).model] ?? [] });
      if (req.url !== "/v1/chat/completions") return reply({}, 404);
      const call = JSON.parse(body);
      state.asked.push(call);
      if (state.silent) return; // never answers
      if (state.fail) return reply({ error: { message: state.fail } }, state.status ?? 500);
      const text = state.text ?? "local";
      if (!call.stream) return reply({ choices: [{ message: { content: text }, finish_reason: "stop" }], usage: { prompt_tokens: 5, completion_tokens: 2 } });
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      for (const part of state.parts ?? [text]) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: part } }] })}\n\n`);
      if (state.stall) return;
      res.end(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
    });
  });
  await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
  state.base = `http://127.0.0.1:${server.address().port}/v1`;
  state.close = () => new Promise((closed) => { server.close(closed); server.closeAllConnections(); });
  return state;
}
const chat = (id, more = {}) => ({ id, ...more });
const ask = async (text, more = {}) => {
  const route = m.routeLukasModel({ userText: text, quick: { category: "chat", conversation: more.conversation ?? "1" } });
  const shown = [];
  const started = Date.now();
  const result = await m.callLukasModel({ route, quelle: "chat", messages: [{ role: "user", content: text }], ...(more.stream ? { onDelta: (d) => shown.push(d) } : {}), ...more.call });
  return { route, result, shown, ms: Date.now() - started };
};
const revenue = "Wie viel Umsatz haben wir diesen Monat gemacht?";
const servers = [];
const open = async (...args) => { const s = await start(...args); servers.push(s); return s; };

try {
  // --- Addresses and names ---
  assert.equal(m.serverAddress("http://10.0.0.5:11434"), "http://10.0.0.5:11434/v1", "the usual path is added");
  assert.equal(m.serverAddress(" https://ki.example.com/v1/chat/completions "), "https://ki.example.com/v1");
  for (const bad of ["10.0.0.5", "ftp://x/v1", "https://user:pw@x/v1", "https://x/v1?a=1", "https://x/v1/a%20b", ""]) assert.equal(m.serverAddress(bad), null, bad);
  for (const safe of ["https://ki.example.com/v1", "http://10.1.2.3/v1", "http://100.101.1.2/v1", "http://ollama:11434/v1", "http://gpu.internal/v1", "http://[fd12::1]/v1"]) assert.equal(m.unencrypted(safe), false, safe);
  for (const open of ["http://5.9.1.2:11434/v1", "http://ki.example.com/v1", "http://100.200.1.2/v1"]) assert.equal(m.unencrypted(open), true, open);
  assert.deepEqual(m.modelSize("qwen3:4b"), { total: 4, active: 4 });
  assert.deepEqual(m.modelSize("Qwen/Qwen3-30B-A3B-Instruct"), { total: 30, active: 3 });
  assert.deepEqual(m.modelSize("some-model"), { total: 0, active: 0 });

  // --- Without own servers nothing changes ---
  assert.equal(m.routeLukasModel({ userText: "Hallo", quick: { category: "chat" } }).provider, "openai");

  // --- One server from the variable, with key ---
  const one = await open([chat("qwen3:4b"), chat("qwen3:14b"), chat("nomic-embed-text")], { key: "server-secret" });
  process.env.LUKAS_FAST_SERVERS = one.base.replace("/v1", "");
  process.env.LUKAS_FAST_SERVER_KEYS = "server-secret";
  await m.loadOwnServers();
  let r = await ask("Hallo Lukas!");
  assert.deepEqual([r.route.provider, r.route.model, r.result.content], ["local", "qwen3:4b", "local"], "small talk: the lightest model");
  r = await ask(revenue);
  assert.equal(r.route.model, "qwen3:14b", "a lookup with tools: the largest one");
  assert.equal(r.result.route.base, one.base);
  assert.equal(globalThis.__cloud.length, 0, "nothing left the own server");
  assert.equal((await ask("Analysiere den Rückgang und begründe ihn.")).result.content, "cloud", "larger work keeps its model");
  assert.equal(m.routeLukasModel({ userText: "Hallo" }).provider, "openai", "only where somebody waits for a quick answer");
  assert.ok(!JSON.stringify(m.ownServersOverview()).includes("server-secret"), "the dashboard never sees the key");
  process.env.LUKAS_MODEL_FAST = "openai:gpt-6-luna";
  assert.equal(m.routeLukasModel({ userText: "Hallo", quick: { category: "chat" } }).provider, "openai", "a model set by hand for quick answers wins");
  delete process.env.LUKAS_MODEL_FAST;

  // --- Rules of the operator ---
  process.env.LUKAS_MODEL_PRIVACY = "europe";
  assert.equal(m.fastServerRoutes({ lookup: false, category: "chat", reason: "" }).length, 0, "European mode allows one address only");
  process.env.LUKAS_MODEL_PRIVACY = "local";
  assert.equal(m.fastServerRoutes({ lookup: false, category: "chat", reason: "" }).length, 1, "a server on this machine stays allowed");
  m.setFastServers([{ base: "http://10.0.0.5:11434/v1" }]); m.setFastServerModels("http://10.0.0.5:11434/v1", [{ id: "qwen3:4b" }]);
  assert.equal(m.fastServerRoutes({ lookup: false, category: "chat", reason: "" }).length, 0, "local mode: no other machine");
  delete process.env.LUKAS_MODEL_PRIVACY;
  await m.loadOwnServers();
  process.env.LUKAS_ROUTE_POLICY = JSON.stringify({ chat: ["openai:gpt-6-luna"] });
  assert.equal(m.fastServerRoutes({ lookup: false, category: "chat", reason: "" }).length, 0, "a route policy decides here as well");
  delete process.env.LUKAS_ROUTE_POLICY;
  for (const [name, value] of [["LUKAS_SPEND_ACCOUNT", "x"], ["LUKAS_REQUIRE_MODEL_BUDGET", "true"]]) {
    process.env[name] = value;
    assert.equal(m.quickTask("chat", "1"), undefined, name);
    delete process.env[name];
  }
  assert.equal(m.quickTask("autonomie"), undefined, "background work pays from its budget");
  assert.deepEqual(m.quickTask("chat", "7"), { category: "chat", conversation: "7" });

  // --- Several servers, added in the dashboard ---
  const two = await open([chat("mistral-small-24b", { max_model_len: 32768 })]);
  assert.deepEqual(await m.addOwnServer({ basisUrl: two.base, bezeichnung: "Keller" }), { modelle: 1 });
  assert.match(globalThis.__rows[0].id, /^server-[0-9a-f]{8}$/);
  await m.addOwnServer({ basisUrl: two.base, bezeichnung: "Büro" });
  assert.deepEqual([globalThis.__rows.length, globalThis.__rows[0].bezeichnung], [1, "Büro"], "the same address stays one server");
  assert.equal((await ask(revenue)).route.model, "mistral-small-24b", "the largest model of all servers takes the lookup");
  assert.equal((await ask("Hallo!")).route.model, "qwen3:4b");
  assert.deepEqual(m.ownServersOverview().map((s) => [s.quelle, s.erreichbar, s.name]), [["hoster", true, new URL(one.base).host], ["dashboard", true, "Büro"]]);
  for (const [input, why] of [[{ basisUrl: "unsinn" }, /Adresse|address/], [{ basisUrl: one.base }, /Hoster|host/], [{ basisUrl: "http://127.0.0.1:1/v1" }, /antwortet nicht|not respond/], [{ basisUrl: two.base, schluessel: "xxxxxxxx" }, /Platzhalter|placeholder/]])
    await assert.rejects(m.addOwnServer(input), why);
  // A cloud keeps its access data at these addresses. No request may leave, not even for the check.
  for (const address of ["http://169.254.169.254", "http://[::ffff:169.254.169.254]", "http://100.100.100.200", "http://[fd00:ec2::254]", "http://[fe80::1]", "http://0.0.0.0"]) {
    const start = Date.now();
    await assert.rejects(m.addOwnServer({ basisUrl: address }), /antwortet nicht|not respond/, address);
    assert.ok(Date.now() - start < 500, address + " is refused without a connection");
  }
  const forward = await open([chat("x:7b")], { redirect: two.base + "/models" });
  await assert.rejects(m.addOwnServer({ basisUrl: forward.base }), /antwortet nicht|not respond/, "no redirects");
  const locked = await open([chat("qwen3:8b")], { key: "right-key-1234" });
  await assert.rejects(m.addOwnServer({ basisUrl: locked.base, schluessel: "wrong-key-1234" }), /Schlüssel ab|rejects the key/);
  await m.addOwnServer({ basisUrl: locked.base, schluessel: "right-key-1234" });
  assert.ok(!JSON.stringify(globalThis.__rows).includes("right-key-1234"), "keys are stored encrypted");
  const same = [], twins = [await open([chat("twin:7b")]), await open([chat("twin:7b")])];
  m.setFastServers(twins); for (const t of twins) m.setFastServerModels(t.base, t.models);
  for (let i = 0; i < 40; i++) same.push(m.fastServerRoutes({ lookup: false, category: "chat", conversation: String(i % 20), reason: "" })[0].base);
  assert.deepEqual(same.slice(0, 20), same.slice(20), "a conversation stays on its server");
  assert.equal(new Set(same).size, 2, "different conversations spread over both");
  await m.loadOwnServers();

  // --- A server fails: the next one, then the small model that would have answered anyway ---
  two.fail = "out of memory";
  globalThis.__cloud.length = 0;
  r = await ask(revenue);
  assert.deepEqual([r.route.model, r.result.route.model, r.result.content], ["mistral-small-24b", "qwen3:14b", "local"], "the next own server answers");
  assert.equal(m.routeLukasModel({ userText: revenue, quick: { category: "chat" } }).model, "qwen3:14b", "the broken one rests");
  assert.ok(m.ownServersOverview()[1].hinweis, "and the dashboard says so");
  one.silent = true; locked.silent = true;
  r = await ask(revenue, { stream: true });
  assert.equal(r.result.content, "cloud", "all silent: the usual small model answers");
  assert.ok(r.ms < 4_000, `after a moment, not after minutes (${r.ms} ms)`);
  assert.equal(m.routeLukasModel({ userText: "Hallo", quick: { category: "chat" } }).provider, "openai", "no second wait while they rest");
  const failed = Date.now();
  for (const [misses, minutes] of [[1, 1], [2, 2], [3, 4], [9, 30]]) {
    m.wakeFastServer("http://x/v1"); for (let i = 0; i < misses; i++) m.fastServerFailed("http://x/v1", "a", new Error("down"), failed);
    m.setFastServers([{ base: "http://x/v1" }]); m.setFastServerModels("http://x/v1", [{ id: "a" }]);
    assert.equal(m.fastServers()[0].resting, true);
    m.wakeFastServer("http://x/v1"); for (let i = 0; i < misses; i++) m.fastServerFailed("http://x/v1", "a", new Error("down"), failed - minutes * 60_000 - 1_000);
    assert.equal(m.fastServers()[0].resting, false, `${misses} misses: ${minutes} minutes`);
  }

  // --- Slow in the middle is no reason to stop: the first sign counts ---
  const steady = await open([chat("steady:4b")], { parts: ["Hal", "lo"] });
  const only = async (server) => { m.setFastServers([server]); m.setFastServerModels(server.base, await m.serverModels(server.base)); m.wakeFastServer(server.base); globalThis.__cloud.length = 0; };
  await only(steady);
  r = await ask("Hallo!", { stream: true });
  assert.deepEqual([r.result.content, r.shown.map((d) => d.text).join("")], ["Hallo", "Hallo"]);

  // --- Thoughts of open models are not the answer ---
  const thinker = await open([chat("thinker:8b")], { parts: ["<thi", "nk>erst ", "überlegen</th", "ink>\n\nDrei ", "Termine."] });
  await only(thinker);
  r = await ask("Welche Termine habe ich morgen?", { stream: true });
  assert.equal(r.result.content, "Drei Termine.");
  assert.equal(r.shown.filter((d) => d.art === "text").map((d) => d.text).join(""), "Drei Termine.");
  assert.equal(r.shown.filter((d) => d.art === "denken").map((d) => d.text).join(""), "erst überlegen");
  thinker.text = "<think>hm</think>\nJa.";
  assert.equal((await ask("Hallo!")).result.content, "Ja.");
  assert.equal(m.withoutThinking("Nutze <think> als Tag."), "Nutze <think> als Tag.", "the word in a sentence stays");

  // --- Unusable answers and unsuitable models ---
  thinker.parts = undefined; thinker.text = "";
  assert.equal((await ask("Hallo!")).result.content, "cloud", "an empty answer is no answer");
  const deaf = await open([chat("deaf:3b"), chat("able:9b")], { fail: "registry/deaf:3b does not support tools", status: 400 });
  await only(deaf);
  assert.equal((await ask("Hallo!")).result.content, "cloud");
  assert.equal(m.routeLukasModel({ userText: "Hallo", quick: { category: "chat" } }).model, "able:9b", "without tools only that model rests, not the server");
  const narrow = await open([chat("narrow:7b")], { fail: "This model's maximum context length is 8192 tokens", status: 400 });
  await only(narrow);
  assert.equal((await ask("Hallo!")).result.content, "cloud");
  assert.equal(m.fastServers()[0].resting, false, "one request that was too long says nothing about the next");
  const small = await open([chat("small:7b", { max_model_len: 8192 }), chat("wide:7b", { max_model_len: 20000 })]);
  await only(small);
  assert.equal(m.routeLukasModel({ userText: "Hallo", quick: { category: "chat" } }).model, "wide:7b", "a window that is too small is not used");
  r = await ask("Hallo!", { call: { messages: [{ role: "user", content: "Text ".repeat(16_000) }, { role: "user", content: "Hallo!" }] } });
  assert.deepEqual([r.result.content, small.asked.length], ["cloud", 0], "a conversation that does not fit goes straight to the usual model");

  // --- Ollama tells more in its own interface ---
  const ollama = await open([chat("gemma:2b", { owned_by: "library" }), chat("qwen3:8b", { owned_by: "library" }), chat("qwen3:32b", { owned_by: "library" })], {
    capabilities: { "gemma:2b": ["completion"], "qwen3:8b": ["completion", "tools"], "qwen3:32b": ["completion", "tools"] },
    running: [{ name: "qwen3:32b", context_length: 4096 }],
  });
  await only(ollama);
  assert.equal(m.routeLukasModel({ userText: "Hallo", quick: { category: "chat" } }).model, "qwen3:8b", "no model without tools");
  assert.equal(m.routeLukasModel({ userText: revenue, quick: { category: "chat" } }).model, "qwen3:8b", "and none that would cut off the request without saying so");

  // --- Nothing else connected: the own server is all there is ---
  delete process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
  await only(steady);
  r = await ask("Hallo!");
  assert.deepEqual([r.result.content, r.route.backup], ["local", []]);

  // --- Removing ---
  globalThis.__cloud.length = 0;
  assert.equal(await m.removeOwnServer("openai"), false, "no other entry can be removed this way");
  for (const row of [...globalThis.__rows]) assert.equal(await m.removeOwnServer(row.id), true);
  assert.deepEqual(m.ownServersOverview().map((s) => s.quelle), ["hoster"]);
  delete process.env.LUKAS_FAST_SERVERS;
  await m.loadOwnServers();
  assert.deepEqual(m.ownServersOverview(), []);
} finally { await Promise.all(servers.map((s) => s.close())); }
console.log("OK — Own servers: choice, rules, dashboard, failure, slowness, thoughts, context and tools.");

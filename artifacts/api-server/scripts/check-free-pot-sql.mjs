// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The door to OpenAI's free tokens, over HTTP against a real PostgreSQL. OpenAI is a stand-in, nothing is
 * billed. What has to hold: the private key never opens it, private data and anything that costs money stay
 * out, and the count never goes over 90 percent of a day, also with many requests at once or after a crash.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import pg from "pg";
import { createTestDatabase } from "../../../lib/db/disposable.mjs";

const dir = await mkdtemp(join(process.cwd(), ".check-free-pot-"));
const KEY = "sk-the-key-of-the-shared-project", TOKEN = "t".repeat(40);
let fixture, server, pool;
try {
  fixture = await createTestDatabase();
  const deploy = spawnSync("npm", ["run", "db:deploy"], { cwd: process.cwd(), env: { ...process.env, DATABASE_URL: fixture.url }, encoding: "utf8" });
  assert.equal(deploy.status, 0, deploy.stdout + deploy.stderr);
  const out = join(dir, "e.mjs");
  await build({
    stdin: { contents: [
      "export { freePot } from './artifacts/api-server/src/free-pot';",
      "export { setEmergencyStopState } from './artifacts/api-server/src/lib/emergency-stop-state';",
      "export { default as express } from 'express';",
    ].join("\n"), resolveDir: process.cwd() },
    outfile: out, bundle: true, platform: "node", format: "esm", packages: "external", logLevel: "silent",
    plugins: [{ name: "local", setup(x) {
      x.onResolve({ filter: /^@workspace\/lukas-core\// }, (a) => ({ path: join(process.cwd(), "lib/lukas-core/src", a.path.slice("@workspace/lukas-core/".length) + ".ts") }));
    } }],
  });
  const m = await import(pathToFileURL(out).href);
  pool = new pg.Pool({ connectionString: fixture.url });

  const sent = [];
  let reply = () => Response.json({ id: "r", output_text: "Hallo", usage: { input_tokens: 40, output_tokens: 60, total_tokens: 100 } });
  const app = m.express();
  app.use("/api", m.freePot(pool, async (url, init) => { sent.push({ url, ...init, body: JSON.parse(init.body) }); return reply(init); }));
  app.use((_req, res) => res.sendStatus(418));
  await new Promise((done) => { server = app.listen(0, "127.0.0.1", done); });
  const base = `http://127.0.0.1:${server.address().port}/api/free`;
  // The count is settled before the answer ends, so every answer is read to its end.
  const ask = async (body, { work = "test", token = TOKEN, signal } = {}) => {
    const answer = await fetch(`${base}/${work}/v1/responses`, {
      method: "POST", signal, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
    const text = await answer.text();
    return { status: answer.status, headers: answer.headers, text, json: () => JSON.parse(text) };
  };
  const count = async (pot = "large") => (await pool.query("SELECT coalesce(sum(tokens),0)::int AS n FROM lukas_free_tokens WHERE pot=$1 AND day=(now() AT TIME ZONE 'UTC')::date", [pot])).rows[0].n;
  const set = async (tokens, pot = "large") => { await pool.query("DELETE FROM lukas_free_tokens"); await pool.query("INSERT INTO lukas_free_tokens VALUES((now() AT TIME ZONE 'UTC')::date,$1,$2)", [pot, tokens]); };
  const hello = { model: "gpt-6-luna", input: "Hallo", max_output_tokens: 500 };

  // Closed until both are there, and closed for good with a key or token that something else uses.
  for (const env of [{}, { LUKAS_FREE_POT_KEY: KEY }, { LUKAS_FREE_POT_TOKEN: TOKEN }, { LUKAS_FREE_POT_KEY: KEY, LUKAS_FREE_POT_TOKEN: "s".repeat(31) },
    { LUKAS_FREE_POT_KEY: KEY, LUKAS_FREE_POT_TOKEN: TOKEN, AI_INTEGRATIONS_OPENAI_API_KEY: ` ${KEY} ` },
    { LUKAS_FREE_POT_KEY: KEY, LUKAS_FREE_POT_TOKEN: TOKEN, LUKAS_API_TOKEN: TOKEN }]) {
    for (const name of ["LUKAS_FREE_POT_KEY", "LUKAS_FREE_POT_TOKEN", "AI_INTEGRATIONS_OPENAI_API_KEY", "LUKAS_API_TOKEN"]) delete process.env[name];
    Object.assign(process.env, env);
    assert.equal((await ask(hello, { token: env.LUKAS_FREE_POT_TOKEN })).status, 404, JSON.stringify(Object.keys(env)));
  }
  Object.assign(process.env, { LUKAS_FREE_POT_KEY: KEY, LUKAS_FREE_POT_TOKEN: TOKEN, LUKAS_API_TOKEN: "a".repeat(40), AI_INTEGRATIONS_OPENAI_API_KEY: "sk-the-private-one" });
  process.env.LUKAS_FREE_POT_TOKEN = "s".repeat(32);
  assert.equal((await ask(hello)).status, 401, "32 characters are enough");
  process.env.LUKAS_FREE_POT_TOKEN = TOKEN;
  assert.equal((await ask(hello, { work: "chat" })).status, 404, "a chat is no reason to come here");
  assert.equal((await ask(hello, { token: "a".repeat(40) })).status, 401);
  assert.equal((await fetch(`${base}/test/v1/usage`)).status, 401);
  assert.equal(sent.length, 0);

  // A request goes through with the shared key, is not stored, and counts what it really used.
  const answer = await ask({ ...hello, store: true, max_output_tokens: 900_000 });
  assert.deepEqual([answer.status, answer.json().output_text, answer.headers.get("cache-control")], [200, "Hallo", "no-store"]);
  assert.deepEqual([sent[0].url, sent[0].headers.authorization, sent[0].redirect, sent[0].body.store, sent[0].body.max_output_tokens],
    ["https://api.openai.com/v1/responses", `Bearer ${KEY}`, "error", false, 32_000]);
  assert.equal(await count(), 100);
  await ask({ model: "gpt-5.6-luna", input: [{ role: "user", content: [{ type: "input_text", text: "Hallo" }] }] }, { work: "marketing" });
  assert.deepEqual([sent[1].body.max_output_tokens, await count(), await count("small")], [8_000, 100, 100], "every group has its own count");
  const usage = await (await fetch(`${base}/code/v1/usage`, { headers: { authorization: `Bearer ${TOKEN}` } })).json();
  assert.deepEqual(usage.pots.map((one) => one.models.length), [5, 4]);
  assert.ok(usage.pots[1].models.includes("gpt-5.6-luna"));
  assert.deepEqual(usage.pots.map(({ pot, used, total, left }) => [pot, used, total, left]), [["large", 100, 900_000, 899_900], ["small", 100, 9_000_000, 8_999_900]]);

  await set(7);
  assert.deepEqual((await (await fetch(`${base}/code/v1/usage`, { headers: { authorization: `Bearer ${TOKEN}` } })).json()).pots.map((one) => one.used), [7, 0]);
  await set(100);
  // The model's own thoughts and earlier answers may come back with the next request.
  assert.equal((await ask({ ...hello, max_output_tokens: 1, input: [{ type: "reasoning", summary: [], content: [{ type: "reasoning_text", text: "a" }] }, { role: "assistant", content: [{ type: "output_text", text: "b" }] },
    { type: "function_call", call_id: "a", name: "x", arguments: "{}" }, { type: "function_call_output", call_id: "a", output: "c" }] })).status, 200);
  await set(100);

  // What could cost money or carry something private never leaves.
  const before = sent.length;
  for (const [name, body] of Object.entries({
    "a model without free tokens": { ...hello, model: "gpt-6.3-astra" }, "a model by an inherited name": { ...hello, model: "constructor" },
    "a web search": { ...hello, tools: [{ type: "web_search" }] }, "functions": { ...hello, tools: [{ type: "function", name: "a", parameters: {} }] },
    "a faster lane": { ...hello, service_tier: "priority" }, "text that OpenAI keeps": { ...hello, previous_response_id: "r" },
    "a picture": { ...hello, input: [{ role: "user", content: [{ type: "input_image", image_url: "https://a.example/b.png" }] }] },
    "a picture from a tool": { ...hello, input: [{ type: "function_call_output", call_id: "a", output: [{ type: "input_image", image_url: "x" }] }] },
    "a reference": { ...hello, input: [{ type: "item_reference", id: "x" }] }, "nothing": { model: hello.model }, "an empty entry": { ...hello, input: [null] },
    "a strange length": { ...hello, max_output_tokens: -5 }, "no length at all": { ...hello, max_output_tokens: 0 }, "a list": [hello],
    "a thought that is a message": { ...hello, input: [{ role: "user", content: [{ type: "reasoning_text", text: "a" }] }] },
    "a picture in a thought": { ...hello, input: [{ type: "reasoning", content: [{ type: "input_image", image_url: "x" }] }] },
    "a password": { ...hello, input: "password: hunter2hunter2" }, "a bank account": { ...hello, input: "DE89 3704 0044 0532 0130 00" },
    "a credit card": { ...hello, instructions: "Visa 4111 1111 1111 1111" },
  })) assert.equal((await ask(body)).status, 400, name);
  assert.equal((await fetch(`${base}/test/v1/responses`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "text/plain" }, body: "Hallo" })).status, 400);
  assert.match((await ask({ ...hello, ["x".repeat(60)]: 1 })).json().error.message, /^"x{40}" is not/);
  m.setEmergencyStopState(true, "Test");
  assert.equal((await ask(hello)).status, 503);
  m.setEmergencyStopState(false);
  assert.deepEqual([sent.length, await count()], [before, 100]);
  process.env.LUKAS_FREE_POT_TOOLS = "on";
  assert.equal((await ask({ ...hello, tools: [{ type: "function", name: "a", parameters: {} }] })).status, 200);
  assert.equal((await ask({ ...hello, tools: [{ type: "web_search" }] })).status, 400);
  delete process.env.LUKAS_FREE_POT_TOOLS;

  // A stream arrives as it is, and its last message says what it used.
  const events = ['data: {"type":"response.created","response":{"usage":null}}', 'data: {"type":"response.output_text.delta","delta":"Hä"}', 'data: {"type":"response.completed","response":{"usage":{"total_tokens":70}}}', ""].join("\n\n");
  const bytes = new TextEncoder().encode(events), usual = reply;
  reply = () => new Response(new ReadableStream({ start(c) { for (let i = 0; i < bytes.length; i += 7) c.enqueue(bytes.slice(i, i + 7)); c.close(); } }), { headers: { "content-type": "text/event-stream" } });
  await set(0);
  const stream = await ask({ ...hello, stream: true });
  assert.deepEqual([stream.text, stream.headers.get("content-type").split(";")[0], await count()], [events, "text/event-stream", 70]);

  // Refused by OpenAI: nothing was used. Broken off, unreadable or gone: the most counts.
  reply = () => Response.json({ error: {} }, { status: 400 });
  await set(0);
  assert.deepEqual([(await ask(hello)).status, await count()], [400, 0]);
  for (const [name, answerOf, status] of [["a failure", () => Response.json({}, { status: 500 }), 500], ["an answer without numbers", () => new Response("?"), 200], ["half a token", () => Response.json({ usage: { total_tokens: 0.5 } }), 200],
    ["an impossible number", () => Response.json({ usage: { total_tokens: -1 } }), 200], ["an answer without a body", () => new Response(null), 200],
    ["no connection", () => { throw new TypeError("fetch failed"); }, 502]]) {
    reply = answerOf;
    await set(0);
    assert.equal((await ask(hello)).status, status, name);
    const counted = await count();
    assert.ok(counted > 1_500 && counted < 1_900, `${name}: ${counted}`);
  }
  reply = () => Response.json({ usage: { total_tokens: 0 } });
  await set(0);
  const nothing = await ask(hello);
  assert.deepEqual([nothing.status, await count()], [200, 0]);
  // Broken off in the middle: the caller must notice.
  reply = () => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode("data: ")); setTimeout(() => c.error(new Error("gone")), 20); } }));
  await assert.rejects(ask({ ...hello, stream: true }));
  assert.ok(await count() > 1_500);
  await set(0);
  const leave = new AbortController();
  let stopped;
  reply = (init) => new Promise((_, fail) => { stopped = init.signal; init.signal.addEventListener("abort", () => fail(init.signal.reason)); setTimeout(() => leave.abort(), 20); });
  await assert.rejects(ask(hello, { signal: leave.signal }));
  for (let i = 0; i < 100 && !stopped?.aborted; i++) await new Promise((done) => setTimeout(done, 10));
  assert.ok(stopped.aborted, "whoever leaves stops the request");
  assert.ok(await count() > 1_500);

  // Many at once near the end: together they stay below 90 percent, although each alone would fit.
  reply = () => Response.json({ usage: { total_tokens: 1_000 } });
  await set(894_000);
  const all = await Promise.all(Array.from({ length: 12 }, () => ask(hello)));
  const through = all.filter((one) => one.status === 200).length;
  assert.ok(through >= 3 && through < 12, `${through} went through`);
  assert.equal(await count(), 894_000 + through * 1_000);
  // Up to the last token, and not one more.
  reply = () => new Response("?");
  await set(0);
  await ask(hello);
  const one = await count();
  await set(900_000 - one);
  assert.deepEqual([(await ask(hello)).status, await count()], [200, 900_000]);
  await set(900_000 - one + 1);
  assert.equal((await ask(hello)).status, 429);
  await pool.query("DELETE FROM lukas_free_tokens");
  const whole = { ...hello, input: "x".repeat(900_000 - one + hello.input.length) };
  assert.equal((await ask({ ...whole, input: whole.input + "x" })).status, 429);
  assert.deepEqual([(await ask(whole)).status, await count()], [200, 900_000]);
  reply = () => Response.json({ usage: { total_tokens: 1_000 } });
  await set(899_990);
  const late = await ask(hello);
  assert.deepEqual([late.status, late.json().error.type], [429, "free_pot"]);
  await pool.query("DELETE FROM lukas_free_tokens");
  assert.equal((await ask({ ...hello, input: "x".repeat(899_000) })).status, 429, "too large for a whole day");
  assert.equal(await count(), 0);

  // Midnight: a new day is full again, and an answer that ends on it counts on both days.
  await pool.query("INSERT INTO lukas_free_tokens VALUES((now() AT TIME ZONE 'UTC')::date - 1,'large',900000)");
  assert.equal((await ask(hello)).status, 200);
  assert.equal(await count(), 1_000);
  await pool.query("DELETE FROM lukas_free_tokens");
  reply = async () => { await pool.query("UPDATE lukas_free_tokens SET day=day-1"); return Response.json({ usage: { total_tokens: 300 } }); };
  const real = pool.query.bind(pool);
  pool.query = async (text, values) => { const result = await real(text, values); if (/RETURNING day/.test(text)) result.rows[0].day = (await real("SELECT ((now() AT TIME ZONE 'UTC')::date-1)::text AS d")).rows[0].d; return result; };
  assert.equal((await ask(hello)).status, 200);
  pool.query = real;
  assert.deepEqual((await pool.query("SELECT tokens::int FROM lukas_free_tokens ORDER BY day")).rows, [{ tokens: 300 }, { tokens: 300 }]);

  // A caller that runs wild is stopped before the database, and no request reaches OpenAI.
  const other = m.express(), wild = [];
  other.use("/api", m.freePot(pool, async () => { wild.push(1); return Response.json({ usage: { total_tokens: 1 } }); }));
  const second = await new Promise((done) => { const it = other.listen(0, "127.0.0.1", () => done(it)); });
  try {
    const at = `http://127.0.0.1:${second.address().port}/api/free/test/v1`, headers = { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" };
    const look = async (given = headers) => { const answer = await fetch(`${at}/usage`, { headers: given }); await answer.text(); return answer.status; };
    for (let i = 0; i < 20; i++) assert.equal(await look({ authorization: "Bearer wrong" }), 401);
    for (let i = 0; i < 6; i++) assert.deepEqual(new Set(await Promise.all(Array.from({ length: 50 }, () => look()))), new Set([200]), "strangers do not use up the minute");
    assert.equal(await look(), 429);
    const late = await fetch(`${at}/responses`, { method: "POST", headers, body: JSON.stringify(hello) });
    assert.deepEqual([late.status, (await late.json()).error.type, wild.length], [429, "free_pot", 0]);
  } finally { second.closeAllConnections(); second.close(); }

  // No other code of Lukas knows the key.
  const src = join(process.cwd(), "artifacts/api-server/src"), names = [];
  for (const [root, files] of [[src, await readdir(src, { recursive: true })], ...await Promise.all(["lib/lukas-core/src", "services/cloud/src"].map(async (one) => [join(process.cwd(), one), await readdir(join(process.cwd(), one), { recursive: true })]))])
    for (const file of files) if (file.endsWith(".ts") && (await readFile(join(root, file), "utf8")).includes("LUKAS_FREE_POT_")) names.push(file);
  assert.deepEqual(names, ["free-pot.ts"]);
  assert.doesNotMatch(await readFile(join(src, "free-pot.ts"), "utf8"), /logger\.\w+\(\{[^}]*(?:req\.body|text|authorization)/, "nothing of the text is logged");
  console.log("Free pot: key and token of its own, only text without private data, never more than 90 percent of a day");
} finally {
  server?.closeAllConnections?.();
  server?.close();
  await pool?.end();
  await fixture?.close();
  await rm(dir, { recursive: true, force: true });
}

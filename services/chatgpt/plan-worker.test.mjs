// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { createRequire } from "node:module";
import { afterEach, test, before, after } from "node:test";

// Load the actual router, turn, toolbox, permission, plan and billing code.
// Node runs this file in its own test process. Replace only external boundaries
// and the Python asset normally imported as raw text by the cloud bundler.
const require = createRequire(import.meta.url);
function fixture(id, exports) {
  const filename = require.resolve(id);
  require.cache[filename] = { id: filename, filename, loaded: true, exports };
}
let externalCalls = 0;
const denied = () => { externalCalls++; throw Error("Unexpected network or model operation"); };
globalThis.fetch = denied;
process.env.LUKAS_CLOUD_MODULES = "all";
process.env.LUKAS_POOL_MODE = "off";
process.env.LUKAS_MCP_ACCESS = "standard";
process.env.LUKAS_ISOLATED_WORKSPACE = "";
process.env.LUKAS_SKILL_MCP = JSON.stringify([
  { id: "fixture", source: "pip", pkg: "fixture==1.2.3", bin: "fixture", read: ["get_note"] },
]);
fixture("../cloud/src/pdf_worker.py", "offline-fixture");
fixture("../cloud/src/memory-encoder.ts", { localEncode: denied });
fixture("../../artifacts/api-server/src/lib/skill-mcp-http.ts", { anonymousMcp: denied, LoginNeeded: class extends Error {} });
fixture("@workspace/lukas-core/model/model-client", { callLukasModel: denied });
fixture("../../artifacts/api-server/src/lib/network-guard.ts", { safeFetch: denied });
fixture("../../artifacts/api-server/src/lib/web-search.ts", { webSearch: denied, braveSearch: denied, rests: denied });
const { Chats } = require("../cloud/src/chat.ts");

afterEach(() => assert.equal(externalCalls, 0, "No hidden model, embedding, MCP or network fallback"));


const { PGlite } = createRequire(new URL("../../lib/db/package.json", import.meta.url))("@electric-sql/pglite");
const { PlanQueue } = require("../cloud/src/plan-queue.ts");
const { PlanWorker } = require("../cloud/src/plan-worker.ts");
const { cloudSchema } = require("../cloud/src/db.ts");
const { planSchema } = require("../cloud/src/plan-schema.ts");
const { communitySchema } = require("../cloud/src/community-schema.ts");
const { poolSchema } = require("../cloud/src/pool-schema.ts");
const { scope } = require("../cloud/src/permission.ts");
const { registerPlanContinuation } = require("../cloud/src/plan-continuation.ts");
const { digest } = require("../cloud/src/secrets.ts");
const pg = new PGlite();
const sql = async (q, args) => {
  const result = await pg.query(q, args);
  return { rows: result.rows, rowCount: result.affectedRows || result.rows.length };
};
const pool = { query: sql, connect: async () => ({ query: sql, release() {} }) };
const rows = async (...args) => (await sql(...args)).rows;
const config = { grants: new Map(), store: true, jobs: true, freeDailyUsd: 10, otherAI: "Synthetic",
  secret: Buffer.alloc(32, 3) };
before(async () => {
  await pg.exec("CREATE SCHEMA cloud; SET search_path=cloud;");
  for (const migration of [cloudSchema, communitySchema, poolSchema, planSchema, planSchema]) await pg.exec(migration);
});
after(async () => pg.close());

async function setup(t, enabled = true) {
  const account = randomUUID(), token = randomUUID(), session = digest(token);
  await sql("INSERT INTO accounts(id,name,ai_scope,ai_allowed_at) VALUES($1,'Offline',$2,now())", [account, scope(config)]);
  await sql("INSERT INTO sessions(account_id,digest,expires_at) VALUES($1,$2,now()+interval '1 hour')", [account, session]);
  const [{ id: conversation }] = await rows("INSERT INTO conversations(account_id,title) VALUES($1,'Offline') RETURNING id", [account]);
  const owner = { account, session, conversation, id: randomUUID() };
  const chats = new Chats(pool, config, { searchMicros: 0, search: denied, open: denied }, {}, undefined, { of: denied });
  const calls = [], permits = [], replies = [];
  const provider = {
    available: async a => a === account,
    permitsContinuation: async (key, _, model) => {
      permits.push(key);
      return key.account === account && key.turn === owner.id && model === "example";
    },
    respond: async (key, request) => {
      calls.push({ key, request });
      const reply = replies.shift();
      if (typeof reply === "function") return reply();
      if (!reply) throw Error("Unexpected model dispatch");
      return reply;
    },
  };
  const q = new PlanQueue(pool, config, chats, provider);
  const fields = { turn: owner.id, content: "Bitte merke das.", attachmentIds: [], model: "example",
    sprache: "de", zone: "Europe/Berlin", useTools: true, useAgents: true, useMemory: true, maxCalls: 8, cloudConsent: true };
  await sql("UPDATE plan_rollout SET enabled=$1,everyone=false,pilot=ARRAY[$2::uuid]", [enabled, account]);
  const start = (patch = {}) => q.submit(owner, { ...fields,...patch }, "de", "Europe/Berlin");
  const status = () => q.status(owner);
  const messages = () => rows("SELECT * FROM messages WHERE conversation_id=$1 ORDER BY id", [conversation]);
  const worker = new PlanWorker(q);
  t.after(async () => {
    await worker.close();
    await chats.endAll(account);
    assert.deepEqual(await rows("SELECT id FROM charges"), []);
    await sql("DELETE FROM accounts WHERE id=$1", [account]);
    assert.deepEqual(await rows("SELECT * FROM plan_work"), []);
  });
  return { q, chats, worker, owner, token, fields, provider, calls, replies, permits, start, status, messages };
}
const answer = { text: "Fertig", calls: [] };
const call = (name, args, id = "tool_1") => ({ text: "", calls: [{ id, name, arguments: JSON.stringify(args) }] });

test("one real PG handoff, duplicate, restart and atomic answer in the same chat", async t => {
  const { q, worker, owner, start, status, messages, replies, calls } = await setup(t);
  const saved = await start();
  assert.equal(saved.state, "queued");
  assert.deepEqual(await start(), saved);
  assert.equal((await messages())[0].modell.planCloud, true);
  assert.equal((await messages())[0].modell.personalTurn, owner.id);
  assert.equal(calls.length, 0);
  replies.push(call("calculate", { left: "2", right: "3", operation: "add" }), answer);
  assert.equal(await worker.runOne(), true);
  assert.equal((await status()).state, "queued");
  await worker.close();
  const next = new PlanWorker(new PlanQueue(pool, config, q.chats, q.provider));
  assert.equal(await next.runOne(), true);
  assert.equal(await next.runOne(), true);
  assert.equal(await next.runOne(), false);
  assert.equal((await status()).state, "completed");
  assert.equal(calls.length, 2);
  assert.equal(calls[1].request.input.at(-1).output, "5");
  assert.deepEqual((await messages()).map(m => m.role), ["user", "assistant"]);
  assert.equal((await start()).state, "completed");
  assert.deepEqual(await rows("SELECT question FROM plan_work"), []);
});

test("rollout, scope and model are server-controlled; client flags do not bypass admission", async t => {
  const { q, owner, start, permits, messages } = await setup(t, false);
  assert.equal(await q.available(owner.account), false);
  await assert.rejects(start());
  assert.equal(permits.length, 0);
  await sql("UPDATE plan_rollout SET enabled=true");
  assert.equal(await q.available(owner.account), true);
  assert.equal(await q.available(randomUUID()), false);
  for (const patch of [{ cloudConsent: false }, { maxCalls: 4000 }, { access_token: "fixture" }, { approved: true },
    { useAgents: "true" }, { maxCalls: 0 }, { turn: randomUUID() }, { attachmentIds: [88] },
    { model: "unapproved" }, { content: "api_key: fixture" }]) await assert.rejects(start(patch));
  assert.deepEqual(await messages(), []);
  await sql("UPDATE accounts SET ai_allowed_at=NULL WHERE id=$1", [owner.account]);
  await assert.rejects(start());
  assert.deepEqual(await messages(), []);
});

test("approval is exact, per session and once only, with the original memory tool and no API charge", async t => {
  const { q, worker, owner, start, status, replies, messages, calls } = await setup(t);
  replies.push(call("save_memory", { fact: "Mein Lieblingsgetränk ist Wasser" }), answer);
  await start();
  await worker.runOne();
  await worker.runOne();
  const waiting = await status();
  assert.equal(waiting.state, "waiting");
  assert.match(waiting.approval.text, /Lieblingsgetränk/);
  const proof = waiting.approval.id;
  assert.equal(await worker.runOne(), false);
  assert.deepEqual(await rows("SELECT * FROM facts"), []);
  for (const patch of [{ account: randomUUID() }, { session: "other" }, { conversation: 99999 }]) {
    const other = { ...owner, ...patch };
    assert.deepEqual(await q.status(other), { state: "none" });
    await assert.rejects(q.decide(other, proof, true));
    assert.equal(await q.stop(other.account, other.conversation, other.id, other.session), false);
  }
  await assert.rejects(q.decide(owner, randomUUID(), true));
  assert.equal((await q.decide(owner, proof, true)).state, "queued");
  await assert.rejects(q.decide(owner, proof, true));
  await worker.runOne();
  assert.equal((await rows("SELECT * FROM facts WHERE account_id=$1", [owner.account])).length, 1);
  await worker.runOne();
  assert.equal((await status()).state, "completed");
  assert.deepEqual((await messages()).map(m => m.steps.length), [0,1]);
  assert.equal(calls.length, 2);
});

for (const disposition of ["denied", "expired"]) test(disposition + " consent never runs the action", async t => {
  const { q, worker, owner, start, status, replies, calls } = await setup(t);
  replies.push(call("save_memory", { fact: "Unapproved" }), answer);
  await start();
  await worker.runOne();
  await worker.runOne();
  const { approval } = await status();
  if (disposition === "expired") {
    await sql("UPDATE plan_runs SET decision_until=now()-interval '1 second'");
    await assert.rejects(q.decide(owner, approval.id, true));
    await q.recover();
  } else await q.decide(owner, approval.id, false);
  await worker.runOne();
  await worker.runOne();
  assert.deepEqual(await rows("SELECT * FROM facts"), []);
  assert.equal((await status()).state, "completed");
  assert.match(calls[1].request.input.at(-1).output, /denied/);
});

test("safe lease recovery, exclusive ownership and a crash after dispatch", async t => {
  const { q, worker, start, status, calls } = await setup(t);
  await start();
  const [a, b] = await Promise.all([q.claim(), q.claim()]);
  assert.equal([a,b].filter(Boolean).length, 1);
  const first = a ?? b;
  assert.equal(Buffer.from(first.sealed).includes(Buffer.from("example")), false);
  assert.throws(() => q.open({ ...first, account_id: randomUUID() }));
  assert.throws(() => q.open({ ...first, revision: first.revision + 1 }));
  await sql("UPDATE plan_runs SET lease_until=now()-interval '30 seconds'");
  await q.recover();
  assert.equal((await status()).state, "queued");
  const second = await q.claim();
  assert.notEqual(first.lease, second.lease);
  await assert.rejects(worker.heartbeat(first));
  await sql("UPDATE plan_runs SET dispatched=true,lease_until=now()-interval '30 seconds'");
  await q.recover();
  assert.equal((await status()).state, "uncertain");
  assert.equal(await worker.runOne(), false);
  assert.equal(calls.length, 0);
});

for (const reason of ["logout","disconnect","consent","lock","emergency","rollout","session expired","deadline"]) {
  test("revocation is durable after " + reason, async t => {
    const { worker, q, owner, start, calls, status } = await setup(t);
    await start();
    if (reason === "disconnect") await sql("UPDATE sessions SET plan_stopped_at=clock_timestamp() WHERE digest=$1", [owner.session]);
    if (reason === "logout") await sql("DELETE FROM sessions WHERE digest=$1", [owner.session]);
    if (reason === "consent") await sql("UPDATE accounts SET ai_scope=NULL,ai_allowed_at=NULL");
    if (reason === "lock") {
      await sql("UPDATE conversations SET lock_hash='locked'");
      await sql("UPDATE conversations SET lock_hash=NULL");
    }
    if (reason === "emergency") {
      await sql("UPDATE accounts SET stopped_at=now()");
      await sql("UPDATE accounts SET stopped_at=NULL");
    }
    if (reason === "rollout") {
      await sql("UPDATE plan_rollout SET enabled=false");
      await sql("UPDATE plan_rollout SET enabled=true");
    }
    if (reason === "session expired") await sql("UPDATE sessions SET expires_at=now()-interval '1 second'");
    if (reason === "deadline") await sql("UPDATE plan_runs SET expires_at=now()-interval '1 second'");
    await q.recover();
    assert.equal((await status()).state, "stopped");
    assert.equal(await worker.runOne(), false);
    assert.deepEqual(await rows("SELECT * FROM plan_work"), []);
    assert.deepEqual(calls, []);
  });
}

test("late answer loses to explicit stop and cannot be published, including across replicas", async t => {
  const { q, worker, owner, start, status, replies, messages } = await setup(t);
  const replica = new PlanQueue(pool, config, new Chats(pool, config, {}, {}), q.provider);
  replies.push(async () => {
    assert.equal(await replica.stop(owner.account, owner.conversation, randomUUID()), false);
    assert.equal(await replica.stop(owner.account, owner.conversation, owner.id), true);
    return answer;
  });
  await start();
  await worker.runOne();
  assert.equal((await status()).state, "stopped");
  assert.equal((await messages()).length, 1);
  assert.equal(await worker.runOne(), false);
});

test("loss of a provider reply fails closed, without replay or paid fallback", async t => {
  const { worker, start, calls, messages, status, replies } = await setup(t);
  replies.push(() => { throw Error("Provider reply lost"); });
  await start();
  await worker.runOne();
  assert.equal((await status()).state, "uncertain");
  assert.equal(await worker.runOne(), false);
  assert.equal((await start()).state, "uncertain");
  assert.equal(calls.length, 1);
  assert.equal((await messages()).length, 1);
});

test("a stale entitlement cancels the next step before the provider sees the conversation", async t => {
  const { worker, start, calls, status, provider } = await setup(t);
  await start();
  provider.permitsContinuation = async () => false;
  await worker.runOne();
  assert.equal((await status()).state, "failed");
  assert.equal(calls.length, 0);
});

test("authenticated HTTP contract handles missing ack and exact stop in one chat", async t => {
  const { q, owner, token, fields, messages } = await setup(t);
  const routes = {};
  registerPlanContinuation({ get: (path, fn) => { routes[path] = fn; }, post: (path, fn) => { routes[path] = fn; } }, q, () => "Europe/Berlin");
  const invoke = async (path, body = {}, identity = {}) => {
    const result = { code: 200, status(v) { this.code = v; return this; }, set() { return this; }, json(v) { this.data = v; } };
    await routes["/api/cloud/" + path]({ body, account: owner.account, token, params: { id: String(owner.conversation) }, ...identity },result);
    return result;
  };
  assert.equal((await invoke("plan-continuation")).data.available, true);
  assert.equal((await invoke("direct/:id/handoff", { ...fields, grant: true })).code, 400);
  const submitted = await invoke("direct/:id/handoff", fields);
  assert.equal(submitted.code, 202);
  assert.deepEqual((await invoke("plan-continuation/:id")).data, submitted.data);
  assert.deepEqual((await invoke("plan-continuation/:id", {}, { token: randomUUID() })).data, {state:"none"});
  assert.equal((await invoke("plan-continuation/:id/stop", { turn: owner.id })).data.state, "stopped");
  assert.equal((await messages()).length, 1);
});

test("model, helper, memory and final answer across the signed service boundary without a network", async t => {
  const { owner, chats, fields, messages } = await setup(t);
  const { createPlanBroker } = require("../cloud/src/plan-broker.ts");
  const { configuredPlanProvider } = require("../cloud/src/plan-provider.ts");
  const { responsesVendor } = require("../cloud/src/plan-responses-vendor.ts");
  const link = randomUUID(), inputs = [];
  const env = {};
  const pair = () => generateKeyPairSync("ed25519");
  const client = pair(), broker = pair();
  const pem = key => key.export({ type: key.type === "public" ? "spki" : "pkcs8", format: "pem" });
  for (const [prefix, signer, target, key] of [
    ["LUKAS_CLOUD_PLAN_", client, broker, "BROKER_KEY"], ["LUKAS_BROKER_PLAN_", broker, client, "CLIENT_KEY"],
  ]) {
    env[prefix+"ENABLED"] = "on";
    env[prefix+"ORIGIN"] = "https://approved.example";
    env[prefix+"CLIENT"] = "offline";
    env[prefix+"MODELS"] = fields.model;
    env[prefix+"SIGNING_KEY"] = pem(signer.privateKey);
    env[prefix+key] = pem(target.publicKey);
  }
  const action = (name, args) => ({ type: "function_call", namespace: "lukas", name,
    call_id: "call_" + name, arguments: JSON.stringify(args), status: "completed" });
  const result = text => ({ type: "message", role: "assistant", content: [{ type: "output_text", text }] });
  const script = [
    action("ask_subagent", {task: "Suche die gespeicherte Farbe."}),
    action("search_memory", {query:"Farbe"}),
    result("Blau"), result("Die Farbe ist Blau."),
  ];
  await sql("INSERT INTO facts(account_id,text) VALUES($1,'Die Farbe ist Blau')", [owner.account]);
  const vendor = responsesVendor({
    async inspect({account}) {
      return account === owner.account && { account, link, version: 1, billing:"chatgpt_subscription_only",
        cloud:true, expiresAt:Date.now()+60_000, models:[fields.model] };
    },
    async dispatch(permission, expected, request) {
      assert.equal(request.headers.has("authorization"), false);
      assert.equal(permission.account, owner.account);
      assert.equal(expected.link, link);
      const data = await request.json();
      inputs.push(data);
      const response = {type:"response.completed",response:{status:"completed",output:[script.shift()]}};
      return new Response("data: "+JSON.stringify(response)+"\n\n",{headers:{"Content-Type":"text/event-stream"}});
    },
  });
  const listener = await createPlanBroker({query: (q, args) => q.includes("CREATE TABLE") ? pg.exec(q) : sql(q, args)}, vendor, env);
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(new URL(url).origin, "https://approved.example");
    const req = Object.assign(Readable.from([Buffer.from(init.body)]),
      { url:new URL(url).pathname, headers:init.headers, method:init.method });
    const res = Object.assign(new EventEmitter(), {
      setHeader() {}, writeHead(code, headers) { this.statusCode=code; this.headers=headers; },
      end(value) { this.body=value; },
    });
    await listener(req, res);
    return new Response(res.body, { status:res.statusCode, headers:res.headers });
  });
  const q = new PlanQueue(pool, config, chats, configuredPlanProvider(env));
  assert.equal(await q.available(owner.account), true);
  await q.submit(owner, fields, "de", fields.zone);
  for (let n=0; n<9; n++) if (!await new PlanWorker(q).runOne()) break;
  const status = await q.status(owner);
  assert.equal(status.state, "completed");
  assert.deepEqual([status.calls,status.tools,status.helpers], [4,2,1]);
  assert.equal(inputs.length, 4);
  assert.equal(inputs[0].input.at(-1).content, fields.content);
  assert.equal(inputs[1].input.length, 1);
  assert.match(inputs[2].input.at(-1).output, /Blau/);
  assert.equal((await messages()).at(-1).content,"Die Farbe ist Blau.");
  assert.deepEqual(await rows("SELECT * FROM plan_work"), []);
});

test("an explicit stop can overtake a slow admission on another replica", async t => {
  const { owner, provider, start, messages, worker } = await setup(t);
  const second = new PlanQueue(pool, config, new Chats(pool, config, {}, {}), provider);
  provider.permitsContinuation = async () => {
    await second.stop(owner.account, owner.conversation, owner.id, owner.session);
    return true;
  };
  await assert.rejects(start());
  assert.deepEqual(await messages(), []);
  assert.equal(await worker.runOne(), false);
});

test("a queued plan task fences phone and ordinary sends from a different replica", async t => {
  const { owner, start, fields, messages } = await setup(t);
  await start();
  const replica = new Chats(pool, config, {}, {});
  const { cloudConsent, useAgents, maxCalls, ...device } = fields;
  const other = { ...owner, id: randomUUID() };
  await assert.rejects(replica.direct(other, "start", { ...device, turn:other.id }, "de", fields.zone,
    new AbortController().signal), e => e.status === 409);
  await assert.rejects(replica.save({ ...owner, language: "de", files: [] }, "other", "Offline"), e => e.status === 409);
  assert.equal((await messages()).length, 1);
});

test("the chat list shows work between steps and sorts by last activity, not creation date", async t => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("../cloud/src/app.ts", import.meta.url), "utf8");
  const query = source.match(/`(SELECT c\.id, c\.title, EXISTS\(SELECT 1 FROM plan_runs[^`]+LIMIT 500)`/)[1];
  const { start, owner } = await setup(t);
  await sql("UPDATE conversations SET created_at=now()-interval '2 days' WHERE id=$1",[owner.conversation]);
  await sql("INSERT INTO conversations(account_id,title,created_at) VALUES($1,'Newer chat',now()-interval '1 day')", [owner.account]);
  await start();
  const recent = await rows(query, [owner.account]);
  assert.equal(recent[0].id,owner.conversation);
  assert.equal(recent[0].plan_active, true);
  assert.equal(recent[1].plan_active, false);
});

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { strict as assert } from "node:assert";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { createRequire } from "node:module";
import { Readable } from "node:stream";
import test, { after } from "node:test";
import { configuredPlanProvider } from "../cloud/src/plan-provider.ts";
import { createPlanBroker } from "../cloud/src/plan-broker.ts";

const { PGlite } = createRequire(new URL("../../lib/db/package.json", import.meta.url))("@electric-sql/pglite");
const db = new PGlite();
after(() => db.close());
const pool = { query: (sql, args) => sql.includes("CREATE TABLE") ? db.exec(sql) : db.query(sql, args) };
const app = generateKeyPairSync("ed25519"), broker = generateKeyPairSync("ed25519");
const pem = key => key.export({ type: key.type === "public" ? "spki" : "pkcs8", format: "pem" });
const origin = "https://approved.example", client = "local-test", model = "approved-model";
const env = {
  LUKAS_CLOUD_PLAN_ENABLED: "on", LUKAS_CLOUD_PLAN_CLIENT: client, LUKAS_CLOUD_PLAN_ORIGIN: origin,
  LUKAS_CLOUD_PLAN_SIGNING_KEY: pem(app.privateKey), LUKAS_CLOUD_PLAN_BROKER_KEY: pem(broker.publicKey),
  LUKAS_CLOUD_PLAN_MODELS: model,
  LUKAS_BROKER_PLAN_ENABLED: "on", LUKAS_BROKER_PLAN_CLIENT: client, LUKAS_BROKER_PLAN_ORIGIN: origin,
  LUKAS_BROKER_PLAN_SIGNING_KEY: pem(broker.privateKey), LUKAS_BROKER_PLAN_CLIENT_KEY: pem(app.publicKey),
  LUKAS_BROKER_PLAN_MODELS: model,
};
const prompt = { step: "root:1", model, instructions: "answer", input: [{ role: "user", content: "confidential-fixture" }], tools: [] };
const result = { text: "done", calls: [] };
const signal = new AbortController().signal;
const unavailable = /^Error: chatgpt_cloud_provider_unavailable$/;

// Real listener, JWTs and SQL. No sockets or external model calls.
async function send(listener, url, init) {
  const req = Object.assign(Readable.from([Buffer.from(init.body)]), {
    url: new URL(url).pathname, headers: init.headers, method: init.method,
  });
  const headers = {};
  const res = Object.assign(new EventEmitter(), {
    setHeader(name, value) { headers[name] = value; },
    writeHead(status, fields) { this.statusCode = status; Object.assign(headers, fields); },
    end(value) { this.body = value; },
  });
  await listener(req, res);
  return new Response(res.body, { status: res.statusCode, headers });
}

async function setup(t, overrides = {}) {
  const key = { account: randomUUID(), turn: randomUUID(), conversation: 7, message: 30, revision: 1 };
  const deliveries = [], calls = [];
  const vendor = {
    binding: async permission => permission.account === key.account ? "link-v1" : undefined,
    respond: async (permission, version, received) => {
      deliveries.push({ permission, version, received });
      return result;
    },
    ...overrides,
  };
  const listener = await createPlanBroker(pool, vendor, env);
  const handler = { current: listener, transform: init => init };
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push({ url, init });
    return send(handler.current, url, handler.transform(init));
  });
  return { listener, key, deliveries, vendor, provider: configuredPlanProvider(env), handler, calls };
}

test("no listener or schema access until configured with an independent vendor", async () => {
  const blocked = { query: assert.fail };
  assert.equal(await createPlanBroker(blocked, undefined, env), undefined);
  assert.equal(await createPlanBroker(blocked, {}, env), undefined);
  const vendor = { binding: assert.fail, respond: assert.fail };
  assert.equal(await createPlanBroker(blocked, vendor, { ...env, LUKAS_BROKER_PLAN_ENABLED: "off" }), undefined);
  assert.equal(await createPlanBroker(blocked, vendor, { ...env, LUKAS_BROKER_PLAN_SIGNING_KEY: undefined }), undefined);
});

test("signed admission, concurrent workers, restart and replay share one durable step receipt", async t => {
  const { listener, provider, key, deliveries, vendor, calls, handler } = await setup(t);
  assert.equal(await provider.available(key.account, signal), true);
  assert.equal(await provider.available(randomUUID(), signal), false);
  await assert.rejects(provider.respond(key, prompt, signal), unavailable);
  assert.equal(await provider.permitsContinuation(key, signal, model), true);
  const replies = await Promise.allSettled([provider.respond(key, prompt, signal), provider.respond(key, prompt, signal)]);
  assert.deepEqual(replies.filter(x => x.status === "fulfilled").map(x => x.value), [result]);
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].version, "link-v1");
  assert.deepEqual(deliveries[0].received, prompt);
  const { url, init } = calls.find(c => c.url.endsWith("/execute"));
  assert.equal((await send(listener, url, init)).status, 403);
  handler.current = await createPlanBroker(pool, vendor, env);
  await assert.rejects(provider.respond(key, prompt, signal), unavailable);
  assert.equal(deliveries.length, 1);
  const next = { ...key, revision: 2 };
  assert.equal(await provider.permitsContinuation(next, signal, model), true);
  assert.deepEqual(await provider.respond(next, { ...prompt, step: "root:2" }, signal), result);
  assert.equal(deliveries.length, 2);
  assert.notEqual(deliveries[0].permission.idempotencyKey, deliveries[1].permission.idempotencyKey);
  const rows = (await db.query("SELECT * FROM plan_broker_receipts")).rows;
  assert.ok(rows.length && rows.every(r => /^[0-9a-f]{64}$/.test(r.receipt) && (!r.binding || /^[0-9a-f]{64}$/.test(r.binding))));
});

test("changing the linked subject, conversation, admission or signed bytes cannot dispatch", async t => {
  const { provider, key, deliveries, vendor, handler } = await setup(t);
  assert.equal(await provider.permitsContinuation(key, signal, model), true);
  assert.equal(await provider.permitsContinuation({ ...key, conversation: 8 }, signal, model), false);
  assert.equal(await provider.permitsContinuation({ ...key, message: 40 }, signal, model), false);
  handler.transform = init => init.headers.authorization ? { ...init, body: init.body.replace("fixture", "changed") } : init;
  await assert.rejects(provider.respond(key, prompt, signal), unavailable);
  handler.transform = init => init.headers.authorization ?
    { ...init, headers: { ...init.headers, "idempotency-key": "wrong" } } : init;
  await assert.rejects(provider.respond(key, prompt, signal), unavailable);
  handler.transform = init => init;
  vendor.binding = async () => "link-v2";
  assert.equal(await provider.permitsContinuation(key, signal, model), false);
  await assert.rejects(provider.respond(key, prompt, signal), unavailable);
  vendor.binding = async () => undefined;
  assert.equal(await provider.available(key.account, signal), false);
  assert.equal(deliveries.length, 0);
});

test("revoked between grant and send, invalid client proof or swapped service keys are denied", async t => {
  const { provider, key, deliveries, vendor, calls, handler } = await setup(t);
  assert.equal(await provider.permitsContinuation(key, signal, model), true);
  const original = vendor.binding;
  handler.transform = init => {
    if (init.headers.authorization) vendor.binding = async () => undefined;
    return init;
  };
  await assert.rejects(provider.respond(key, prompt, signal), unavailable);
  assert.ok(calls.at(-1).init.headers.authorization);
  vendor.binding = original;
  handler.transform = init => ({ ...init, body: "fake" });
  assert.equal(await provider.available(key.account, signal), false);
  handler.transform = init => init;
  handler.current = await createPlanBroker(pool, vendor, { ...env,
    LUKAS_BROKER_PLAN_CLIENT_KEY: pem(generateKeyPairSync("ed25519").publicKey) });
  assert.equal(await provider.available(key.account, signal), false);
  assert.equal(deliveries.length, 0);
});

test("lost vendor result stays consumed even on a newly signed request", async t => {
  let starts = 0;
  const { provider, key } = await setup(t, { respond: async () => { starts++; throw Error("not public"); } });
  assert.equal(await provider.permitsContinuation(key, signal, model), true);
  await assert.rejects(provider.respond(key, prompt, signal), unavailable);
  await assert.rejects(provider.respond(key, prompt, signal), unavailable);
  assert.equal(starts, 1);
});

test("offline activation checks match public settings without opening a socket or exposing keys", async t => {
  const { planPreflight } = await import("../cloud/src/plan-preflight.ts");
  t.mock.method(globalThis, "fetch", assert.fail);
  const stage = { ...env, DATABASE_URL:"postgres://never-open.invalid/test", LUKAS_CLOUD_SECRET: Buffer.alloc(32, 1).toString("base64"),
    LUKAS_BROKER_PLAN_DATABASE_URL:"postgres://never-open.invalid/other", LUKAS_BROKER_PLAN_PORT:"8123",
    LUKAS_CLOUD_PLAN_ENABLED:"off", LUKAS_BROKER_PLAN_ENABLED:"off" };
  const worker = await planPreflight("worker", stage);
  const brokerStatus = await planPreflight("broker", stage);
  assert.equal(worker.configurationComplete, true);
  assert.deepEqual(brokerStatus.problems, ["missing_or_changed_grant_module"]);
  assert.match(worker.pairing, /^[0-9a-f]{64}$/);
  assert.equal(worker.pairing, brokerStatus.pairing);
  assert.notEqual(worker.pairing, (await planPreflight("worker", { ...stage, LUKAS_CLOUD_PLAN_CLIENT:"other" })).pairing);
  assert.equal((await planPreflight("worker", env)).configurationComplete, false);
  assert.doesNotMatch(JSON.stringify([worker,brokerStatus]), /PRIVATE KEY|never-open|approved\.example/);
  assert.equal(stage.LUKAS_CLOUD_PLAN_ENABLED,"off");
});

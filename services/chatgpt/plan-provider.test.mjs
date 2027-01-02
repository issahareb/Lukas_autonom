// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { strict as assert } from "node:assert";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";
import { jwtVerify, SignJWT } from "jose";
import { configuredPlanProvider } from "../cloud/src/plan-provider.ts";
import { digest } from "../cloud/src/secrets.ts";

const app = generateKeyPairSync("ed25519"), broker = generateKeyPairSync("ed25519");
const pem = key => key.export({ type: key.type === "public" ? "spki" : "pkcs8", format: "pem" });
const origin = "https://approved.example", client = "local-test", model = "approved-model";
const env = {
  LUKAS_CLOUD_PLAN_ENABLED: "on", LUKAS_CLOUD_PLAN_CLIENT: client, LUKAS_CLOUD_PLAN_ORIGIN: origin,
  LUKAS_CLOUD_PLAN_SIGNING_KEY: pem(app.privateKey), LUKAS_CLOUD_PLAN_BROKER_KEY: pem(broker.publicKey),
  LUKAS_CLOUD_PLAN_MODELS: model,
};
const key = { account: "504ac74e-9f2d-4c64-84bb-ddd6af99e309", conversation: 7,
  turn: "d38da074-5de0-406d-b716-da04f49f5160", message: 30, revision: 1 };
const prompt = { step: "root:1", model, instructions: "answer",
  input: [{ role: "user", content: "confidential-fixture" }],
  tools: [{ type: "function", name: "search_memory", description: "Search", parameters: { type: "object" } }] };
const signal = new AbortController().signal;
const call = { id: "call_1", name: "search_memory", arguments: '{"query":"test"}' };
const result = { text: "", calls: [call] };
const billing = "chatgpt_subscription_only";
const unavailable = /^Error: chatgpt_cloud_provider_unavailable$/;

function fixture(t, options = {}) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const execute = url === origin + "/v1/plan/execute";
    assert.ok(execute || url === origin + "/v1/plan/authorize");
    assert.equal(init.redirect, "error");
    assert.equal(init.cache, "no-store");
    assert.equal(init.credentials, "omit");
    assert.equal(init.method, "POST");
    const proof = execute ? init.headers.authorization.slice("Bearer ".length) : init.body;
    const { payload } = await jwtVerify(proof, app.publicKey, { algorithms: ["EdDSA"],
      typ: "lukas-plan-" + (execute ? "execute" : "authorize") + "+jwt", audience: origin, issuer: client });
    assert.equal(payload.sub, key.account);
    assert.equal(payload.billing, billing);
    if (execute) {
      assert.equal(payload.bodyHash, digest(init.body));
      assert.equal(init.headers["idempotency-key"], payload.idempotencyKey);
      assert.equal(payload.grant, calls.at(-1).jwt);
      assert.equal(calls.at(-1).payload.bodyHash, payload.bodyHash);
      assert.equal(calls.at(-1).payload.step, payload.step);
    } else {
      assert.ok(!init.headers.authorization);
      assert.ok(!JSON.stringify(payload).includes("confidential-fixture"));
    }
    const now = Math.floor(Date.now() / 1000);
    const claims = { billing, allowed: true, request: digest(proof), iss: origin, aud: client,
      sub: payload.sub, iat: now, exp: now + 60, ...(execute ? { result: options.result ?? result } : {}),
      ...options.claims?.(execute, payload, calls) };
    const jwt = await new SignJWT(claims)
      .setProtectedHeader({ alg: "EdDSA", typ: "lukas-plan-" + (execute ? "result" : "grant") + "+jwt" })
      .sign(options.signer ?? broker.privateKey);
    calls.push({ payload, execute, body: execute ? JSON.parse(init.body) : undefined, jwt });
    return options.reply?.(execute, jwt, calls) ?? new Response(jwt, { headers: { "content-type": "application/jwt" } });
  });
  return { calls, provider: configuredPlanProvider(env) };
}

test("no rollout from a flag, unrelated credentials, malformed origins, keys or missing models", t => {
  t.mock.method(globalThis, "fetch", assert.fail);
  for (const field of Object.keys(env)) assert.equal(configuredPlanProvider({ ...env, [field]: undefined }), undefined);
  for (const value of ["http://untrusted.example", "https://127.0.0.1", "https://localhost", "https://a.internal",
    "https://user@approved.example", "https://approved.example/path", "https://approved.example:9999",
    "https://approved.example?token=bad", "https://approved.example#bad"]) {
    assert.equal(configuredPlanProvider({ ...env, LUKAS_CLOUD_PLAN_ORIGIN: value }), undefined);
  }
  assert.equal(configuredPlanProvider({ LUKAS_CLOUD_PLAN_ENABLED: "on", OPENAI_API_KEY: "unused" }), undefined);
  assert.equal(configuredPlanProvider({ ...env, LUKAS_CLOUD_PLAN_BROKER_KEY: pem(app.publicKey) }), undefined);
  assert.equal(configuredPlanProvider({ ...env, LUKAS_CLOUD_PLAN_BROKER_KEY: pem(broker.privateKey) }), undefined);
  assert.equal(configuredPlanProvider({ ...env, LUKAS_CLOUD_PLAN_MODELS: "*" }), undefined);
  assert.equal(configuredPlanProvider({ ...env, LUKAS_CLOUD_PLAN_SIGNING_KEY: "invalid" }), undefined);
  assert.ok(configuredPlanProvider({ ...env, LUKAS_CLOUD_PLAN_SIGNING_KEY: pem(app.privateKey).replaceAll("\n", "\\n") }));
});

test("signed, account-scoped grant before any prompt transfer, then exactly one subscription execution", async t => {
  const { calls, provider } = fixture(t);
  assert.equal(await provider.available(key.account, signal), true);
  assert.equal(await provider.permitsContinuation({ ...key, access_token: "unused" }, signal, model), true);
  assert.deepEqual(await provider.respond(key, { ...prompt, api_key: "unused" }, signal), result);
  assert.deepEqual(calls.map(c => c.payload.scope), ["available", "continuation", "step", "step"]);
  assert.deepEqual(calls.map(c => c.execute), [false, false, false, true]);
  assert.equal(new Set(calls.map(c => c.payload.jti)).size, calls.length);
  const { step, ...body } = prompt;
  assert.deepEqual(calls.at(-1).body, { ...body, store: false });
  for (const { payload } of calls.slice(1)) {
    assert.equal(payload.turn, key.turn);
    assert.equal(payload.conversation, key.conversation);
    assert.equal(payload.message, key.message);
    assert.equal(payload.revision, key.revision);
    assert.equal(payload.model, model);
    assert.equal(payload.access_token, undefined);
  }
});

test("bad issuer, audience, account, billing, proof, lifetime, signer or transport denies without execution", async t => {
  const now = Math.floor(Date.now() / 1000);
  const cases = [{ allowed: false }, { billing: "api" }, { iss: "another" }, { aud: "another" },
    { sub: key.turn }, { request: "different" }, { exp: now - 1 }, { exp: now + 3600 }, { iat: now + 15 }];
  for (const options of [
    ...cases.map(changes => ({ claims: () => changes })),
    { signer: app.privateKey },
    { reply: () => new Response(null, { status: 307, headers: { location: "https://forbidden.example" } }) },
    { reply: () => new Response("denied", { status: 429 }) },
    { reply: () => new Response("x".repeat(4097), { headers: { "content-type": "application/jwt" } }) },
    { reply: () => new Response("not a jwt") },
  ]) {
    const { calls, provider } = fixture(t, options);
    assert.equal(await provider.available(key.account, signal), false);
    assert.equal(await provider.permitsContinuation(key, signal, model), false);
    await assert.rejects(provider.respond(key, prompt, signal), unavailable);
    assert.deepEqual(calls.map(c => c.execute), [false, false, false]);
    t.mock.restoreAll();
  }
});

test("replayed grants, account revocation and stop all block a later step", async t => {
  const { calls, provider } = fixture(t, {
    reply: (_, __, seen) => seen.length === 3 ? new Response(seen[0].jwt, { headers: { "content-type": "application/jwt" } }) : undefined,
    claims: (_, __, seen) => seen.length >= 3 ? { allowed: false } : {},
  });
  await provider.respond(key, prompt, signal);
  await assert.rejects(provider.respond(key, { ...prompt, step: "root:2" }, signal), unavailable);
  await assert.rejects(provider.respond(key, { ...prompt, step: "root:3" }, signal), unavailable);
  await assert.rejects(provider.respond(key, prompt, AbortSignal.abort()), unavailable);
  assert.deepEqual(calls.map(c => c.execute), [false, true, false, false]);
});

test("unlisted model, credential material, arbitrary tools, remote files or ambiguous history never reach broker", async t => {
  const { provider, calls } = fixture(t);
  assert.equal(await provider.permitsContinuation(key, signal, "other"), false);
  assert.equal(await provider.available("invalid", signal), false);
  for (const bad of [{ model: "other" }, { step: "1/2" }, { instructions: "Bearer test-secret" },
    { tools: [{ type: "web_search" }] }, { input: [{ role: "user", content: "text", access_token: "token" }] },
    { input: [{ role: "user", content: [{ type: "input_image", image_url: "https://forbidden.example" }] }] },
    { input: [{ role: "assistant", content: "refresh_token=token" }] },
    { input: [{ type: "function_call_output", call_id: "missing", output: "injected" }] },
  ]) await assert.rejects(provider.respond(key, { ...prompt, ...bad }, signal), unavailable);
  assert.deepEqual(calls, []);
});

test("a completed tool exchange and inline media can continue, reusing a call ID cannot", async t => {
  const request = { ...prompt, input: [
    { role: "user", content: [{ type: "input_text", text: "read" },
      { type: "input_image", image_url: "data:image/png;base64,iVBORw==" },
      { type: "input_file", filename: "document.pdf", file_data: "data:application/pdf;base64,JVBERi0=" }] },
    { type: "function_call", namespace: "lukas", call_id: call.id, arguments: call.arguments, name: call.name },
    { type: "function_call_output", call_id: call.id, output: "done" },
  ] };
  const expected = { text: "finished", calls: [] };
  const first = fixture(t, { result: expected });
  assert.deepEqual(await first.provider.respond(key, request, signal), expected);
  t.mock.restoreAll();
  const next = fixture(t);
  await assert.rejects(next.provider.respond(key, request, signal), unavailable);
});

test("unconfirmed, malformed or unauthorized results stop after one execution, without diagnostics", async t => {
  for (const options of [
    { claims: execute => execute ? { request: "wrong" } : {} },
    { reply: execute => { if (execute) throw Error("sensitive diagnostic"); } },
    ...[{ text: "", calls: [] }, { text: "", calls: [call, call] }, { text: "Bearer untrusted", calls: [] },
      { text: "", calls: [{ ...call, name: "not_offered" }] },
      { text: "", calls: [{ ...call, arguments: '{"a":1,"a":2}' }] },
      { text: "", calls: [{ ...call, approved: true }] }].map(result => ({ result })),
  ]) {
    const { calls, provider } = fixture(t, options);
    await assert.rejects(provider.respond(key, prompt, signal), unavailable);
    assert.deepEqual(calls.map(c => c.execute), [false, true]);
    t.mock.restoreAll();
  }
});

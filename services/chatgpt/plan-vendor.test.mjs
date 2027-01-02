// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { startPlanBroker } from "../cloud/src/plan-broker-service.ts";
import { responsesVendor } from "../cloud/src/plan-responses-vendor.ts";
import { planWire } from "../cloud/src/plan-provider.ts";
import { digest } from "../cloud/src/secrets.ts";

const account = randomUUID(), model = "approved-model", link = randomUUID();
const grant = { account, link, version: 3, expiresAt: Date.now() + 120_000,
  models: [model], billing: "chatgpt_subscription_only", cloud: true };
const prompt = { step: "root:1", model, instructions: "answer", input: [{ role: "user", content: "question" }],
  tools: [{ type: "function", name: "search_memory", description: "Search", parameters: { type: "object" } }] };
const step = { account, turn: randomUUID(), conversation: 7, message: 30, revision: 1, scope: "step",
  step: prompt.step, model, bodyHash: digest(planWire.prepare(prompt).body), idempotencyKey: "fixture" };
const signal = new AbortController().signal;
const error = /^Error: chatgpt_cloud_grant_unavailable$/;
const final = output => ({ type: "response.completed", response: { status: "completed", output } });
const message = { type: "message", role: "assistant", content: [{ type: "output_text", text: "Grüße" }] };
const call = { type: "function_call", namespace: "lukas", call_id: "call_1", name: "search_memory", arguments: '{"q":"ok"}' };
const event = data => "data: " + JSON.stringify(data) + "\n\n";
const sse = raw => new Response(raw, { headers: { "content-type": "text/event-stream; charset=utf-8" } });
const binding = digest(JSON.stringify({ account, link, version: grant.version }));

test("no executable service without the isolated approved deployment", async t => {
  t.mock.method(globalThis, "fetch", assert.fail);
  assert.equal(await startPlanBroker({ OPENAI_API_KEY: "unused", ACCESS_TOKEN: "unused" }), undefined);
  await assert.rejects(startPlanBroker({ LUKAS_BROKER_PLAN_ENABLED: "on" }), /broker_unavailable/);
  assert.throws(() => responsesVendor({}), error);
});

test("approval must be fresh, subscription-only and scoped to the current account and model", async () => {
  for (const changes of [{ account: randomUUID() }, { models: ["other"] }, { cloud: false }, { billing: "api" },
    { expiresAt: Date.now() - 1 }, { access_token: "unused" }, { version: 0 }, { link: "invalid" }]) {
    const vendor = responsesVendor({ inspect: async () => ({ ...grant, ...changes }), dispatch: assert.fail });
    assert.equal(await vendor.binding(step, signal), undefined);
    await assert.rejects(vendor.respond(step, binding, prompt, signal), error);
  }
  const vendor = responsesVendor({ inspect: async () => grant, dispatch: assert.fail });
  assert.equal(await vendor.binding({ account, scope: "available", models: ["other", model] }, signal), binding);
  assert.equal(await vendor.binding(step, AbortSignal.abort()), undefined);
});

test("relinking, a revoked grant or a changed prompt prevents dispatch", async () => {
  let current = grant;
  const vendor = responsesVendor({ inspect: async () => current, dispatch: assert.fail });
  const first = await vendor.binding(step, signal);
  assert.equal(first, binding);
  await assert.rejects(vendor.respond(step, first, { ...prompt, instructions: "changed" }, signal), error);
  current = { ...grant, version: grant.version + 1 };
  await assert.rejects(vendor.respond(step, first, prompt, signal), error);
  current = undefined;
  await assert.rejects(vendor.respond(step, first, prompt, signal), error);
});

test("only injected authenticated dispatch receives a fixed stateless request and a matched link", async t => {
  t.mock.method(globalThis, "fetch", assert.fail);
  let dispatch;
  const vendor = responsesVendor({ inspect: async () => grant, dispatch: async (permission, expected, request) => {
    dispatch = { permission, expected, request };
    const raw = ": heartbeat\r\n\r\n" + event({ type: "response.output_text.delta", delta: "ignore" }) +
      "event: response.completed\r\ndata: {\r\ndata: " + JSON.stringify(final([message, call])).slice(1) + "\r\n\r\n";
    return sse(new ReadableStream({ start(c) {
      for (const b of Buffer.from(raw)) c.enqueue(Uint8Array.of(b));
      c.close();
    } }));
  } });
  assert.deepEqual(await vendor.respond(step, binding, prompt, signal), {
    text: "Grüße", calls: [{ id: call.call_id, name: call.name, arguments: call.arguments }] });
  assert.deepEqual(dispatch.expected, { account, link, version: grant.version });
  assert.deepEqual(dispatch.permission, step);
  const request = dispatch.request;
  assert.equal(request.url, "https://api.openai.com/v1/responses");
  assert.equal(request.method, "POST");
  assert.equal(request.redirect, "error");
  assert.equal(request.headers.get("authorization"), null);
  const payload = await request.json();
  assert.deepEqual(Object.keys(payload).sort(), ["input", "instructions", "model", "store", "stream", "tools"]);
  assert.equal(payload.store, false);
  assert.equal(payload.stream, true);
  assert.equal(payload.tools[0].name, "lukas");
  assert.equal(payload.tools[0].type, "namespace");
  assert.deepEqual(payload.tools[0].tools, [{ ...prompt.tools[0], strict: false }]);
});

test("partial events, wrong namespace, duplicate keys, provider errors or redirects never dispatch twice", async () => {
  for (const make of [
    () => sse(event({ type: "response.output_text.delta", delta: "pending" })),
    () => sse(event({ type: "response.failed" }) + event(final([message]))),
    () => sse(event({ type: "response.incomplete" })),
    () => sse(event(final([{ ...call, namespace: "other" }]))),
    () => sse(event(final([call, call]))),
    () => sse(event(final([{ ...call, arguments: '{"a":1,"a":2}' }]))),
    () => sse(event(final([{ type: "image_generation_call" }]))),
    () => sse(event(final([{ ...message, status: "in_progress" }]))),
    () => sse(event(final([]))),
    () => sse('data: {"type":"error","type":"response.completed"}\n\n'),
    () => sse("event: response.failed\n" + event(final([message]))),
    () => sse("data: [DONE]\n\n"),
    () => new Response("sensitive error", { status: 429 }),
    () => new Response(null, { status: 307 }),
    () => new Response(event(final([message]))),
    () => { throw Error("sensitive error"); },
  ]) {
    let dispatches = 0;
    const vendor = responsesVendor({ inspect: async () => grant, dispatch: async () => { dispatches++; return make(); } });
    await assert.rejects(vendor.respond(step, binding, prompt, signal), error);
    assert.equal(dispatches, 1);
  }
});

test("stop cancels an active unfinished stream", async () => {
  const controller = new AbortController();
  let cancelled = false;
  const vendor = responsesVendor({ inspect: async () => grant,
    dispatch: async () => sse(new ReadableStream({
      start() { setImmediate(() => controller.abort()); },
      cancel() { cancelled = true; },
    })) });
  await assert.rejects(vendor.respond(step, binding, prompt, controller.signal), error);
  assert.equal(cancelled, true);
});

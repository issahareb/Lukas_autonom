// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// node --import tsx --test services/chatgpt/plan-responses.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { PlanResponseError, planResponse } from "../../artifacts/api-server/src/lib/plan-responses.ts";

const auth = { model: "fixture-model", access: "synthetic-only", signal: new AbortController().signal };
const base = {
  route: { model: "unrelated", provider: "local", profile: "general", reason: "fixture", base: "http://localhost" },
  quelle: "chat", messages: [{ role: "user", content: "Ordne den Text." }],
};
const tool = {
  type: "function",
  function: { name: "lesen", description: "Lies eine Zeile", parameters: {
    type: "object", properties: { password: { type: "string" } },
  } },
};
const call = { type: "function_call", namespace: "lukas", name: "lesen", call_id: "call_new", arguments: "{}" };
const message = { type: "message", role: "assistant", content: [{ type: "output_text", text: "Fertig." }] };
const completed = (...output) => ({
  type: "response.completed",
  response: { status: "completed", output, usage: {
    input_tokens: 18, output_tokens: 7, input_tokens_details: { cached_tokens: 6 },
  } },
});
const stream = (...events) => new Response(events.map(event =>
  typeof event === "string" ? "data: " + event + "\r\n\r\n" :
    "event: " + event.type + "\r\ndata: " + JSON.stringify(event) + "\r\n\r\n"
).join(""), { headers: { "content-type": "text/event-stream" } });
const rejects = reason => error => error instanceof PlanResponseError && error.reason === reason &&
  !String(error.stack).includes(auth.access);
const history = [
  { role: "system", content: "A<<<LUKAS_CACHE_TRENNER>>>B" },
  ...base.messages,
  { role: "assistant", content: null, tool_calls: [
    { type: "function", id: "call_old", function: { name: "lesen", arguments: '{"zeile":1}' } },
  ] },
  { role: "tool", tool_call_id: "call_old", content: "Ergebnis" },
];

test("plan request carries filtered history, local functions and media on exactly one route", async () => {
  const image = "data:image/png;base64,AA==";
  const messages = [...history, { role: "user", content: [
    { type: "text", text: "Vergleiche." }, { type: "image_url", image_url: { url: image } },
  ] }];
  const sent = [];
  const deltas = [];
  const result = await planResponse({ ...base, messages, tools: [tool], maxTokens: 89,
    cacheKey: "not-an-api-request", onDelta: event => deltas.push(event) }, auth, async (url, init) => {
    sent.push({ url, init });
    return stream({ type: "response.output_text.delta", delta: "Fertig." },
      { type: "response.output_item.done", item: { ...call, name: "never_dispatch" } },
      completed({ type: "reasoning" }, message, call));
  });
  assert.equal(sent.length, 1);
  const [{ url, init }] = sent;
  assert.equal(url, "https://api.openai.com/v1/responses");
  assert.equal(init.redirect, "error");
  assert.equal(init.method, "POST");
  assert.equal(init.headers.Authorization, "Bearer " + auth.access);
  assert(!init.body.includes(auth.access));
  const body = JSON.parse(init.body);
  assert.deepEqual(Object.keys(body).sort(), ["input", "model", "store", "stream", "tools"]);
  assert.equal(body.model, auth.model);
  assert.equal(body.store, false);
  assert.equal(body.stream, true);
  assert.deepEqual(body.input[0], { role: "developer", content: "A\nB" });
  assert.deepEqual(body.input[2], { ...call, call_id: "call_old", arguments: '{"zeile":1}' });
  assert.deepEqual(body.input[3], { type: "function_call_output", call_id: "call_old", output: "Ergebnis" });
  assert.deepEqual(body.input[4].content[1], { type: "input_image", image_url: image, detail: "auto" });
  assert.equal(body.tools[0].type, "namespace");
  assert.equal(body.tools[0].name, "lukas");
  assert.deepEqual(body.tools[0].tools, [{ type: "function", ...tool.function, strict: false }]);
  assert.deepEqual(result.toolCalls, [{ name: "lesen", id: "call_new", arguments: "{}" }]);
  assert.equal(result.finishReason, "tool_calls");
  assert.equal(result.sentImage, true);
  assert.equal(result.kostenUsd, undefined);
  assert.equal(result.route.provider, "openai");
  assert.equal(result.route.model, auth.model);
  assert.equal(result.route.base, undefined);
  assert.deepEqual(result.usage, { rein: 18, raus: 7, cacheRead: 6, cacheWrite: 0, measured: true });
  assert.deepEqual(deltas, [{ art: "text", text: "Fertig." }]);
});

test("tool-free synthesis preserves evidence without opening idle tools and signals missing usage", async () => {
  let request;
  const final = completed(message);
  delete final.response.usage;
  const result = await planResponse({ ...base, messages: history, idleTools: [tool] }, auth, async (_, init) => {
    request = JSON.parse(init.body);
    return stream(final);
  });
  assert.equal(request.tools, undefined);
  assert.equal(request.input.at(-1).role, "user");
  assert.match(request.input.at(-1).content, /Ergebnis/);
  assert.equal(result.content, "Fertig.");
  assert.equal(result.usage.measured, false);
  assert.deepEqual(result.toolCalls, []);
});

test("the context window retains the latest exchange and its matched tool output", async t => {
  const original = process.env.LUKAS_CONTEXT_MAX_CHARS;
  t.after(() => {
    if (original === undefined) delete process.env.LUKAS_CONTEXT_MAX_CHARS;
    else process.env.LUKAS_CONTEXT_MAX_CHARS = original;
  });
  process.env.LUKAS_CONTEXT_MAX_CHARS = "12000";
  const messages = [...Array.from({ length: 5 }, (_, i) =>
    ({ role: "user", content: "OLD-" + i + "a".repeat(3000) })), ...history];
  let request;
  const result = await planResponse({ ...base, messages, tools: [tool] }, auth, async (_, init) => {
    request = JSON.parse(init.body);
    return stream(completed(message));
  });
  assert.equal(result.kontextVoll, true);
  assert(!JSON.stringify(request.input).includes("OLD-0"));
  assert.equal(request.input.at(-1).call_id, request.input.at(-2).call_id);
  assert.equal(request.input.at(-1).output, "Ergebnis");
});

test("only complete, known, unambiguous calls can reach the tool loop", async () => {
  for (const patch of [
    { name: "not_approved" }, { namespace: null }, { namespace: "remote" },
    { call_id: "" }, { call_id: "call_old" }, { arguments: '{"x":1,"x":2}' },
    { arguments: "[]" }, { arguments: '{"x":1e999}' }, { arguments: "{" },
    { arguments: '{"password":"private"}' },
  ]) {
    await assert.rejects(planResponse({ ...base, messages: history, tools: [tool] }, auth,
      async () => stream(completed(message, { ...call, ...patch }))), rejects("policy"));
  }
  await assert.rejects(planResponse(base, auth, async () => stream(completed(call))), rejects("policy"));
  await assert.rejects(planResponse({ ...base, tools: [tool] }, auth,
    async () => stream(completed(call, call))), rejects("policy"));
  await assert.rejects(planResponse(base, auth,
    async () => stream(completed({ type: "web_search_call" }))), rejects("unsupported"));
});

test("provider failures are terminal, scrub raw data and discard provisional text", async () => {
  for (const [status, reason] of [[401, "expired"], [403, "policy"], [429, "limit"],
    [400, "unsupported"], [503, "unavailable"], [302, "unavailable"]]) {
    let calls = 0;
    await assert.rejects(planResponse(base, auth, async () => {
      calls++;
      return new Response(auth.access, { status });
    }), rejects(reason));
    assert.equal(calls, 1);
  }
  for (const [terminal, reason] of [
    [{ type: "response.failed", response: { error: { code: "subscription_sharing_usage_limit_exceeded" } } }, "limit"],
    [{ type: "response.failed", response: { error: { code: "subscription_sharing_usage_unavailable" } } }, "unavailable"],
    [{ type: "error", code: "subscription_sharing_invalid_user" }, "expired"],
    [{ type: "error", code: "subscription_sharing_user_not_eligible" }, "policy"],
    [{ type: "error", code: "subscription_sharing_unsupported_capability" }, "unsupported"],
    [{ type: "response.incomplete" }, "interrupted"], [completed(), "interrupted"],
    [completed({ ...call, status: "in_progress" }), "interrupted"],
    [{ type: "response.output_item.done", item: call }, "interrupted"],
    ["[DONE]", "interrupted"], ["{", "interrupted"],
  ]) {
    const deltas = [];
    await assert.rejects(planResponse({ ...base, tools: [tool], onDelta: d => deltas.push(d) }, auth,
      async () => stream({ type: "response.output_text.delta", delta: "partial" }, terminal)), rejects(reason));
    assert.deepEqual(deltas, [{ art: "text", text: "partial" }, { art: "neu" }]);
  }
  await assert.rejects(planResponse(base, auth, async () => { throw Error(auth.access); }), rejects("interrupted"));
  const controller = new AbortController();
  await assert.rejects(planResponse({ ...base, tools: [tool], onDelta: () => controller.abort() },
    { ...auth, signal: controller.signal }, async () => stream(
      { type: "response.output_text.delta", delta: "partial" }, completed(call))), rejects("interrupted"));
});

test("local cancellation, admission, outbound privacy and unsupported input stop before fetch", async t => {
  let calls = 0;
  const blocked = async (input, reason, account = auth) => {
    await assert.rejects(planResponse({ ...base, ...input }, account,
      async () => { calls++; return stream(completed(message)); }), rejects(reason));
  };
  await blocked({ signal: AbortSignal.abort() }, "interrupted");
  await blocked({}, "interrupted", { ...auth, signal: AbortSignal.abort() });
  await blocked({}, "expired", { ...auth, access: "" });
  await blocked({ tools: [tool, tool] }, "policy");
  await blocked({ tools: [{ type: "web_search" }] }, "unsupported");
  await blocked({ messages: history.slice(0, -1) }, "unsupported");
  await blocked({ messages: [...history.slice(0, -1), { ...history.at(-1), content: '{"password":"short"}' }] }, "policy");
  await blocked({ messages: [{ role: "user", content: "Bearer " + "x".repeat(32) }] }, "policy");
  await blocked({ messages: [{ role: "user", content: [
    { type: "image_url", image_url: { url: "https://example.invalid/x.png" } },
  ] }] }, "unsupported");
  for (const mode of [{ webSearch: true }, { videoReview: "audio" }]) await blocked(mode, "unsupported");
  for (const mode of [{ beforeAttempt() {} }, { providerKey: "other" }, { dataCategory: "enterprise" },
    { attemptLimit: {} }, { workCharge: {} }]) await blocked(mode, "policy");
  const original = process.env.LUKAS_ROUTE_POLICY;
  t.after(() => {
    if (original === undefined) delete process.env.LUKAS_ROUTE_POLICY;
    else process.env.LUKAS_ROUTE_POLICY = original;
  });
  process.env.LUKAS_ROUTE_POLICY = '{"chat":["openai:unrelated"]}';
  await blocked({}, "policy");
  assert.equal(calls, 0);
});

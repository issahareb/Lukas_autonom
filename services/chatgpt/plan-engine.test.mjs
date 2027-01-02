// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { advancePlan, initialPlanState } from "../cloud/src/plan-engine.ts";

const context = {
  instructions: "PRIVATE-INSTRUCTIONS",
  history: [{ role: "user", content: [
    { type: "input_text", text: "PRIVATE-REQUEST" },
    { type: "input_image", image_url: "data:image/png;base64,QUJD" },
  ] }],
  tools: ["search_memory", "save_memory", "web_search", "ask_helpers", "skill_mcp_call"].map(name => ({ type: "function", name })),
  readOnly: ["search_memory"],
  zone: "Europe/Berlin",
};
const call = (id, name, args) => ({ id, name, arguments: JSON.stringify(args) });
const delegate = n => call("delegate-" + n, "ask_subagent", { task: "Task " + n });
const text = value => ({ calls: [], text: value });
const request = (...calls) => ({ calls, text: "" });
const model = reply => ({ respond: async () => reply, tool: assert.fail });
const denied = { respond: assert.fail, tool: assert.fail };
const invalid = /Invalid ChatGPT plan step/;
const restored = state => JSON.parse(JSON.stringify(state));
const next = async (state, io = denied, ctx = context) => {
  const submitted = restored(state);
  const step = await advancePlan(submitted, ctx, io);
  assert.deepEqual(submitted, state);
  assert.doesNotMatch(JSON.stringify(step.state), /PRIVATE-|base64|data:image/);
  return restored(step.state);
};

test("one dispatch per transition, no prompt or credentials in the persisted engine state", async () => {
  const read = call("a", "search_memory", { query: "report" });
  let state = await next(initialPlanState(4), { ...denied, respond: async payload => {
    assert.deepEqual(payload.input, context.history);
    assert.match(payload.instructions, /PRIVATE-INSTRUCTIONS/);
    assert.ok(!payload.tools.some(t => t.name === "ask_helpers"));
    return { ...request(read), text: "PRIVATE-PROVISIONAL" };
  } });
  state = await next(state, { ...denied, tool: async payload => {
    assert.deepEqual(payload, { callId: "a", name: read.name, arguments: read.arguments, child: false });
    return { ok: true, text: "Result" };
  } });
  const result = await advancePlan(state, context, { ...denied, respond: async ({ input }) => {
    assert.deepEqual(input.slice(1), [
      { type: "function_call", namespace: "lukas", call_id: "a", name: read.name, arguments: read.arguments },
      { type: "function_call_output", call_id: "a", output: "Result" },
    ]);
    return text("Final");
  } });
  assert.equal(result.answer, "Final");
  assert.deepEqual(result.state, { ...initialPlanState(4), calls: 2, tools: 1, done: true });
  await assert.rejects(advancePlan(restored(result.state), context, denied), invalid);
});

test("a human approval wait preserves the exact pending action, denial is final for this ID", async () => {
  const write = call("a", "save_memory", { fact: "Preference" });
  const state = await next(initialPlanState(4), model(request(write)));
  const before = restored(state);
  let count = 0;
  const wait = new Error("await approval");
  const pending = { ...denied, tool: async payload => {
    count++;
    assert.equal(payload.callId, write.id);
    assert.equal(payload.arguments, write.arguments);
    throw wait;
  } };
  await assert.rejects(advancePlan(state, context, pending), e => e === wait);
  assert.deepEqual(state, before);
  assert.equal(count, 1);
  await assert.rejects(next(state, denied, { ...context, tools: [] }), invalid);
  const resumed = await next(state, { ...denied, tool: async payload => {
    assert.equal(payload.arguments, write.arguments);
    return { ok: false, text: "No permission" };
  } });
  assert.match(resumed.parent.results[0].output, /Do not retry/);
  await assert.rejects(next(resumed, model(request(write))), invalid);
});

test("helpers use isolated inputs and current read permissions, with no writes, charges or delegation", async () => {
  const queued = await next(initialPlanState(6), model(request(delegate(1))));
  const child = await next(queued);
  const read = call("b", "search_memory", { query: "note" });
  for (const illegal of [delegate(2), call("b", "save_memory", {}), call("b", "web_search", {}), { ...read, id: "delegate-1" }])
    await assert.rejects(next(child, model(request(illegal))), invalid);
  const reading = await next(child, { ...denied, respond: async ({ input, instructions, tools }) => {
    assert.deepEqual(input, [{ role: "user", content: "Task 1" }]);
    assert.doesNotMatch(instructions, /PRIVATE-/);
    assert.deepEqual(tools.map(t => t.name), ["local_time", "calculate", "search_memory"]);
    return request(read);
  } });
  await assert.rejects(next(reading, denied, { ...context, readOnly: [] }), invalid);
  const readDone = await next(reading, { ...denied, tool: async ({ child }) => {
    assert.equal(child, true);
    return { ok: true, text: "Helper evidence" };
  } });
  const parent = await next(readDone, model(text("Helper summary")));
  assert.equal(parent.helpers, 1);
  assert.equal(parent.tools, 2);
  assert.equal(parent.calls, 3);
  assert.match(JSON.stringify(parent), /Helper summary/);
  assert.doesNotMatch(JSON.stringify(parent), /Helper evidence/);
  await assert.rejects(next(parent, model(request(read))), invalid);
});

test("the parent keeps its final call, eligible siblings get a turn, no fixed three-helper cap", async () => {
  let state = await next(initialPlanState(6), model(request(...[1, 2, 3, 4, 5].map(delegate))));
  for (const n of [1, 2, 3, 4]) {
    state = await next(state);
    state = await next(state, { ...denied, respond: async ({ input, tools }) => {
      assert.deepEqual(tools, []);
      assert.equal(input[0].content, "Task " + n);
      return text("Report " + n);
    } });
  }
  state = await next(state);
  assert.equal(state.helpers, 4);
  assert.equal(state.calls, 5);
  assert.equal(state.tools, 5);
  assert.match(state.parent.results.at(-1).output, /limit/);
  await assert.rejects(next(state, model(request(call("a", "local_time", {})))), invalid);
  const done = await next(state, { ...denied, respond: async ({ input, tools }) => {
    assert.deepEqual(tools, []);
    assert.equal(input.length, 11);
    return text("Done");
  } });
  assert.equal(done.calls, 6);
  assert.equal(done.done, true);
});

test("local time and exact decimal calculation use no service or model dispatch", async () => {
  const math = (id, left, operation, right) => call(id, "calculate", { left, operation, right });
  const calls = [math("a", "0.1", "add", "0.2"), math("b", "-1.2", "subtract", "+1.3"),
    math("c", "100", "multiply", "10"), math("d", "5", "divide", "2"), math("e", "0", "divide", "1"),
    math("f", "5", "divide", "0"), math("g", "1+2", "add", "0"), call("h", "local_time", {})];
  let state = await next(initialPlanState(4), model(request(...calls)));
  for (const _ of calls) state = await next(state);
  const outputs = state.parent.results.map(r => r.output);
  assert.deepEqual(outputs.slice(0, 5), ["0.3", "-2.5", "1000", "2.5", "0"]);
  assert.match(outputs[5], /division by zero/);
  assert.match(outputs[6], /decimal/);
  assert.match(outputs[7], /Europe\/Berlin/);
  assert.equal(state.calls, 1);
});

test("reject unknown, duplicate, malformed and oversized calls before dispatch or persistence", async () => {
  const read = call("a", "search_memory", {});
  const raw = value => ({ ...read, arguments: value });
  const secret = "Bearer " + "x".repeat(12);
  const huge = "x".repeat(260000);
  const batch = (n, value = "") => Array.from({ length: n }, (_, i) => call("a" + i, "search_memory", { value }));
  for (const calls of [
    [read, read], [call("a", "system", {})], [call("x!", "search_memory", {})],
    [raw("[]")], [raw('{"a":1,"a":2}')], [raw('{"p\\u0061ssword":"x"}')],
    [call("a", "skill_mcp_call", { arguments_json: '{"p\\u0061ssword":"x"}' })],
    [call("a", "skill_mcp_call", { arguments_json: '{"token":"x"}' })],
    [raw('{"n":1e999}')], [raw('{"__proto__":1}')], [raw('{"a":' + "[".repeat(40) + "]".repeat(40) + "}")],
    [call("a", "search_memory", { query: secret })], [call("a", "search_memory", { value: huge + huge })],
    [call("a", "ask_subagent", { task: "z".repeat(8001) })], [call("a", "local_time", { zone: "X" })],
    [call("a", "ask_subagent", { task: "data:image/jpeg;base64,QQ==" })],
    batch(65), batch(9, huge),
  ]) await assert.rejects(next(initialPlanState(96), model(request(...calls))), invalid);
  await assert.rejects(next(initialPlanState(4), model(request(...batch(33)))), invalid);
  for (const message of [secret, "", " ", "a".repeat(200001)])
    await assert.rejects(next(initialPlanState(4), model(text(message))), invalid);
  const state = await next(initialPlanState(4), model(request(read)));
  const filtered = await next(state, { ...denied, tool: async () => ({ ok: true, text: secret }) });
  assert.doesNotMatch(JSON.stringify(filtered), /Bearer/);
  assert.match(filtered.parent.results[0].output, /withheld/);
});

test("agent opt-out, bad budgets and malformed checkpoints cannot authorize new work", async () => {
  for (const n of [-1, 3, 5.5, 97, Infinity, NaN, "4"]) assert.throws(() => initialPlanState(n), invalid);
  assert.throws(() => initialPlanState(24, "true"), invalid);
  const off = initialPlanState(4, false);
  await assert.rejects(next(off, model(request(delegate(1)))), invalid);
  for (const bad of [{ version: 2 }, { calls: -1 }, { calls: 4 }, { tools: 1 }, { seen: ["x", "x"] }])
    await assert.rejects(next({ ...off, ...bad }), invalid);
  await next(off, { ...denied, respond: async ({ tools }) => {
    assert.ok(!tools.some(t => t.name === "ask_subagent"));
    return text("Done");
  } });
});

test("an ambiguous model dispatch is surfaced to the worker without retry or a second dispatch", async () => {
  const state = initialPlanState(4);
  const error = new Error("lost receipt");
  let count = 0;
  await assert.rejects(advancePlan(state, context, { ...denied, respond: async () => {
    count++;
    throw error;
  } }), e => e === error);
  assert.equal(count, 1);
  assert.deepEqual(state, initialPlanState(4));
});

test("a full checkpoint retains the tool receipt even when the result no longer fits", async () => {
  const items = Array.from({ length: 8 }, (_, i) => call(String(i), "search_memory", { query: "x".repeat(260000) }));
  const queued = await next(initialPlanState(24), model(request(...items)));
  const completed = await next(queued, { ...denied, tool: async () => ({ ok: true, text: "y".repeat(64000) }) });
  assert.equal(completed.tools, 1);
  assert.equal(completed.parent.results[0].id, "0");
  assert.match(completed.parent.results[0].output, /omitted for size/);
  assert.equal(completed.parent.pending[0].id, "1");
  assert.ok(Buffer.byteLength(JSON.stringify(completed)) <= 2 * 1024 * 1024);
});

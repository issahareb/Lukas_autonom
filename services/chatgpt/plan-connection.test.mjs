// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Real loopback HTTP, middleware, session, model client and agent loop.
// The identity provider, model replies, memory and delegated task are fixtures.
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { setImmediate as tick } from "node:timers/promises";
import { test } from "node:test";
import express from "express";
import { lukasAuth } from "../../artifacts/api-server/src/middlewares/auth.ts";
import { personalPlanSession, personalPlanHandler } from "../../artifacts/api-server/src/personal-plan.ts";
import { setUsageTables, setDailyBudgetHooks } from "../../lib/lukas-core/src/hooks.ts";
import { callLukasModel } from "../../lib/lukas-core/src/model/model-client.ts";
import { personalPlan } from "../../lib/lukas-core/src/model/plan-scope.ts";
import { AgentLoop } from "../../lib/lukas-core/src/agent/agent-loop.ts";
import { agentRounds } from "../../lib/lukas-core/src/agent/rounds.ts";
import { withUsageJob } from "../../lib/lukas-core/src/usage/job.ts";

function latch() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

const slug = "fixture-agent";
const route = { provider: "local", profile: "general", model: "must-not-run", reason: "fixture" };
const tool = name => ({ type: "function", function: { name, description: name, parameters: { type: "object" } } });
const requestTool = (name, id) => ({ type: "function_call", namespace: "lukas", call_id: id, name, arguments: "{}" });
const reply = text => ({ type: "message", role: "assistant", content: [{ type: "output_text", text }] });
function stream(output) {
  const event = { type: "response.completed", response: { status: "completed", output, usage: { input_tokens: 90, output_tokens: 7 } } };
  return new Response("data: " + JSON.stringify(event) + "\n\n");
}

test("lost HTTP response does not cancel, re-run or change the model of an accepted job", { timeout: 10000 }, async t => {
  const owner = "e".repeat(64), secret = "local-transport-fixture";
  for (const key of ["LUKAS_ISOLATED_WORKSPACE", "LUKAS_CLOUD_OWNERS", "LUKAS_CLOUD_GRANTS",
    "LUKAS_CLOUD_DATABASE_URL", "LUKAS_CLOUD_SESSION_SECRET", "LUKAS_ENTERPRISE", "LUKAS_SENSITIVE_PROFILE",
    "LUKAS_MODEL_PRIVACY", "LUKAS_ROUTE_POLICY", "LUKAS_TEXT_ONLY_MODELS"]) delete process.env[key];
  process.env.LUKAS_API_TOKEN = secret;
  process.env.LUKAS_PERSONAL_PLAN_KEY = owner;
  process.env.LUKAS_PERSONAL_PLAN = "exclusive";
  const send = globalThis.fetch;
  let external = 0, charges = 0;
  globalThis.fetch = async () => { external++; throw Error("Real network forbidden"); };
  setUsageTables(false);
  setDailyBudgetHooks(async () => { charges++; });
  t.after(() => { globalThis.fetch = send; setUsageTables(true); setDailyBudgetHooks(undefined); });

  const entered = latch(), resume = latch(), closed = latch();
  let started = 0;
  const calls = [];
  const session = personalPlanSession({
    login: {
      cancel() {}, async authorize() { throw Error("Not expected"); },
      async connect() {
        return { account: "fixture", models: [slug], session: randomUUID(), closed: false,
          access: async () => "synthetic-only", close: async () => true };
      },
    },
    allowed: async () => true, paused: () => false,
    async transport(url, init) {
      assert.equal(url, "https://api.openai.com/v1/responses");
      assert.equal(init.headers.Authorization, "Bearer synthetic-only");
      const body = JSON.parse(init.body);
      calls.push(body);
      if (calls.length === 1) return stream([requestTool("query_memory", "c1"), requestTool("ask_subagent", "c2")]);
      if (calls.length === 2) return stream([reply("Subagent result")]);
      return stream([reply("Owner result")]);
    },
    async turn(options) {
      started++;
      entered.resolve(options.signal);
      await resume.promise;
      assert.equal(options.signal.aborted, false);
      const messages = [{ role: "system", content: "Use the supplied evidence." }, ...options.history];
      return withUsageJob("chat", undefined, async () => {
        for await (const round of agentRounds(new AgentLoop(), () => callLukasModel({
          route, quelle: "chat", messages, tools: [tool("query_memory"), tool("ask_subagent")],
        }), options.signal)) {
          if (!round.assistant) return round.result.content;
          messages.push(round.assistant);
          for (const call of round.result.toolCalls) {
            await personalPlan().check();
            const content = call.name === "query_memory" ? "Memory result" :
              (await withUsageJob("unteragent", undefined, () => callLukasModel({
                route, quelle: "unteragent", messages: [{ role: "user", content: "Check facts" }],
              }))).content;
            messages.push({ role: "tool", tool_call_id: call.id, content });
            await options.onToolStep({});
          }
        }
        throw Error("Missing final answer");
      });
    },
  });
  const app = express();
  let loseAnswer = true;
  app.post("/api/personal-plan/:operation", lukasAuth, (req, res, next) => {
    if (req.params.operation === "submit" && loseAnswer) {
      loseAnswer = false;
      res.once("close", () => closed.resolve());
      // Simulate the connection vanishing after the server accepted the body.
      res.json = () => { res.destroy(); return res; };
    }
    next();
  }, personalPlanHandler(session));
  const listener = app.listen(0, "127.0.0.1");
  await once(listener, "listening");
  t.after(() => { resume.resolve(); listener.closeAllConnections(); listener.close(); });
  const base = "http://127.0.0.1:" + listener.address().port + "/api/personal-plan/";
  const post = (op, body = {}, key = owner, token = secret) => send(base + op, {
    method: "POST", headers: { "content-type": "application/json", "X-Lukas-Plan-Owner": key,
      authorization: "Bearer " + token }, body: JSON.stringify(body),
  });
  assert.equal((await post("status", {}, owner, "wrong")).status, 401);
  assert.equal((await post("status", {}, "wrong")).status, 403);
  const login = await (await post("exchange")).json();
  // Use a full-size synthetic JPEG envelope to exercise the parser and the
  // outbound size limit. No actual image decoding or model inference.
  const bytes = Buffer.alloc(1_500_000, 6);
  bytes.set([255, 216, 255]); bytes.set([255, 217], bytes.length - 2);
  const image = "data:image/jpeg;base64," + bytes.toString("base64");
  const job = { session: login.session, id: randomUUID(), previous: null, model: slug, background: true,
    prompt: "Check the note", image };
  await assert.rejects(post("submit", job));
  const signal = await entered.promise;
  await closed.promise;
  assert.equal(signal.aborted, false);
  assert.equal((await post("submit", job)).status, 409);
  resume.resolve();
  await tick(); await tick();
  const response = await post("status");
  assert.equal(response.headers.get("cache-control"), "no-store");
  const result = await response.json();
  assert.equal(result.job.id, job.id);
  assert.equal(result.job.state, "done");
  assert.equal(result.job.text, "Owner result");
  assert.deepEqual([result.job.steps, result.job.calls, result.job.inputTokens, result.job.outputTokens], [2, 3, 270, 21]);
  assert.deepEqual(calls.map(c => c.model), [slug, slug, slug]);
  assert.ok(calls[0].input[1].content[1].image_url === image);
  assert.ok(calls[1].input.every(part => typeof part.content === "string"));
  assert.equal(JSON.stringify(result).includes("base64,"), false);
  assert.deepEqual(calls[2].input.filter(c => c.type === "function_call_output").map(c => c.output),
    ["Memory result", "Subagent result"]);
  assert.equal(JSON.stringify(result).includes("synthetic-only"), false);
  assert.deepEqual([started, external, charges], [1, 0, 0]);
  assert.equal((await post("submit", job)).status, 409);
  assert.equal((await post("disconnect", { session: login.session, previous: job.id })).status, 200);
  assert.equal((await (await post("status")).json()).job, undefined);
});

test("ordinary Personal chat work survives a disconnected client, but honours explicit Stop", { timeout: 5000 }, async t => {
  const { beginDashboardTurn, withChatCancellation, stopConversationWork, stopWishes } =
    await import("../../artifacts/api-server/src/lib/chat-work-state.ts");
  const started = latch(), finish = latch(), closed = latch(), stored = latch();
  const id = 27, key = randomUUID();
  const app = express();
  app.post("/turn", async (_req, res) => {
    const release = beginDashboardTurn(id, key);
    try {
      res.once("close", closed.resolve);
      res.set("Content-Type", "text/event-stream").flushHeaders();
      res.write('data: {"savedMessageId":23}\n\n');
      const result = await withChatCancellation(id, async signal => {
        started.resolve(signal);
        await finish.promise;
        return "saved reply";
      });
      stored.resolve(result);
    } finally { release(); if (!res.destroyed) res.end(); }
  });
  const listener = app.listen(0, "127.0.0.1");
  await once(listener, "listening");
  t.after(() => { finish.resolve(); listener.closeAllConnections(); listener.close(); stopWishes.delete(id); });
  const response = await fetch("http://127.0.0.1:" + listener.address().port + "/turn", { method: "POST" });
  const reader = response.body.getReader();
  assert.match(new TextDecoder().decode((await reader.read()).value), /savedMessageId/);
  const signal = await started.promise;
  await reader.cancel();
  await closed.promise;
  assert.equal(signal.aborted, false);
  finish.resolve();
  assert.equal(await stored.promise, "saved reply");
  const next = randomUUID(), release = beginDashboardTurn(id, next);
  try {
    let second;
    const ongoing = withChatCancellation(id, async signal => { second = signal; await tick(); return "discard"; });
    stopConversationWork(id, key);
    assert.equal(second.aborted, false);
    stopConversationWork(id, next);
    assert.equal(second.aborted, true);
    assert.equal(await ongoing, undefined);
  } finally { release(); }
});

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Prepared synthetic cases. No browser, DB, API key or network required.
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { setImmediate as tick } from "node:timers/promises";
import { personalPlanSession, exclusiveInstallation } from "../../artifacts/api-server/src/personal-plan.ts";
import { PlanGrant, prepareLogin, parseReturn } from "../../artifacts/api-server/src/lib/plan-oauth.ts";
import { personalPlan } from "../../lib/lukas-core/src/model/plan-scope.ts";
import { reserveDirectAttempt } from "../../lib/lukas-core/src/usage/direct-spend.ts";

const model = "fixture-agent";
const grant = () => ({
  session: randomUUID(), models: [model], account: "fixture", closed: false,
  access: async () => "synthetic-only",
  async close() { this.closed = true; return true; },
});
const refused = reason => error => error.reason === reason;
async function fixture(changes = {}) {
  const account = grant();
  const api = personalPlanSession({
    login: { cancel() {}, connect: async () => account, authorize: async () => ({ url: "unused" }) },
    turn: async () => "Fertig", allowed: async () => true, paused: () => false,
    transport: async () => { throw Error("No external transport in fixtures"); }, ...changes,
  });
  const { session } = await api("exchange", {});
  const body = { session, id: randomUUID(), previous: null, model, prompt: "Vergleiche zwei Werte.", background: true };
  const submit = (override = {}) => api("submit", { ...body, ...override });
  const status = () => api("status", {});
  return { api, body, submit, status, account };
}
function response() {
  const data = { type: "response.completed", response: { status: "completed",
    output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "Fertig" }] }],
    usage: { input_tokens: 17, output_tokens: 4 } } };
  return new Response("data: " + JSON.stringify(data) + "\n\n");
}
function invoke(quelle = "chat") {
  return personalPlan().invoke({ quelle, route: { model, provider: "openai", profile: "general", reason: "fixture" },
    messages: [{ role: "user", content: "Ordne den Text." }] });
}

test("installation needs independent keys and exclusive opt-in", () => {
  const env = { LUKAS_API_TOKEN: "synthetic", LUKAS_PERSONAL_PLAN_KEY: "a".repeat(64), LUKAS_PERSONAL_PLAN: "exclusive" };
  assert.equal(exclusiveInstallation(env), true);
  for (const change of [{ LUKAS_API_TOKEN: env.LUKAS_PERSONAL_PLAN_KEY }, { LUKAS_PERSONAL_PLAN_KEY: "" },
    { LUKAS_PERSONAL_PLAN: undefined }, { LUKAS_ISOLATED_WORKSPACE: "workspace" }, { LUKAS_CLOUD_OWNERS: "fixture" }])
    assert.equal(exclusiveInstallation({ ...env, ...change }), false);
});

test("consent, session, model and last result are bound to one owner decision", async () => {
  const { submit, status } = await fixture();
  for (const change of [{ background: false }, { background: "true" }, { model: "another" }])
    await assert.rejects(submit(change), refused("policy"));
  for (const change of [{ session: randomUUID() }, { previous: randomUUID() }])
    await assert.rejects(submit(change), refused("conflict"));
  for (const prompt of ["", "a".repeat(32001), "password=abcdefghijklmnop"])
    await assert.rejects(submit({ prompt }), refused("invalid"));
  assert.equal((await status()).job, undefined);
});

test("accepted work continues without polling, children inherit plan and the finished scope closes", async () => {
  const wait = Promise.withResolvers(), entered = Promise.withResolvers();
  let child, runs = 0;
  const { submit, status, body } = await fixture({
    async turn(options) {
      runs++;
      assert.equal(options.tools, undefined);
      assert.equal(options.systemPromptOverride, undefined);
      assert.equal(options.history[0].content, options.userText);
      entered.resolve();
      await wait.promise;
      await options.onToolStep({});
      const parent = personalPlan();
      await Promise.all([invoke(), (async () => {
        await tick();
        child = personalPlan();
        assert.equal(child, parent);
        await assert.rejects(reserveDirectAttempt("voyage", "fixture", 10, "chat"), { name: "SpendingDenied" });
        await invoke("unteragent");
      })()]);
      return "Beide fertig";
    },
    async transport(url, init) {
      assert.equal(url, "https://api.openai.com/v1/responses");
      assert.equal(init.headers.Authorization, "Bearer synthetic-only");
      assert.equal(JSON.parse(init.body).model, model);
      return response();
    },
  });
  const accepted = await submit();
  await entered.promise;
  assert.equal(accepted.job.state, "running");
  assert.equal(personalPlan(), undefined);
  await assert.rejects(submit(), refused("conflict"));
  await assert.rejects(submit({ id: randomUUID(), previous: body.id }), refused("conflict"));
  wait.resolve();
  await tick(); await tick();
  const { job } = await status();
  assert.equal(job.state, "done");
  assert.equal(job.text, "Beide fertig");
  assert.deepEqual([job.calls, job.steps, job.inputTokens, job.outputTokens, job.unmeasured], [2, 1, 34, 8, 0]);
  assert.equal(JSON.stringify(job).includes("synthetic-only"), false);
  assert.equal(JSON.stringify(job).includes(body.prompt), false);
  assert.equal(child.signal.aborted, true);
  await assert.rejects(child.check());
  await assert.rejects(submit({ previous: body.id }), refused("conflict"));
  await assert.rejects(submit({ id: randomUUID() }), refused("conflict"));
  assert.equal(runs, 1);
});

test("cancellation during an outstanding tool wins over a late result", async () => {
  const wait = Promise.withResolvers(), started = Promise.withResolvers();
  const { api, submit, status, body } = await fixture({
    async turn({ signal }) { started.resolve(signal); return wait.promise; },
  });
  await submit();
  const signal = await started.promise;
  await assert.rejects(api("cancel", { id: randomUUID() }), refused("conflict"));
  assert.equal((await api("cancel", { id: body.id })).job.state, "cancelled");
  assert.equal(signal.aborted, true);
  await assert.rejects(submit({ previous: body.id, id: randomUUID() }), refused("conflict"));
  wait.resolve("Late answer");
  await tick();
  assert.equal((await status()).job.text, undefined);
  assert.equal((await status()).job.state, "cancelled");
});

test("disconnect clears status, cancels and revokes before accepting a new login", async () => {
  const started = Promise.withResolvers(), wait = Promise.withResolvers();
  const { api, submit, account, status } = await fixture({
    async turn({ signal }) { started.resolve(signal); return wait.promise; },
  });
  await submit();
  const signal = await started.promise;
  const result = await api("disconnect", {});
  assert.equal(result.connected, false);
  assert.equal(result.session, undefined);
  assert.ok(account.closed && signal.aborted);
  wait.resolve("Late answer");
  await tick();
  assert.equal((await status()).job, undefined);
  await assert.rejects(submit(), refused("expired"));
});

test("HTTP limit stops even a child whose exception is caught without fallback", async () => {
  let calls = 0;
  const { submit, status } = await fixture({
    async turn() {
      try { await invoke("unteragent"); } catch { /* a helper attempted to recover */ }
      try { await invoke(); } catch { /* no second call */ }
      return "This answer must never be shown";
    },
    transport: async () => { calls++; return new Response("", { status: 429 }); },
  });
  await submit(); await tick();
  const { job } = await status();
  assert.equal(job.state, "limit");
  assert.equal(job.text, undefined);
  assert.deepEqual([calls, job.calls, job.unmeasured], [1, 1, 1]);
});

test("budget and emergency gates apply after acceptance as well", async () => {
  let turn = false;
  const { submit, status } = await fixture({
    allowed: async () => false, turn: async () => { turn = true; return "unexpected"; },
  });
  await submit(); await tick();
  assert.equal((await status()).job.state, "blocked");
  assert.equal(turn, false);
});

test("loopback redirect, state, PKCE and previously issued client are bound", () => {
  const profile = { host: "urn:uuid:" + randomUUID(), client: "oaiapp_fixture" };
  const redirect = "http://127.0.0.1:41234/auth/callback";
  for (const other of ["https://example.invalid", "http://localhost:41234/auth/callback", redirect + "?x"])
    assert.throws(() => prepareLogin(profile, other));
  const attempt = prepareLogin(profile, redirect);
  const url = new URL(attempt.url);
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.href.includes(attempt.verifier), false);
  const callback = redirect + "?code=fixture&state=" + attempt.state;
  assert.equal(parseReturn(attempt, callback).client, profile.client);
  for (const other of [callback + "&state=duplicate", callback + "&client_id=oaiapp_other",
    callback.replace("41234", "41235"), callback + "bad", callback + "#fragment"])
    assert.throws(() => parseReturn(attempt, other));
  assert.throws(() => parseReturn({ ...attempt, expires: 0 }, callback));
});

test("simultaneous children rotate once, disconnect revokes the newest token", async () => {
  const tokens = { expires_in: 300, token_type: "Bearer", refresh_token: "r1", access_token: "a1" };
  const seen = [];
  const session = new PlanGrant("oaiapp_fixture", tokens, 0, async (url, init) => {
    seen.push([url.split("/").at(-1), init.body.get("refresh_token") ?? init.body.get("token")]);
    if (url.endsWith("/revoke")) return new Response("");
    return Response.json({ ...tokens, access_token: "a2", refresh_token: "r2" });
  });
  assert.deepEqual(await Promise.all([session.access(), session.access()]), ["a2", "a2"]);
  assert.equal(await session.close(), true);
  assert.deepEqual(seen, [["token", "r1"], ["revoke", "r2"]]);
  await assert.rejects(session.access(), refused("expired"));
});

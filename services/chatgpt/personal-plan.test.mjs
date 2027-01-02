// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Prepared synthetic cases. No browser, DB, API key or network required.
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID, createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { generateKeyPair, SignJWT } from "jose";
import { setImmediate as tick } from "node:timers/promises";
import { personalPlanSession, exclusiveInstallation } from "../../artifacts/api-server/src/personal-plan.ts";
import { planOAuth, PlanGrant, prepareLogin, parseReturn } from "../../artifacts/api-server/src/lib/plan-oauth.ts";
import { personalPlan } from "../../lib/lukas-core/src/model/plan-scope.ts";
import { reserveDirectAttempt } from "../../lib/lukas-core/src/usage/direct-spend.ts";

function latch() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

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
  const wait = latch(), entered = latch();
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
  const wait = latch(), started = latch();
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
  const started = latch(), wait = latch();
  const { api, submit, account, status, body } = await fixture({
    async turn({ signal }) { started.resolve(signal); return wait.promise; },
  });
  await submit();
  const signal = await started.promise;
  await assert.rejects(api("disconnect", { session: randomUUID(), previous: body.id }), refused("conflict"));
  await assert.rejects(api("disconnect", { session: body.session, previous: null }), refused("conflict"));
  assert.equal(signal.aborted, false);
  const result = await api("disconnect", { session: body.session, previous: body.id });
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

test("foreign, noncanonical and oversized photo inputs do not start a job", async () => {
  const { submit, status } = await fixture();
  for (const image of [null, 123, { url: "file:///test" }, "https://example.invalid/x.jpg",
    "data:image/jpeg;base64,bm90LWFuLWltYWdl", "data:image/jpeg;base64," + "A".repeat(2_000_004)])
    await assert.rejects(submit({ image }), refused("invalid"));
  assert.equal((await status()).job, undefined);
});

test("photo selection on a text-only route cannot quietly lose the input", async t => {
  const previous = process.env.LUKAS_TEXT_ONLY_MODELS;
  t.after(() => {
    if (previous === undefined) delete process.env.LUKAS_TEXT_ONLY_MODELS;
    else process.env.LUKAS_TEXT_ONLY_MODELS = previous;
  });
  process.env.LUKAS_TEXT_ONLY_MODELS = "openai:" + model;
  let calls = 0;
  const { submit, status } = await fixture({
    async turn(options) {
      return (await personalPlan().invoke({ messages: options.history, quelle: "chat",
        route: { model, provider: "openai", profile: "general", reason: "fixture" } })).content;
    },
    transport: async () => { calls++; return response(); },
  });
  const image = "data:image/jpeg;base64," + Buffer.from([255,216,255,1,1,1,1,1,1,1,255,217]).toString("base64");
  await submit({ image }); await tick();
  assert.equal((await status()).job.state, "blocked");
  assert.equal(calls, 0);
});

test("permission withdrawn between tool steps blocks subsequent model calls", async () => {
  let paused = false, calls = 0;
  const { submit, status } = await fixture({
    paused: () => paused,
    async turn() {
      await invoke();
      paused = true;
      await invoke("unteragent");
      return "unexpected";
    },
    transport: async () => { calls++; return response(); },
  });
  await submit(); await tick();
  assert.equal((await status()).job.state, "blocked");
  assert.equal(calls, 1);
});

test("signed OIDC flow binds device, subject, nonce, client and scope with no credential file", async t => {
  const directory = await mkdtemp(join(tmpdir(), "lukas-oidc-fixture-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const redirect = "http://127.0.0.1:49194/auth/callback";
  const client = "oaiapp_fixture";
  let flow, subject = "fixture-owner", wrongNonce = false, permission = true, models = 0, revoked = 0;
  const provider = async (url, init) => {
    assert.equal(init.redirect, "error");
    if (url === "https://api.openai.com/v1/models") {
      assert.equal(init.headers.Authorization, "Bearer fixture-access");
      models++;
      return Response.json({ models: [{ slug: model, visibility: "list" }, { slug: "hidden", visibility: "hide" }] });
    }
    const form = init.body;
    assert.equal(form.get("client_id"), client);
    if (url === "https://auth.openai.com/api/accounts/oauth/revoke") {
      assert.equal(form.get("token"), "fixture-refresh");
      revoked++;
      return new Response("");
    }
    assert.equal(url, "https://auth.openai.com/api/accounts/oauth/token");
    assert.equal(form.get("redirect_uri"), redirect);
    assert.equal(form.get("resource"), "https://api.openai.com/v1");
    assert.equal(form.get("code"), "fixture-code");
    assert.equal(createHash("sha256").update(form.get("code_verifier")).digest("base64url"), flow.get("code_challenge"));
    const id = await new SignJWT({ nonce: wrongNonce ? "other" : flow.get("nonce") })
      .setProtectedHeader({ alg: "RS256" }).setSubject(subject).setIssuer("https://auth.openai.com")
      .setAudience(client).setIssuedAt().setExpirationTime("5m").sign(privateKey);
    return Response.json({ token_type: "Bearer", access_token: "fixture-access", refresh_token: "fixture-refresh",
      expires_in: 3600, id_token: id, scope: permission ? "resource.invoke chatgpt.tokens.use.direct" : "openid" });
  };
  const make = () => planOAuth(directory, provider, async () => publicKey);
  let login = make();
  const start = async () => {
    flow = new URL((await login.authorize(redirect)).url).searchParams;
    return redirect + "?code=fixture-code&state=" + flow.get("state") +
      (flow.get("client_id") === "dynamic_agent_client" ? "&client_id=" + client : "");
  };
  const first = await start();
  assert.equal(flow.get("client_id"), "dynamic_agent_client");
  const host = flow.get("ext_agent_host_id");
  const owner = await login.connect(first);
  assert.deepEqual(owner.models, [model]);
  await assert.rejects(login.connect(first), refused("invalid"));
  assert.equal(await owner.close(), true);
  assert.deepEqual(await readdir(directory), ["registration.json"]);
  const path = join(directory, "registration.json");
  if (process.platform !== "win32") assert.equal((await stat(path)).mode & 0o777, 0o600);
  const saved = await readFile(path, "utf8");
  for (const value of ["fixture-access", "fixture-refresh", "fixture-owner", "fixture-code", flow.get("nonce")])
    assert.equal(saved.includes(value), false);
  login = make();
  subject = "other-person";
  await assert.rejects(login.connect(await start()), refused("invalid"));
  assert.equal(flow.get("client_id"), client);
  assert.equal(flow.get("ext_agent_host_id"), host);
  assert.equal(await readFile(path, "utf8"), saved);
  subject = "fixture-owner";
  wrongNonce = true;
  await assert.rejects(login.connect(await start()), refused("invalid"));
  wrongNonce = false;
  permission = false;
  await assert.rejects(login.connect(await start()), refused("policy"));
  assert.equal(models, 1);
  assert.equal(revoked, 4);
  permission = true;
  const reconnected = await login.connect(await start());
  assert.equal(flow.get("prompt"), "consent");
  assert.notEqual(reconnected.session, owner.session);
  assert.equal(await reconnected.close(), true);
});

test("sign-out during rotation revokes the newest credential and blocks the pending model call", async () => {
  const wait = latch(), entered = latch(), revoked = [];
  const tokens = { expires_in: 3600, token_type: "Bearer", refresh_token: "before", access_token: "old" };
  const grant = new PlanGrant("oaiapp_fixture", tokens, 0, async (url, init) => {
    if (url.endsWith("/revoke")) { revoked.push(init.body.get("token")); return new Response(""); }
    entered.resolve();
    await wait.promise;
    return Response.json({ ...tokens, access_token: "new", refresh_token: "after" });
  });
  const result = assert.rejects(grant.access(), refused("expired"));
  await entered.promise;
  const closing = grant.close();
  wait.resolve();
  await result;
  assert.equal(await closing, true);
  assert.deepEqual(revoked, ["after"]);
});

test("the actual web search tool skips separately priced providers inside a plan scope", async t => {
  const { webSearch } = await import("../../artifacts/api-server/src/lib/web-search.ts");
  const send = globalThis.fetch, saved = process.env.BRAVE_SEARCH_API_KEY;
  const urls = [];
  let paid = 0;
  t.after(() => {
    globalThis.fetch = send;
    if (saved === undefined) delete process.env.BRAVE_SEARCH_API_KEY;
    else process.env.BRAVE_SEARCH_API_KEY = saved;
  });
  process.env.BRAVE_SEARCH_API_KEY = "fixture";
  globalThis.fetch = async url => {
    urls.push(new URL(url).hostname);
    return new Response('<a class="result__a" href="https://example.invalid/page">Fixture</a>');
  };
  const { submit, status } = await fixture({
    async turn() {
      return webSearch("Fixture", undefined, { provider: async () => { paid++; }, turn: "only-this-job" });
    },
  });
  await submit(); await tick();
  const result = await status();
  assert.equal(result.job.state, "done");
  assert.match(result.job.text, /example\.invalid/);
  assert.deepEqual(urls, ["html.duckduckgo.com"]);
  assert.equal(paid, 0);
});

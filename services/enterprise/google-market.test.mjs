// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Run after the Enterprise build. Only local PostgreSQL-compatible databases and fixture OAuth.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash, randomBytes } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";

Object.assign(process.env, {
  ENTERPRISE_PLUGIN_KEY: randomBytes(32).toString("hex"),
  ENTERPRISE_ENABLED_PLUGINS: "gmail,drive",
  GOOGLE_CLIENT_ID: "fixture.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "test-only",
  ENTERPRISE_URL: "https://alpha.invalid",
  LUKAS_PUBLIC_URL: "https://unrelated-personal.invalid",
});
const { googleMarketplace, googleSchema } = await import("./google-market.mjs");
const { googleScopes } = await import("./dist/google-provider.mjs");
const db = new PGlite();
const calls = [];
let intercept = async () => {};
const grants = new Map();
globalThis.fetch = async (target, init) => {
  const u = new URL(target),
    h = new Headers(init.headers);
  assert.equal(init.redirect, "error");
  calls.push(u.pathname);
  await intercept(u);
  if (u.href === "https://oauth2.googleapis.com/token") {
    assert.equal(init.method, "POST");
    const b = init.body;
    assert.equal(b.get("client_id"), "fixture.apps.googleusercontent.com");
    assert.equal(b.get("client_secret"), "test-only");
    const auth = b.get("grant_type") === "authorization_code";
    const grant = grants.get(b.get(auth ? "code" : "refresh_token"));
    assert.ok(grant);
    if (auth) {
      assert.equal(b.get("redirect_uri"), grant.uri);
      assert.equal(
        createHash("sha256").update(b.get("code_verifier")).digest("base64url"),
        grant.challenge,
      );
    } else assert.equal(b.get("grant_type"), "refresh_token");
    return Response.json({
      scope: grant.scope,
      access_token: "access-" + grant.label,
      refresh_token: grant.refresh,
    });
  }
  assert.equal(init.method ?? "GET", "GET");
  const label = h.get("authorization").replace("Bearer access-", "");
  if (u.hostname === "gmail.googleapis.com") {
    if (u.pathname.endsWith("/messages")) {
      assert.equal(u.searchParams.get("fields"), "messages(id)");
      assert.equal(u.searchParams.get("labelIds"), "INBOX");
      return Response.json({ messages: [{ id: "abc" }] });
    }
    assert.equal(u.searchParams.get("format"), "metadata");
    assert.deepEqual(u.searchParams.getAll("metadataHeaders"), [
      "Subject",
      "From",
    ]);
    return Response.json({
      payload: {
        body: "never-return",
        headers: [{ name: "Subject", value: label }],
      },
    });
  }
  assert.equal(
    u.origin + u.pathname,
    "https://www.googleapis.com/drive/v3/files",
  );
  assert.equal(u.searchParams.get("fields"), "files(id,name,modifiedTime)");
  return Response.json({
    files: [
      {
        id: "X",
        name: label,
        modifiedTime: "2026-01-01",
        content: "never-return",
      },
    ],
  });
};

async function installation(name, sso = false) {
  const site = "https://" + name + ".invalid";
  process.env.ENTERPRISE_URL = site;
  const prefix = "SET search_path TO " + name;
  await db.exec(
    "CREATE SCHEMA " +
      name +
      ";" +
      prefix +
      `;
    CREATE TABLE enterprise_users(id text PRIMARY KEY,active boolean DEFAULT true,agents text[] DEFAULT ARRAY['mail','knowledge'],expires_at timestamptz DEFAULT 'infinity');
    INSERT INTO enterprise_users(id) VALUES ('owner'),('alice'),('bob'),('test');
    CREATE TABLE enterprise_policy(id integer PRIMARY KEY,version bigint); INSERT INTO enterprise_policy VALUES(1,1);
    ` +
      googleSchema +
      ";" +
      googleSchema,
  );
  const q = (sql, args) =>
    db.transaction(async (tx) => {
      await tx.exec(prefix);
      return tx.query(sql, args);
    });
  const user = async (id) =>
    (
      await q(
        "SELECT * FROM enterprise_users WHERE id=$1 AND active AND expires_at>now()",
        [id],
      )
    ).rows[0];
  const options = {
    q,
    sso,
    demo: false,
    json: (_, status, data) => ({ status, data }),
    body: (req) => JSON.stringify(req.input),
    tokenAuth: (req) => user(req.uid),
  };
  const market = googleMarketplace(options);
  const demo = googleMarketplace({ ...options, demo: true });
  async function send(uid, input, cookie = "", extra = {}, service = market) {
    const headers = {
      "x-lukas-request": "1",
      authorization: "Bearer " + uid.repeat(32),
      cookie,
      ...extra,
    };
    const output = {
      setHeader(k, v) {
        this[k] = v;
      },
    };
    const actor = await user(uid);
    if (!actor) return { status: 401 };
    const result = await service.handle(
      { uid, method: "POST", headers, input },
      output,
      actor,
    );
    return { ...result, cookies: output["set-cookie"] };
  }
  async function start(uid, kind, extra = {}) {
    const reply = await send(uid, { action: "connect", kind }, "", extra);
    assert.equal(reply.status, 200);
    const url = new URL(reply.data.url),
      p = url.searchParams;
    assert.equal(url.origin, "https://accounts.google.com");
    assert.equal(p.get("client_id"), "fixture.apps.googleusercontent.com");
    assert.equal(p.get("scope"), googleScopes[kind]);
    assert.equal(p.get("include_granted_scopes"), "false");
    assert.equal(p.get("code_challenge_method"), "S256");
    assert.equal(p.get("redirect_uri"), site + "/api/plugins/google/callback");
    assert.ok(!url.href.includes("test-only"));
    assert.match(reply.cookies[0], /Secure; HttpOnly; SameSite=Lax/);
    const browser = reply.cookies[0].split(";")[0];
    const code = randomBytes(16).toString("hex");
    const grant = {
      label: name + "-" + uid + "-" + kind,
      refresh: "refresh-" + code,
      scope: googleScopes[kind],
      uri: p.get("redirect_uri"),
      challenge: p.get("code_challenge"),
    };
    grants.set(code, grant);
    grants.set(grant.refresh, grant);
    async function callback(cookie = browser, tail = "") {
      const res = {
        writeHead(status, headers) {
          assert.equal(status, 303);
          Object.assign(this, headers);
        },
        end() {},
      };
      await market.callback(
        {
          url: grant.uri + "?state=" + p.get("state") + "&code=" + code + tail,
          headers: { cookie },
        },
        res,
      );
      assert.equal(res["cache-control"], "no-store");
      assert.ok(!JSON.stringify(res).includes(code));
      return res.location === "/#google-return"
        ? res["set-cookie"][1].split(";")[0]
        : null;
    }
    return { grant, callback, browser };
  }
  const view = async (uid) => market.view(await user(uid));
  async function link(uid, kind) {
    const flow = await start(uid, kind);
    const cookie = await flow.callback();
    assert.equal((await send(uid, { action: "finish" }, cookie)).status, 200);
    const revision = (await view(uid))[kind].revision;
    assert.ok(revision);
    return { kind, revision };
  }
  return { send, start, view, link, q, demo };
}
const a = await installation("alpha"),
  b = await installation("beta", true);
const read = (link) => ({ action: "read", ...link });
const drop = (link) => ({ action: "disconnect", ...link });
const finish = { action: "finish" };
const assertTitle = (result, title) => {
  assert.equal(result.status, 200);
  assert.equal(result.data.items[0].title, title);
  assert.doesNotMatch(
    JSON.stringify(result),
    /refresh-|access-|never-return|href/,
  );
};

await test("Callback requires browser, state, original account and login, consumes the grant once", async () => {
  const flow = await a.start("test", "gmail");
  assert.equal(await flow.callback(""), null);
  assert.equal(await flow.callback(flow.browser, "&state=duplicate"), null);
  const cookie = await flow.callback();
  const before = calls.length;
  assert.equal((await a.send("bob", finish, cookie)).status, 409);
  assert.equal(
    (
      await a.send("test", finish, cookie, {
        authorization: "Bearer other-key",
      })
    ).status,
    409,
  );
  assert.equal(calls.length, before);
  const pair = await Promise.all([
    a.send("test", finish, cookie),
    a.send("test", finish, cookie),
  ]);
  assert.deepEqual(pair.map((r) => r.status).sort(), [200, 409]);
  assert.equal(calls.length, before + 1);
  assert.equal((await a.send("test", finish, cookie)).status, 409);
});
await test("Separate staff and owner accounts, no foreign reads, overwrites or disconnects", async () => {
  const first = await a.link("alice", "gmail"),
    second = await a.link("bob", "gmail");
  const drive = await a.link("alice", "drive");
  const before = calls.length;
  for (const uid of ["owner", "bob"]) {
    for (const input of [
      read(first),
      drop(first),
      { ...read(first), user_id: "alice" },
      { action: "connect", kind: "gmail", user: "alice" },
    ])
      assert.equal((await a.send(uid, input)).status, 409);
    assert.ok(!JSON.stringify(await a.view(uid)).includes(first.revision));
  }
  assert.equal(
    (await a.send("alice", { kind: "gmail", action: "connect" })).status,
    409,
  );
  assert.equal(
    (await a.send("alice", { ...read(first), kind: "drive" })).status,
    409,
  );
  assert.equal(calls.length, before);
  assertTitle(await a.send("alice", read(first)), "alpha-alice-gmail");
  assertTitle(await a.send("bob", read(second)), "alpha-bob-gmail");
  assertTitle(await a.send("alice", read(drive)), "alpha-alice-drive");
  assert.equal((await a.send("alice", drop(first))).status, 200);
  assert.equal((await a.send("alice", read(first))).status, 409);
  assertTitle(await a.send("bob", read(second)), "alpha-bob-gmail");
  assertTitle(await a.send("alice", read(drive)), "alpha-alice-drive");
});
await test("Second organization, identical user ID, original SSO session required, copied ciphertext unusable", async () => {
  const sso = "__Host-lukas=" + "s".repeat(43);
  const flow = await b.start("alice", "drive", { cookie: sso });
  const cookie = await flow.callback();
  assert.equal(
    (
      await b.send(
        "alice",
        finish,
        "__Host-lukas=" + "t".repeat(43) + "; " + cookie,
      )
    ).status,
    409,
  );
  assert.equal(
    (await b.send("alice", finish, sso + "; " + cookie)).status,
    200,
  );
  const link = {
    kind: "drive",
    revision: (await b.view("alice")).drive.revision,
  };
  assertTitle(await b.send("alice", read(link), sso), "beta-alice-drive");
  assert.equal((await a.send("alice", read(link))).status, 409);
  const row = (
    await a.q(
      "SELECT secret,revision FROM enterprise_google_accounts WHERE user_id='alice' AND kind='drive'",
    )
  ).rows[0];
  assert.doesNotMatch(row.secret, /refresh-|alpha-alice/);
  await b.q(
    "UPDATE enterprise_google_accounts SET secret=$1, revision=$2 WHERE user_id='alice'",
    [row.secret, row.revision],
  );
  const before = calls.length;
  assert.equal(
    (
      await b.send(
        "alice",
        read({ kind: "drive", revision: row.revision }),
        sso,
      )
    ).status,
    409,
  );
  assert.equal(calls.length, before);
});
await test("Expired, superseded or policy-invalidated connections and incorrect scopes fail closed", async () => {
  const old = await a.start("test", "drive");
  const newer = await a.start("test", "drive");
  assert.equal(await old.callback(), null);
  await a.q(
    "UPDATE enterprise_google_accounts SET deadline=now() WHERE user_id='test' AND kind='drive'",
  );
  assert.equal(await newer.callback(), null);
  const stale = await a.start("test", "drive"),
    result = await stale.callback();
  await a.q("UPDATE enterprise_policy SET version=version+1");
  assert.equal((await a.send("test", finish, result)).status, 409);
  const wide = await a.start("test", "drive");
  wide.grant.scope += " extra";
  assert.equal(
    (await a.send("test", finish, await wide.callback())).status,
    409,
  );
  assert.equal((await a.view("test")).drive.revision, null);
});
await test("Demo, ungranted agent, missing request header, unsupported provider and inactive users", async () => {
  const before = calls.length;
  const input = { kind: "drive", action: "connect" };
  assert.equal((await a.send("owner", input, "", {}, a.demo)).status, 409);
  assert.equal(
    (await a.send("owner", input, "", { "x-lukas-request": "" })).status,
    409,
  );
  assert.equal(
    (await a.send("owner", { ...input, kind: "google-ads" })).status,
    409,
  );
  await a.q("UPDATE enterprise_users SET agents=ARRAY['mail'] WHERE id='test'");
  assert.equal((await a.send("test", input)).status, 409);
  await a.q("UPDATE enterprise_users SET active=false WHERE id='test'");
  assert.equal((await a.send("test", input)).status, 401);
  assert.equal(calls.length, before);
});
await test("Revocation in flight stops subsequent requests and drops stale data", async () => {
  const link = await a.link("owner", "gmail");
  const before = calls.length;
  intercept = async (u) => {
    if (u.pathname.endsWith("/messages"))
      await a.q(
        "UPDATE enterprise_users SET agents=ARRAY['knowledge'] WHERE id='owner'",
      );
  };
  const failed = await a.send("owner", read(link));
  assert.equal(failed.status, 409);
  assert.equal(calls.length, before + 2);
  assert.equal((await a.view("owner")).gmail.ready, false);
  assert.equal((await a.send("owner", drop(link))).status, 200);
  const drive = await a.link("owner", "drive");
  intercept = async (u) => {
    if (u.pathname.endsWith("/files")) await a.send("owner", drop(drive));
  };
  assert.equal((await a.send("owner", read(drive))).status, 409);
  intercept = async () => {};
});
await db.close();

await test("Marketplace preview is explicit, text only and cleared after errors", async () => {
  const readFile = (file) =>
    readFileSync(new URL(file, import.meta.url), "utf8");
  const { window } = new JSDOM(readFile("index.html"), {
    url: "https://alpha.invalid",
    runScripts: "outside-only",
  });
  const calls = [];
  window.fetch = async (path, options) => {
    if (path === "/health") return Response.json({ sso: false });
    assert.equal(path, "/api/plugins/google");
    const payload = JSON.parse(options.body);
    calls.push(payload);
    if (calls.length > 1)
      return Response.json({ error: "failed" }, { status: 409 });
    return Response.json({
      items: [{ title: "<img src=private>", subtitle: "mail" }],
    });
  };
  window.localStorage.setItem("enterpriseLanguage", "de");
  window.eval(
    readFile("language.js") +
      "\n" +
      readFile("workspace.js") +
      '\nstate={google:{gmail:{ready:true,revision:"fixture"},drive:{ready:true}},plugins:{}};renderPlugins();',
  );
  const list = window.document.getElementById("integrations");
  assert.match(list.textContent, /Mit Google verbinden/);
  const box = list.querySelector("details");
  box.open = true;
  const button = box.querySelector("button");
  assert.equal(calls.length, 0);
  await button.onclick();
  assert.match(box.textContent, /<img src=private>/);
  assert.equal(box.querySelector("img"), null);
  assert.deepEqual(calls, [
    { action: "read", kind: "gmail", revision: "fixture" },
  ]);
  await button.onclick();
  assert.doesNotMatch(box.textContent, /private/);
  window.close();
});

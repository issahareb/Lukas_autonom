// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { test } from "node:test";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import express from "express";
import { PGlite } from "@electric-sql/pglite";
import { lukasAuth } from "../src/middlewares/auth.ts";
import {
  personalPlugins,
  studioKey,
  trustedStudio,
} from "../src/plugins/market.ts";
import {
  registryEntries,
  checkListing,
  sealRegistry,
  openRegistry,
} from "../src/plugins/registry.ts";
import { googleScopes } from "../src/plugins/providers.ts";

test("Personal marketplace: local OAuth, provider boundaries and single-use campaign changes", async (t) => {
  const local = globalThis.fetch;
  const db = new PGlite();
  const original = { ...process.env };
  Object.assign(process.env, {
    LUKAS_API_TOKEN: "local-test",
    LUKAS_TRESOR_SCHLUESSEL: "s".repeat(40),
    LUKAS_PUBLIC_URL: "https://owner.invalid",
    GOOGLE_CLIENT_ID: "test",
    GOOGLE_CLIENT_SECRET: "test-secret",
    GOOGLE_ADS_VERSION: "v23",
    GOOGLE_ADS_DEVELOPER_TOKEN: "test-dev",
    META_ADS_VERSION: "v25.0",
    LUKAS_AD_CHANGES: "false",
    LUKAS_AD_CURRENCY: "EUR",
    LUKAS_AD_MAX_DAILY_CENTS: "2000",
    LUKAS_AD_AUTO_PAUSE: "true",
    LUKAS_ISOLATED_WORKSPACE: "",
    HIGGSFIELD_API_KEY: "",
    GOOGLE_ADS_LOGIN_CUSTOMER_ID: "",
  });
  await db.exec(
    await readFile(
      new URL(
        "../../../lib/db/migrations/0040_personal_plugins.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  await db.exec(
    "CREATE TABLE lukas_notstopp(id integer PRIMARY KEY,aktiv boolean); INSERT INTO lukas_notstopp VALUES (1,false)",
  );
  await db.exec(
    "CREATE TABLE lukas_mcp_servers(id integer,name text,url text,status text,enabled boolean,slug text)",
  );
  let stop = false,
    paused = false,
    scope = "",
    writes = 0,
    lost = false,
    shared = false,
    googleBudget = "10000000";
  const meta = {
    id: "456",
    account_id: "123",
    name: "Example",
    status: "ACTIVE",
    daily_budget: "1000",
    insights: { data: [{ spend: "4.00", clicks: "2" }] },
  };
  const gates = {
    stopped: async () => stop,
    paused: () => paused,
    studio: async () => [],
  };
  const routes = personalPlugins(db, gates);
  const app = express();
  app.use(express.json());
  app.use("/api", routes.oauth, lukasAuth, routes.owner);
  const server = app.listen(0, "127.0.0.1");
  t.after(async () => {
    globalThis.fetch = local;
    server.close();
    await db.close();
    process.env = original;
  });
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port + "/api/plugins";
  const official = "io.modelcontextprotocol.registry/official";
  const listing = {
    server: {
      name: "com.example/calendar",
      version: "2",
      remotes: [
        { type: "streamable-http", url: "https://mcp.example.com/mcp" },
      ],
    },
    _meta: { [official]: { status: "active", isLatest: true } },
  };
  const paths = [];
  globalThis.fetch = async (url, opts) => {
    const u = new URL(url);
    assert.equal(opts.redirect, "error");
    assert.equal(u.protocol, "https:");
    paths.push(u.pathname);
    if (u.host === "registry.modelcontextprotocol.io") {
      if (u.pathname.endsWith("/versions/latest"))
        return Response.json(listing);
      assert.equal(u.searchParams.get("search"), "calendar");
      assert.deepEqual(opts.headers, { Accept: "application/json" });
      return Response.json({
        servers: [listing],
        metadata: { nextCursor: "com.example/calendar:2" },
      });
    }
    if (u.host === "oauth2.googleapis.com") {
      if (opts.body.get("code"))
        assert.equal(opts.body.get("code_verifier").length, 43);
      return Response.json({
        scope,
        access_token: "access",
        refresh_token: "private-refresh",
      });
    }
    if (u.host === "gmail.googleapis.com") {
      if (u.pathname.endsWith("/messages"))
        return Response.json({ messages: [{ id: "abc" }] });
      assert.equal(u.searchParams.get("format"), "metadata");
      return Response.json({
        payload: {
          body: "secret-body",
          headers: [{ name: "Subject", value: "Test" }],
        },
      });
    }
    if (u.host === "www.googleapis.com")
      return Response.json({
        files: [
          {
            id: "file",
            name: "Brief",
            modifiedTime: "Today",
            content: "secret-body",
          },
        ],
      });
    if (u.host === "googleads.googleapis.com") {
      const resourceName = "customers/123/campaignBudgets/101";
      if (u.pathname.endsWith("googleAds:search"))
        return Response.json({
          results: [
            {
              campaign: { id: "456", name: "Search", status: "ENABLED" },
              customer: { currencyCode: "EUR" },
              campaignBudget: {
                resourceName,
                amountMicros: googleBudget,
                period: "DAILY",
                explicitlyShared: shared,
              },
              metrics: { clicks: "3", costMicros: "1230000" },
            },
          ],
        });
      assert.ok(u.pathname.endsWith("campaignBudgets:mutate"));
      const op = JSON.parse(opts.body).operations[0];
      assert.deepEqual(op, {
        update: { resourceName, amountMicros: "15000000" },
        updateMask: "amountMicros",
      });
      googleBudget = op.update.amountMicros;
      return Response.json({ results: [{ resourceName }] });
    }
    assert.equal(u.host, "graph.facebook.com");
    if (u.pathname.endsWith("act_123"))
      return Response.json({ currency: "EUR", campaigns: { data: [meta] } });
    assert.ok(u.pathname.endsWith("/456"));
    if (opts.method === "POST") {
      writes++;
      if (lost) throw Error("No response");
      meta.status = opts.body.get("status");
      return Response.json({ success: true });
    }
    return Response.json(meta);
  };
  const request = (path = "", body) =>
    local(base + path, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: "Bearer local-test",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
  async function call(path, body, code = 200) {
    const res = await request(path, body);
    assert.equal(res.status, code, path);
    return res.json();
  }
  assert.equal((await local(base)).status, 401);
  assert.equal((await call()).plugins.length, 5);
  assert.equal(paths.length, 0);
  process.env.LUKAS_MCP_ACCESS = "local";
  process.env.LUKAS_PLUGIN_REGISTRY = "on";
  await call("/registry", { search: "calendar" }, 409);
  assert.equal(paths.length, 0);
  process.env.LUKAS_MCP_ACCESS = "standard";
  const directory = await call("/registry", { search: "calendar" });
  assert.equal(directory.entries.length, 1);
  assert.equal(directory.next, "com.example/calendar:2");
  const { name, url, version } = directory.entries[0];
  const sealed = sealRegistry(42, url, "tokens", {
    access_token: "private-access",
  });
  assert.doesNotMatch(sealed, /private-access/);
  assert.equal(
    openRegistry(42, url, "tokens", sealed).access_token,
    "private-access",
  );
  assert.throws(() => openRegistry(41, url, "tokens", sealed));
  assert.throws(() =>
    openRegistry(42, "https://other.invalid", "tokens", sealed),
  );
  assert.throws(() => openRegistry(42, url, "verifier", sealed));
  const saved = await checkListing({ name, url, version });
  assert.match(saved.slug, /^registry-/);
  await assert.rejects(checkListing({ name, url, version: "1" }));
  await assert.rejects(
    checkListing({ name, url: "https://other.example.com/mcp", version }),
  );
  for (const item of [
    { url: "https://notexample.com" },
    { url: "https://example.com.link/mcp" },
    { url: "https://example.com/?token=x" },
    { url: "https://example.com@unrelated.org" },
    { url: "https://localhost" },
    { headers: [{ name: "authorization" }] },
    { url: "https://{account}.example.com" },
    { type: "stdio" },
  ]) {
    const sample = structuredClone(listing);
    Object.assign(sample.server.remotes[0], item);
    assert.deepEqual(registryEntries(sample), []);
  }
  assert.deepEqual(
    registryEntries({
      ...listing,
      _meta: { [official]: { status: "deleted", isLatest: true } },
    }),
    [],
  );
  assert.deepEqual(
    registryEntries({
      ...listing,
      _meta: { [official]: { status: "active", isLatest: false } },
    }),
    [],
  );
  assert.ok(trustedStudio("https://mcp.higgsfield.ai/mcp"));
  for (const url of [
    "https://mcp.higgsfield.ai.example",
    "http://mcp.higgsfield.ai",
    "https://mcp.higgsfield.ai@other.invalid",
  ])
    assert.equal(trustedStudio(url), false);
  await call("/higgsfield/connect", { key: "render-secret" });
  assert.equal(await studioKey(db), "render-secret");
  assert.doesNotMatch(
    JSON.stringify(
      (await db.query("SELECT secret FROM lukas_personal_plugins")).rows,
    ),
    /render-secret/,
  );
  await call("/higgsfield/disconnect", { revision: 1 });
  assert.equal(await studioKey(db), null);
  for (const id of ["drive", "gmail", "google-ads"]) {
    scope = googleScopes[id];
    const res = await request("/" + id + "/connect", { account: "123" });
    const cookie = res.headers.get("set-cookie").split(";")[0];
    const url = new URL((await res.json()).url);
    assert.equal(url.searchParams.get("scope"), scope);
    const redirect = async (cookie) =>
      (
        await local(
          base +
            "/google/callback?code=test&state=" +
            url.searchParams.get("state"),
          { headers: { cookie }, redirect: "manual" },
        )
      ).headers.get("location");
    assert.equal(await redirect(""), "/plugins?connected=0");
    assert.equal(await redirect(cookie), "/plugins?connected=1");
    assert.equal(await redirect(cookie), "/plugins?connected=0");
    const data = await call("/" + id + "/read", {});
    assert.doesNotMatch(JSON.stringify(data), /secret-body|private-refresh/);
    if (id !== "google-ads")
      assert.equal(data.items[0].title, id === "drive" ? "Brief" : "Test");
    else assert.equal(data.campaigns[0].spend, 123);
  }
  await call("/meta-ads/connect", { account: "123", key: "meta-private" });
  const status = async (id) => (await call()).plugins.find((p) => p.id === id);
  const ad = (action, body, code) => call("/meta-ads/" + action, body, code);
  assert.equal((await ad("read", {})).campaigns[0].spend, 400);
  const review = async (operation, cents = null, code = 200, id = "meta-ads") =>
    call(
      "/" + id + "/review",
      {
        revision: (await status(id)).revision,
        plan: { operation, cents, id: "456" },
      },
      code,
    );
  await review("pause", null, 409);
  process.env.LUKAS_AD_CHANGES = "true";
  shared = true;
  await review("budget", 1500, 409, "google-ads");
  shared = false;
  const google = await review("budget", 1500, 200, "google-ads");
  assert.equal(
    (await call("/google-ads/confirm", { nonce: google.nonce })).outcome,
    "verified",
  );
  await review("budget", 2001, 409);
  const stale = await review("pause");
  meta.name = "Updated";
  await ad("confirm", stale, 409);
  const plan = await review("pause");
  stop = true;
  await ad("confirm", plan, 409);
  stop = false;
  await db.exec("UPDATE lukas_notstopp SET aktiv=true");
  await ad("confirm", plan, 409);
  await db.exec("UPDATE lukas_notstopp SET aktiv=false");
  assert.equal(writes, 0);
  const pair = await Promise.all([
    request("/meta-ads/confirm", plan),
    request("/meta-ads/confirm", plan),
  ]);
  assert.deepEqual(pair.map((r) => r.status).sort(), [200, 409]);
  assert.equal(writes, 1);
  assert.equal(meta.status, "PAUSED");
  assert.equal(
    (await ad("confirm", await review("resume"))).outcome,
    "verified",
  );
  assert.equal(
    (await ad("confirm", await review("watch", 500))).outcome,
    "armed",
  );
  await routes.tick();
  assert.equal(writes, 2);
  meta.insights.data[0].spend = "5.00";
  paused = true;
  await routes.tick();
  assert.equal(writes, 2);
  paused = false;
  lost = true;
  await routes.tick();
  await personalPlugins(db, gates).tick();
  assert.equal(writes, 3);
  const row = await status("meta-ads");
  assert.ok(row.pending);
  await ad("disconnect", { revision: row.revision }, 409);
  await review("pause", null, 409);
  const ack = { event: row.pending, checked: true };
  await ad("acknowledge", ack, 409);
  await db.exec(
    "UPDATE lukas_campaign_actions SET created_at=now()-interval '3 minutes'",
  );
  await ad("acknowledge", ack);
  assert.equal((await status("meta-ads")).pending, null);
  assert.doesNotMatch(
    JSON.stringify(await call()),
    /meta-private|private-refresh|render-secret/,
  );
});

test("Registry registration with real router and database grants no tools", async (t) => {
  const { startPglite } = await import("../../../lib/db/pglite.mjs");
  const pg = await startPglite();
  const local = globalThis.fetch;
  const original = { ...process.env };
  let server, pool;
  t.after(async () => {
    globalThis.fetch = local;
    server?.close();
    await pool?.end();
    await pg.stop();
    process.env = original;
  });
  Object.assign(process.env, {
    DATABASE_URL: pg.url,
    LUKAS_API_TOKEN: "test-access",
    LUKAS_MCP_ACCESS: "standard",
    LUKAS_ISOLATED_WORKSPACE: "",
    LUKAS_PLUGIN_REGISTRY: "on",
  });
  ({ pool } = await import("@workspace/db"));
  assert.equal(pool.options.connectionString, pg.url);
  const migration = async (name) =>
    readFile(
      new URL("../../../lib/db/migrations/" + name + ".sql", import.meta.url),
      "utf8",
    );
  const sql = (await migration("0000_vengeful_lord_tyger"))
    .split("--> statement-breakpoint")
    .find((s) => s.includes('CREATE TABLE "lukas_mcp_servers"'));
  await pool.query(sql);
  await pool.query((await migration("0031_connector_scope")).split("--> statement-breakpoint")[0]);
  const { slugify } = await import("../src/lib/mcp.ts");
  assert.equal(slugify("___Higgsfield // STUDIO__"), "higgsfield_studio");
  assert.equal(slugify("a".repeat(23) + " / b"), "a".repeat(23));
  assert.equal(slugify("a".repeat(24) + "b"), "a".repeat(24));
  assert.equal(slugify("_".repeat(100_000)), "server");
  assert.equal(slugify("!!!"), "server");
  const mcp = (await import("../src/routes/mcp.ts")).default;
  const app = express();
  app.use(express.json());
  app.use("/api", lukasAuth, mcp);
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port + "/api/lukas/mcp";
  const entry = {
    name: "com.example/service",
    version: "1",
    url: "https://mcp.example.com/mcp",
  };
  globalThis.fetch = async (url) => {
    assert.equal(
      url,
      "https://registry.modelcontextprotocol.io/v0.1/servers/com.example%2Fservice/versions/latest",
    );
    return Response.json({
      server: {
        ...entry,
        remotes: [{ type: "streamable-http", url: entry.url }],
      },
      _meta: {
        "io.modelcontextprotocol.registry/official": {
          isLatest: true,
          status: "active",
        },
      },
    });
  };
  const submit = (registry) =>
    local(base, {
      method: "POST",
      headers: {
        Authorization: "Bearer test-access",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ registry }),
    });
  assert.equal((await submit({ ...entry, version: "2" })).status, 409);
  const registered = await submit(entry);
  assert.equal(registered.status, 201);
  const info = await registered.json();
  assert.equal(info.riskTier, "R2");
  assert.equal(info.status, "new");
  assert.match(info.slug, /^registry-/);
  assert.deepEqual(info.permittedTools, []);
  assert.equal((await submit(entry)).status, 409);
  const saved = await pool.query(
    "SELECT access_contract FROM lukas_mcp_servers",
  );
  assert.equal(saved.rows.length, 1);
  assert.deepEqual(saved.rows[0].access_contract.allowed, []);
});

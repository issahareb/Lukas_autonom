// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Real Express route and personal authorization. The worker is deliberately
// never started. Only an ephemeral PostgreSQL schema on loopback is permitted.
import { test } from "node:test";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import pg from "pg";
import express from "express";
import { policy } from "./fixture.mjs";

test("the personal API requires operator credentials even in development, honors emergency stop and rejects duplicate fields", async (t) => {
  const url = new URL(process.env.DATABASE_URL);
  assert(
    ["postgres:", "postgresql:"].includes(url.protocol) && url.hostname === "127.0.0.1" && !url.search && !url.hash,
    "Only disposable loopback PostgreSQL is supported",
  );
  const schema = "lab_auth_" + randomUUID().replaceAll("-", "");
  const admin = new pg.Client({ connectionString: url.href });
  await admin.connect();
  await admin.query("CREATE SCHEMA " + schema);
  url.searchParams.set("options", "-c search_path=" + schema);
  const apiKey = randomUUID();
  delete process.env.LUKAS_API_TOKEN;
  delete process.env.LUKAS_SPEND_ACCOUNT;
  Object.assign(process.env, {
    DATABASE_URL: url.href,
    NODE_ENV: "development",
    LUKAS_USAGE_READ_TOKEN: randomUUID(),
    LUKAS_LAB_ENABLED: "true",
    LUKAS_LAB_ENVIRONMENT_ID: policy.environmentId,
    LUKAS_LAB_PROJECT_ID: policy.projectId,
    LUKAS_LAB_SPEND_ACCOUNT: policy.account,
    LUKAS_LAB_DAILY_MICROUSD: "240000",
    LUKAS_LAB_MODEL: "local:fixture",
    LUKAS_LAB_PROJECT_TOKEN: policy.token,
    LUKAS_LOCAL_BASE_URL: "http://127.0.0.1:1/v1",
  });
  const { pool } = await import("@workspace/db");
  t.after(async () => {
    await pool.end();
    await admin.query("DROP SCHEMA " + schema + " CASCADE");
    await admin.end();
  });
  const q = (sql) => pool.query(sql);
  assert.equal((await q("SELECT current_schema()")).rows[0].current_schema, schema);
  await q(await readFile(new URL("../../lib/lukas-core/spend.sql", import.meta.url), "utf8"));
  await q(await readFile(new URL("../../lib/db/migrations/0016_emergency_stop_actions.sql", import.meta.url), "utf8"));
  await q(
    "INSERT INTO lukas_spend_accounts(id,limit_microusd,expires_at,active) VALUES('lab',1000000,now()+interval '1 day',true)",
  );
  await q("INSERT INTO lukas_spend_routes VALUES('lab','local','fixture',4096,10000)");
  const { developmentRoute } = await import("../../artifacts/api-server/src/routes/development.ts");
  const { lukasAuth } = await import("../../artifacts/api-server/src/middlewares/auth.ts");
  const app = express();
  app.use(
    express.json({
      verify: (req, _, buf) => {
        req.rawBody = buf;
      },
    }),
  );
  app.use("/api", lukasAuth, developmentRoute);
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const endpoint = "http://127.0.0.1:" + server.address().port + "/api/development";
  const send = async (payload, auth = apiKey, path = "") => {
    const res = await fetch(endpoint + path, {
      method: payload ? "POST" : "GET",
      headers: { authorization: "Bearer " + auth, "content-type": "application/json" },
      body: payload,
    });
    return { status: res.status, body: await res.json(), cache: res.headers.get("cache-control") };
  };
  assert.equal((await send()).status, 401);
  process.env.LUKAS_API_TOKEN = apiKey;
  assert.equal((await send(undefined, process.env.LUKAS_USAGE_READ_TOKEN)).status, 401);
  const list = await send();
  assert.equal(list.status, 200);
  assert.match(list.cache, /no-store/);
  assert.equal(list.body.quote.reservation, 90_000);
  const body = JSON.stringify({
    requestId: randomUUID(),
    brief: "Private prototype",
    check: "Start",
    maxMicros: 90_000,
    model: "local:fixture",
  });
  assert.equal((await send('{"check":"forged",' + body.slice(1))).status, 400);
  const job = await send(body);
  assert.equal(job.status, 202);
  assert.equal((await send(undefined, apiKey, "/" + job.body.id)).body.state, "queued");
  assert.equal((await send("{}", apiKey, "/" + job.body.id + "/cancel")).status, 202);
  await q("INSERT INTO lukas_notstopp(aktiv) VALUES(true)");
  assert.equal((await send(body)).status, 403);
  assert.equal((await q("SELECT * FROM lukas_spend_attempts")).rowCount, 0);
});

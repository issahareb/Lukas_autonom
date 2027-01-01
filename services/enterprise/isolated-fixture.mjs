// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Local integration fixture. Never inherit provider credentials or a production schema.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import pg from "pg";

const random = () => randomBytes(32).toString("hex");

async function freePort() {
  const listener = createServer().listen(0, "127.0.0.1");
  await once(listener, "listening");
  const { port } = listener.address();
  listener.close();
  await once(listener, "close");
  return port;
}

export async function isolatedFixture() {
  const url = new URL(process.env.DATABASE_URL);
  assert(["postgres:", "postgresql:"].includes(url.protocol) &&
    url.hostname === "127.0.0.1" && !url.search && !url.hash,
    "Use disposable loopback PostgreSQL without connection parameters");
  const ns = "isolation_" + randomBytes(10).toString("hex");
  const admin = new pg.Client({ connectionString: url.href });
  await admin.connect();
  try {
    await admin.query("CREATE SCHEMA " + ns);
    await admin.query("SET search_path TO " + ns);
  } catch (error) {
    await admin.end();
    throw error;
  }
  url.searchParams.set("options", "-c search_path=" + ns);
  const owner = random(), key = random();
  let child, exited, base;
  const call = async (path, token = owner, body) => {
    const response = await fetch(base + path, {
      method: body === undefined ? "GET" : "POST", redirect: "error",
      signal: AbortSignal.timeout(6000),
      headers: { authorization: "Bearer " + token, "content-type": "application/json", "x-lukas-request": "1" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, data: await response.json() };
  };
  async function stop() {
    if (!child) return;
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    const timer = setTimeout(() => child.kill("SIGKILL"), 3000);
    try { await exited; } finally { clearTimeout(timer); child = undefined; }
  }
  async function start({ limit, runCaps, invite, development = false, demo = false,
    panelOrigins, deploymentModels = "local:fixture", modelPort, checkMarker } = {}) {
    if (modelPort !== undefined)
      assert(Number.isInteger(modelPort) && modelPort > 0 && modelPort < 65536 && !development);
    await stop();
    const port = await freePort();
    base = "http://127.0.0.1:" + port;
    const entry = development ? "../../scripts/development/enterprise-fixture.mjs" : "./server.mjs";
    const imports = modelPort === undefined ? [] : ["--import", new URL("./provider-fixture.mjs", import.meta.url).href];
    child = spawn(process.execPath, [...imports, fileURLToPath(new URL(entry, import.meta.url))], {
      env: {
        PATH: process.env.PATH, NODE_ENV: "production", PORT: String(port), DATABASE_URL: url.href,
        ENTERPRISE_BIND_HOST: "127.0.0.1", ENTERPRISE_ISOLATED_DB: "true",
        ENTERPRISE_MODE: demo ? "demo" : "standard",
        ENTERPRISE_QA_CHILD: "true", ENTERPRISE_QA_SCHEMA: ns,
        ENTERPRISE_BOOTSTRAP_TOKEN: owner, ENTERPRISE_PLUGIN_KEY: key,
        ENTERPRISE_ALLOWED_MODELS: deploymentModels, LUKAS_LOCAL_BASE_URL: "http://127.0.0.1:1/v1",
        ...(panelOrigins === undefined ? {} : { ENTERPRISE_PANEL_ORIGINS: panelOrigins }),
        ...(modelPort === undefined ? {} : {
          AI_INTEGRATIONS_OPENAI_API_KEY: "fixture",
          AI_INTEGRATIONS_OPENAI_BASE_URL: "http://127.0.0.1:" + modelPort + "/v1",
        }),
        ...(checkMarker === undefined ? {} : { ENTERPRISE_MODEL_CHECK: checkMarker }),
        ...(runCaps && {
          ENTERPRISE_RUNS_PER_USER_DAY: String(runCaps[0]),
          ENTERPRISE_RUNS_PER_DAY: String(runCaps[1]),
          ENTERPRISE_PARALLEL_RUNS: String(runCaps[2]),
        }),
        ...(limit === undefined ? {} : { ENTERPRISE_ACCOUNT_LIMIT: String(limit) }),
        ...(invite === undefined ? {} : { ENTERPRISE_TRIAL_SHA256: invite }),
      }, stdio: "ignore",
    });
    exited = once(child, "exit");
    for (let i = 0; i < 150; i++) {
      if (child.exitCode !== null || child.signalCode !== null) throw Error("Isolated server exited during startup");
      const state = await call("/api/state").catch(() => undefined);
      if (state?.status === 200 && state.data.user?.role === "owner") return;
      await wait(100);
    }
    throw Error("Isolated server did not start");
  }
  return {
    query: (sql, params) => admin.query(sql, params),
    start, call, owner, get base() { return base; }, get pid() { return child?.pid; },
    create: (name, options = {}) => call("/api/users", owner, { name, role: "employee", agents: [], ...options }),
    edit: (id, active) => call("/api/users/update", owner, { id, active, agents: [], role: "employee" }),
    expire: id => admin.query("UPDATE " + ns + ".enterprise_users SET expires_at=now()-interval '1 minute' WHERE id=$1", [id]),
    async close() {
      try {
        await stop();
        await admin.query("DROP SCHEMA " + ns + " CASCADE");
      } finally { await admin.end(); }
    },
  };
}

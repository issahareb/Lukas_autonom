// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The usage card against a real PostgreSQL and the real route: what today cost, what is left of an
 * entered balance, and that a call without a measurement is never counted as free.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import pg from "pg";
import { createTestDatabase } from "../../../lib/db/disposable.mjs";

const dir = await mkdtemp(join(process.cwd(), ".check-usage-card-"));
const realFetch = globalThis.fetch;
let fixture, server, m, db;
try {
  fixture = await createTestDatabase();
  process.env.DATABASE_URL = fixture.url;
  for (const name of ["ANTHROPIC_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "LUKAS_LOCAL_BILLABLE"]) delete process.env[name];
  process.env.AI_INTEGRATIONS_OPENAI_API_KEY = "sk-test-openai";
  process.env.OPENROUTER_API_KEY = "sk-or-test";
  const deploy = spawnSync("npm", ["run", "db:deploy"], { cwd: process.cwd(), env: process.env, encoding: "utf8" });
  assert.equal(deploy.status, 0, deploy.stdout + deploy.stderr);
  const out = join(dir, "e.mjs");
  await build({
    stdin: {
      contents: [
        "export { default as card } from './artifacts/api-server/src/routes/usage-card';",
        "export * from './artifacts/api-server/src/lib/usage-card';",
        "export { pool } from '@workspace/db';",
        "export { default as express } from 'express';",
      ].join("\n"),
      resolveDir: process.cwd(),
    },
    outfile: out, bundle: true, platform: "node", format: "esm", packages: "external", logLevel: "silent",
    plugins: [{ name: "local", setup(x) {
      x.onResolve({ filter: /^@workspace\/db$/ }, () => ({ path: join(process.cwd(), "lib/db/src/index.ts") }));
      x.onResolve({ filter: /^@workspace\/lukas-core\// }, a => ({ path: join(process.cwd(), "lib/lukas-core/src", a.path.slice("@workspace/lukas-core/".length) + ".ts") }));
    } }],
  });
  m = await import(pathToFileURL(out).href);
  m.pool.on("error", () => {});
  const app = m.express();
  app.use(m.express.json());
  app.use("/api", m.card);
  server = await new Promise(ok => { const s = app.listen(0, "127.0.0.1", () => ok(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  // OpenRouter answers here. Nothing leaves this machine.
  let openRouter = { data: { limit: 20, limit_remaining: 5 } }, asked = 0;
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith(base)) return realFetch(url, init);
    assert.equal(String(url), "https://openrouter.ai/api/v1/key");
    assert.equal(init.headers.Authorization, "Bearer sk-or-test");
    asked++;
    return Response.json(openRouter);
  };
  db = new pg.Client({ connectionString: fixture.url }); db.on("error", () => {}); await db.connect();
  const call = async (method, path, body) => {
    const r = await fetch(base + path, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
    return { status: r.status, json: await r.json() };
  };
  const minutes = n => new Date(Date.now() + n * 60_000);
  const job = async (started, ended, status = ended ? "antwort" : "laeuft") => {
    const id = randomUUID();
    await db.query("INSERT INTO lukas_verbrauch_auftraege(id,root_id,quelle,status,conversation_id,gestartet_at,beendet_at) VALUES ($1,$1,'chat',$2,7,$3,$4)", [id, status, started, ended]);
    return id;
  };
  const used = (root, at, model, [fresh, output, read, write], provider = "openai", proof = null) => db.query(
    `INSERT INTO lukas_verbrauch_aufrufe(id,auftrag_id,root_id,model,provider,quelle,phase,status,eingabe,ausgabe,cache_lesen,cache_schreiben,kontext,dauer_ms,gestartet_at,nachweis)
     VALUES ($1,$2,$2,$3,$4,'chat','antwort','ok',$5,$6,$7,$8,'{}',10,$9,$10)`, [randomUUID(), root, model, provider, fresh, output, read, write, at, proof]);
  const near = (a, b, text) => assert(Math.abs(a - b) < 1e-6, `${text}: ${a} instead of ${b}`);

  // An empty Lukas shows zero and no invented balance.
  let card = (await call("GET", "/lukas/limits")).json;
  assert.equal(card.plan, null);
  assert.deepEqual({ ...card.today, since: 0 }, { usd: 0, tokens: 0, calls: 0, unpriced: 0, since: 0, cachedPercent: null, breakdown: {tokenUsd:0,searchUsd:0,searches:0,otherUsd:0} });
  assert.deepEqual(card.credits.map(c => [c.id, c.leftUsd, c.leftPercent, c.basis]), [["openai", null, null, null], ["openrouter", 5, 25, "provider"]], "only connected accounts");

  // Today and yesterday. gpt-6.1-terra costs 1 / 0.05 / 1.25 / 5 USD for a million tokens.
  const old = await job(minutes(-600), minutes(-599)), done = await job(minutes(-30), minutes(-29));
  await used(old, minutes(-600), "gpt-6.1-terra", [200_000, 0, 0, 0]);
  await used(done, minutes(-30), "gpt-6.1-terra", [50_000, 10_000, 100_000, 50_000]);
  await used(done, minutes(-29), "qwen3:8b", [50_000, 1_000, 0, 0], "local");
  await used(done, minutes(-29), "vendor/model", [10, 10, 0, 0], "local", { version: 1, usage: { cost: 0.02 } });
  await used(done, minutes(-29), "gpt-from-the-future", [10, 0, 0, 0]);
  await used(done, minutes(-28), "gpt-6.1-terra", [null, null, null, null]);
  const since = `?since=${encodeURIComponent(minutes(-60).toISOString())}`;
  card = (await call("GET", "/lukas/limits" + since)).json;
  near(card.today.usd, 0.05 + 0.05 + 0.005 + 0.0625 + 0.02, "today in USD, own models are free, reported amounts count");
  assert.equal(card.today.tokens, 210_000 + 51_000 + 20 + 10);
  assert.equal(card.today.cachedPercent, 40);
  assert.equal(card.today.calls, 5);
  assert.equal(card.today.unpriced, 2, "a missing measurement and an unknown price are named, not counted as free");

  // The entered balance goes down with every call after it, not with older ones.
  assert.equal((await call("PUT", "/lukas/limits/credit/openai", { usd: 2 })).status, 200);
  await db.query("UPDATE lukas_openai_guthaben SET bestaetigt_at=$1 WHERE id=1", [minutes(-60)]);
  let credit = (await call("GET", "/lukas/limits" + since)).json.credits[0];
  near(credit.spentUsd, 0.1675, "spent since the entry"); near(credit.leftUsd, 1.8325, "left");
  assert.equal(credit.leftPercent, 91); assert.equal(credit.basis, "entered");
  await db.query("UPDATE lukas_openai_guthaben SET bestaetigt_at=$1 WHERE id=1", [minutes(-700)]);
  credit = (await call("GET", "/lukas/limits")).json.credits[0];
  near(credit.leftUsd, 1.6325, "older calls count when the balance is older");
  await call("PUT", "/lukas/limits/credit/openai", { usd: 50 });
  credit = (await call("GET", "/lukas/limits")).json.credits[0];
  assert.deepEqual([credit.leftUsd, credit.leftPercent], [50, 100], "a top-up is a new entry");
  await call("PUT", "/lukas/limits/credit/openai", { usd: 0 });
  assert.equal((await call("GET", "/lukas/limits")).json.credits[0].leftPercent, 0);
  assert.deepEqual(m.remaining(10, 25), { leftUsd: 0, leftPercent: 0 }, "never below zero");

  // What is running now. A task from before the last start is over, whatever the table says.
  const live = await job(minutes(0), null);
  await job(minutes(-3000), null);
  await used(live, minutes(0), "gpt-6.2-sol", [100_000, 3_000, 0, 0]);
  card = (await call("GET", "/lukas/limits")).json;
  assert.deepEqual(card.running.map(r => [r.id, r.model, r.outputTokens, r.conversationId]), [[live, "gpt-6.2-sol", 3000, 7]]);
  near(card.running[0].usd, 0.23, "the running task");

  // Separately recorded estimates include the fee once. A legacy combined
  // amount remains opaque. A provider total takes priority over an estimate.
  const fee = {count: 2, feeMicros: 20000, estimatedMicros: 22200};
  const start = minutes(-2);
  await used(live, start, "gpt-6-luna", [20000, 400, 0, 0], "openai", {version:2,search:fee});
  await used(live, start, "gpt-6-luna", [20000, 400, 0, 0], "openai", {version:2,usage:{cost:0.0122}});
  await used(live, start, "gpt-6-luna", [20000, 400, 0, 0], "openai", {version:2,search:fee,usage:{cost:0.03}});
  const recent = (await call("GET", "/lukas/limits?since=" + encodeURIComponent(start.toISOString()))).json;
  assert.deepEqual(recent.today.breakdown, {tokenUsd:0.2322,searchUsd:0.02,searches:2,otherUsd:0.0422});
  near(recent.today.usd, 0.2944, "search included once");
  near(recent.running[0].usd, recent.today.usd, "same running cost");

  // Nonsense is refused and OpenRouter is not asked on every look.
  for (const bad of ["gestern", "2020-01-01T00:00:00Z", minutes(600).toISOString()]) assert.equal((await call("GET", `/lukas/limits?since=${encodeURIComponent(bad)}`)).status, 400, bad);
  for (const [account, body] of [["openai", { usd: -1 }], ["openai", { usd: "5" }], ["openai", {}], ["openai", { usd: 5, more: 1 }], ["toString", { usd: 5 }], ["endpunkt", { usd: 5 }]])
    assert.equal((await call("PUT", `/lukas/limits/credit/${account}`, body)).status, 400, account + JSON.stringify(body));
  assert.equal(asked, 1);
  assert(!JSON.stringify(card).includes("sk-"), "no key leaves the server");
  console.log("PASS usage card: today, balance, running task and refused input");
} finally {
  globalThis.fetch = realFetch;
  server?.closeAllConnections?.(); server?.close();
  await db?.end().catch(() => {});
  await m?.pool.end().catch(() => {});
  await fixture?.close?.();
  await rm(dir, { recursive: true, force: true });
}

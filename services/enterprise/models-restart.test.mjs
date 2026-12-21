// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Real application restarts, an isolated PostgreSQL schema and loopback Responses fixture.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { once } from "node:events";
import { createServer } from "node:http";
import { isolatedFixture } from "./isolated-fixture.mjs";

const requests = [];
const direct = "openai:gpt-6-luna";
const extra = "openai:gpt-7-test";
const old = "local:fixture";
let waiting;
async function whileAnswerPending(callback) {
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  waiting = { started, release };
  const request = manage("approve", { model: extra });
  try {
    await Promise.race([started.promise, request.then(() => assert.fail("Approval did not call fixture"))]);
    await callback();
  } finally {
    release.resolve();
    waiting = null;
  }
  return request;
}
const upstream = createServer(async (req, res) => {
  res.setHeader("content-type", "application/json");
  let raw = "";
  for await (const part of req) raw += part;
  const body = JSON.parse(raw);
  requests.push(body);
  if (waiting && body.model === extra.slice(7)) {
    waiting.started.resolve();
    await waiting.release.promise;
  }
  res.end(JSON.stringify({
    id: "local", object: "response", model: body.model, status: "completed",
    output: [{ type: "message", role: "assistant", content: [
      { type: "output_text", text: "17", annotations: [] },
    ] }],
    usage: { input_tokens: 15, output_tokens: 8, total_tokens: 23 },
  }));
});
const db = await isolatedFixture();
const state = async () => (await db.call("/api/state")).data;
const select = model => db.call("/api/model", db.owner, { agent: "writer", model });
const run = (model = "auto") => db.call("/api/run", db.owner, {
  agent: "writer", query: "Please draft a reply", model,
});
const manage = (action, options = {}) =>
  db.call("/api/providers", db.owner, { provider: "included", action, ...options });
try {
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  const config = { modelPort: upstream.address().port, deploymentModels: direct, checkMarker: "fixture-1" };
  await db.start();
  for (const name of ["0007_heavy_hulk", "0013_tricky_brother_voodoo"]) {
    const sql = readFileSync(new URL("../../lib/db/migrations/" + name + ".sql", import.meta.url), "utf8");
    await db.query(sql);
  }
  // Match a pre-change install. It seeded its entire boot list as approved.
  await db.query("UPDATE enterprise_model_accounts SET approved=catalog WHERE provider='included'");
  assert.deepEqual((await state()).models, [old]);
  assert.equal((await select(old)).status, 200);
  await db.start(config);
  const updated = await state();
  assert.deepEqual(updated.models, [direct], "A removed startup route must not be selectable");
  assert.equal(updated.settings.writer, old, "A removed preference must not silently become Auto");
  if (process.env.ENTERPRISE_BROWSER_TEST === "1" || process.env.BROWSER_EXECUTABLE_PATH) {
    const { chromium } = await import("playwright");
    const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE_PATH });
    try {
      for (const [locale, width, title, label] of [
        ["de-DE", 390, "Texter", /Modell nicht verfügbar/],
        ["en-US", 1440, "Writer", /Model unavailable/],
      ]) {
        const page = await browser.newPage({ locale, viewport: { width, height: 844 } });
        page.setDefaultTimeout(7500);
        await page.route("**/*", route => new URL(route.request().url()).origin === db.base
          ? route.continue() : route.abort());
        await page.goto(db.base);
        await page.fill("#key", db.owner);
        await page.click("#signin");
        await page.waitForSelector("#workspace");
        await page.locator("#agentCards button").filter({ hasText: title }).click();
        const choice = page.locator("#model");
        assert.equal(await choice.inputValue(), old);
        assert.match(await choice.locator("option:checked").innerText(), label);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await page.close();
      }
    } finally { await browser.close(); }
    console.log("PASS stale selection shown at 390px in German and 1440px in English");
  }
  assert.equal((await select(old)).status, 403);
  assert.equal((await run(old)).status, 422);
  assert.equal((await run()).status, 422);
  assert.equal((await db.call("/api/run", db.owner, {
    members: ["analyst", "writer"], query: "Please draft a reply",
  })).status, 422);
  const flow = (action, params) => db.call("/api/flows", db.owner, {
    name: "Team check", action, ...params,
  });
  assert.equal((await flow("save", { members: ["analyst", "writer"] })).status, 200);
  assert.equal((await flow("run", { query: "Please draft a reply" })).status, 422,
    "A saved workflow with an unavailable later agent must not be queued");
  assert.equal((await db.query("SELECT FROM enterprise_flow_jobs")).rowCount, 0);
  assert.equal(requests.length, 0, "Unresolved choices must stop before calling another provider");
  assert.equal((await db.query("SELECT * FROM enterprise_runs")).rowCount, 0);
  assert.equal((await select("auto")).status, 200);
  assert.equal((await run()).status, 200);
  assert.deepEqual(requests.map(p => p.model), [direct.slice(7)]);
  console.log("PASS removed startup entry withheld, affected selection preserved, no silent switch or earlier group charge");

  // Catalog discovery requires HTTPS, even on loopback. Install a simulated
  // catalog result, then exercise the actual owner approval and metered test.
  assert.equal((await manage("refresh")).status, 422);
  await db.query("UPDATE enterprise_model_accounts SET catalog=$1,checked=now(),failed=false WHERE provider='included'", [[direct, extra]]);
  assert.ok((await state()).modelCatalog.pending.some(p => p.model === extra));
  const first = await whileAnswerPending(async () => {
    assert.equal((await manage("approve", { model: extra })).status, 409);
    assert.equal(requests.length, 2, "Two concurrent approvals must charge at most one test");
  });
  assert.equal(first.status, 200);
  assert.equal(requests.length, 2, "Only the explicit operator test may place a probe");
  assert.equal((await manage("tier", { model: extra, tier: "basic" })).status, 200);
  assert.equal((await select(extra)).status, 200);
  await db.start(config);
  const after = await state();
  assert.deepEqual(after.models, [direct, extra]);
  assert.equal(after.modelCatalog.tiers.basic, extra);
  assert.equal(after.settings.writer, extra);
  assert.equal((await run()).status, 200);
  assert.equal(requests.at(-1).model, extra.slice(7));
  console.log("PASS an explicitly tested and approved catalog model survives a process restart");

  await db.query("INSERT INTO enterprise_model_checks(marker,model,ok) VALUES('fixture-1',$1,false)", [extra]);
  await db.start(config);
  const failed = await state();
  assert.deepEqual(failed.models, [direct]);
  assert.equal(failed.modelCatalog.tiers.basic, undefined);
  assert.equal((await run()).status, 422);
  assert.equal(requests.length, 3);
  assert.equal((await manage("approve", { model: extra })).status, 422);
  assert.equal(requests.length, 3);
  await db.start({ ...config, checkMarker: "next-marker" });
  assert.deepEqual((await state()).models, [direct, extra]);
  console.log("PASS failed deployment check wins over a prior catalog approval, inactive tier ignored, fresh marker checked");

  await db.start({ ...config, deploymentModels: old });
  assert.deepEqual((await state()).models, [old], "A local-only installation must not retain an external route");
  assert.equal((await run()).status, 422);
  assert.equal(requests.length, 3);
  await db.start({ ...config, deploymentModels: "" });
  assert.deepEqual((await state()).models, []);
  assert.equal((await run()).status, 422);
  assert.equal(requests.length, 3);
  console.log("PASS no old cloud routes in local-only and unconfigured restarts");

  await db.start({ ...config, checkMarker: "next-marker" });
  assert.deepEqual((await state()).models, [direct, extra]);
  await db.query("UPDATE enterprise_runs SET status='failed' WHERE channel='catalog'");
  assert.deepEqual((await state()).models, [direct]);
  assert.equal((await run()).status, 422);
  assert.equal(requests.length, 3);
  console.log("PASS approval without a matching completed model test has no execution rights");

  await db.query("UPDATE enterprise_model_accounts SET approved='{}' WHERE provider='included'");
  const lost = await whileAnswerPending(async () => {
    await db.query("UPDATE enterprise_model_accounts SET catalog=$1 WHERE provider='included'", [[direct]]);
  });
  assert.equal(lost.status, 422);
  assert.deepEqual((await state()).models, [direct]);
  await db.query("UPDATE enterprise_model_accounts SET catalog=$1 WHERE provider='included'", [[direct, extra]]);
  await db.query(`CREATE FUNCTION refuse_catalog_result() RETURNS trigger LANGUAGE plpgsql AS $fail$
    BEGIN IF NEW.agent='model-test' AND NEW.status='completed' THEN RAISE EXCEPTION 'fixture failure'; END IF;
    RETURN NEW; END; $fail$;
    CREATE TRIGGER reject_result BEFORE UPDATE ON enterprise_runs FOR EACH ROW EXECUTE FUNCTION refuse_catalog_result();`);
  assert.equal((await manage("approve", { model: extra })).status, 422);
  await db.query("DROP TRIGGER reject_result ON enterprise_runs");
  assert.deepEqual((await db.query("SELECT approved FROM enterprise_model_accounts WHERE provider='included'")).rows[0].approved, []);
  assert.deepEqual((await state()).models, [direct]);
  const blocked = await whileAnswerPending(async () => {
    await db.query("UPDATE enterprise_users SET active=false WHERE id='owner'");
  });
  assert.equal(blocked.status, 422);
  await db.query("UPDATE enterprise_users SET active=true WHERE id='owner'");
  assert.deepEqual((await state()).models, [direct]);
  assert.equal(requests.length, 6);
  assert.equal((await db.query("SELECT FROM enterprise_runs WHERE channel='catalog' AND status<>'failed'")).rowCount, 0);
  console.log("PASS removal of model or owner mid-call and failed persistence cannot grant model access");

  await db.query("UPDATE enterprise_model_accounts SET catalog=$1,approved=$1 WHERE provider='included'", [[direct]]);
  assert.equal((await select(direct)).status, 200);
  await db.start({ ...config, deploymentModels: old });
  assert.deepEqual((await state()).models, [old]);
  assert.equal((await run()).status, 422);
  assert.equal(requests.length, 6);
  console.log("PASS historical cloud seed and last preference cannot send a cloud request after moving to local");
} finally {
  await db.close();
  upstream.closeAllConnections();
  upstream.close();
}

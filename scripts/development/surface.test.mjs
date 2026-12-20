// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Real login/authorization and built UIs. For the enabled flow only, route the
// development calls into the same handler with in-process, fixed test providers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { chromium, webkit } from "playwright-core";
import pg from "pg";
import { isolatedFixture } from "../../services/enterprise/isolated-fixture.mjs";
import { policy, sample, sampleImage, cartWithRecords } from "./fixture.mjs";
import { DevelopmentService } from "../../lib/lukas-core/src/development/service.ts";
import { JobStore } from "../../lib/lukas-core/src/development/store.ts";
import { DevelopmentWorker } from "../../lib/lukas-core/src/development/worker.ts";
import { RUNNER, payload, parseVerdict } from "../../lib/lukas-core/src/development/runner.ts";

const personalPath = new URL("../../artifacts/lukas-ui/dist/public/", import.meta.url);
const snapshots = process.env.LUKAS_LAB_SCREENSHOTS;
const touch = process.env.LUKAS_LAB_TEST_WEBKIT === "1";
async function snapshot(page, name) {
  const size = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
  assert.ok(size[0] <= size[1] + 1, name + " overflows " + size.join("/"));
  if (snapshots) await page.screenshot({ path: snapshots + "/" + name + ".jpg", quality: 88, fullPage: false });
}
async function mockPersonal(page) {
  await page.addInitScript(() => {
    localStorage.setItem("lukas_token", "fixture");
  });
  await page.route("**/*", async (r) => {
    const { hostname, pathname } = new URL(r.request().url());
    if (hostname !== "127.0.0.1") return r.abort();
    if (pathname.startsWith("/api/"))
      return r.fulfill({ json: pathname.endsWith("einrichtung") ? { eingerichtet: true } : {} });
    if (pathname === "/development")
      return r.fulfill({ path: new URL("index.html", personalPath).pathname, contentType: "text/html" });
    if (!/^\/assets\/[\w.-]+$/.test(pathname)) return r.abort();
    return r.fulfill({ path: new URL(pathname.slice(1), personalPath).pathname });
  });
}

async function setupController(t, edition) {
  const url = new URL(process.env.DATABASE_URL);
  assert(
    ["postgres:", "postgresql:"].includes(url.protocol) && url.hostname === "127.0.0.1" && !url.search && !url.hash,
  );
  const schema = "surface_" + randomUUID().replaceAll("-", "");
  const admin = new pg.Client({ connectionString: url.href });
  await admin.connect();
  await admin.query("CREATE SCHEMA " + schema);
  const pool = new pg.Pool({ connectionString: url.href, options: "-c search_path=" + schema });
  t.after(async () => {
    await pool.end();
    await admin.query("DROP SCHEMA " + schema + " CASCADE");
    await admin.end();
  });
  assert.equal((await pool.query("SELECT current_schema()")).rows[0].current_schema, schema);
  await pool.query(await readFile(new URL("../../lib/lukas-core/spend.sql", import.meta.url), "utf8"));
  await pool.query(
    "INSERT INTO lukas_spend_accounts(id,limit_microusd,expires_at,active) VALUES('lab',1000000,now()+interval '1 day',true)",
  );
  await pool.query("INSERT INTO lukas_spend_routes VALUES('lab','local','fixture',4096,10000)");
  const store = new JobStore(pool, edition, policy);
  const access = { allowed: async () => true, beforeAttempt: async () => async () => {} };
  const source = edition === "enterprise" ? cartWithRecords : sample;
  const broken = { ...source, css: sample.css + "main{min-width:800px}" };
  const corrected = { ...source, summary: "Daybreak · Single origin coffee" };
  const outputs = [broken, corrected];
  const calls = [];
  const worker = new DevelopmentWorker(
    store,
    access,
    async (_a, failure) => {
      calls.push(failure || "first");
      return JSON.stringify(failure ? corrected : broken);
    },
    {
      preflight: async () => {},
      create: async () => ({
        id: "guest",
        prepare: async () => sampleImage,
        verify: async (project, check, _signal, interaction, storage) => {
          // Only test authored fixtures may ever run on the test host.
          assert.deepEqual(project, outputs[calls.length - 1]);
          assert.deepEqual(interaction, { button: "Add coffee", outcome: "1 bag in cart" });
          assert.equal(storage, edition === "enterprise" ? "sqlite" : undefined);
          const input = payload(project, check, "fixture", interaction, storage);
          const child = spawnSync(process.execPath, ["-e", RUNNER], {
            input,
            encoding: "utf8",
            timeout: 45000,
            maxBuffer: 2_000_000,
            env: {
              PATH: process.env.PATH,
              HOME: process.env.TMPDIR || "/tmp",
              TMPDIR: process.env.TMPDIR || "/tmp",
            },
          });
          assert.equal(child.status, 0);
          return parseVerdict(child.stdout, input);
        },
      }),
      destroy: async () => {
        calls.push("removed");
      },
    },
  );
  const api = new DevelopmentService(store, access, worker);
  return { api, calls, worker };
}

for (const edition of ["personal", "enterprise"])
  test(edition + " development on phone and desktop", { timeout: 90_000 }, async (t) => {
    const isEnterprise = edition === "enterprise";
    const { api, calls, worker } = await setupController(t, edition);
    const browser = touch
      ? await webkit.launch({ executablePath: webkit.executablePath() })
      : await chromium.launch({ executablePath: process.env.CHROMIUM || "/usr/bin/chromium" });
    t.after(() => browser.close());
    const page = await browser.newPage({
      isMobile: touch,
      hasTouch: touch,
      viewport: { width: 390, height: 844 },
      locale: isEnterprise ? "de-DE" : "en-US",
      reducedMotion: "reduce",
    });
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    let auth = "fixture";
    if (isEnterprise) {
      const app = await isolatedFixture();
      t.after(() => app.close());
      await app.start();
      assert.equal((await app.call("/api/development", "not-authorized")).status, 401);
      const employee = await app.create("Test employee");
      assert.equal((await app.call("/api/development", employee.data.token)).status, 403);
      assert.deepEqual((await app.call("/api/development")).data, { enabled: false, jobs: [] });
      assert.equal((await app.call("/api/development", app.owner, {})).status, 503);
      auth = app.owner;
      await page.route("**/*", (r) =>
        r
          .request()
          .url()
          .startsWith(app.base + "/")
          ? r.continue()
          : r.abort(),
      );
      await page.goto(app.base);
      await page.locator("#key").fill(auth);
      await page.locator("#signin").click();
      await page.locator("#developmentNav").click();
      await page.locator(".dv-intro").waitFor();
      await snapshot(page, "enterprise-off");
    } else await mockPersonal(page);

    let revoked = false;
    await page.route("**/api/development**", async (route) => {
      if (revoked) return route.fulfill({ status: 403, json: { error: "denied" } });
      const req = route.request();
      assert.ok(req.headers().authorization === "Bearer " + auth);
      const path = new URL(req.url()).pathname.slice("/api/development".length);
      const reply = await api.handle("owner", req.method(), path, req.postData());
      await route.fulfill({ status: reply.status, json: reply.body });
    });
    if (isEnterprise) await page.locator(".dv-bar button").last().click();
    else await page.goto("http://127.0.0.1/development");

    const root = page.locator(".lab-view");
    await root.locator("textarea").fill("Design a coffee shop with a cart");
    await root.locator("input").first().fill("Morning blend");
    await root.locator("details summary").first().click();
    await root.locator("details input").first().fill("Add coffee");
    await root.locator("details input").last().fill("1 bag in cart");
    await root.locator("details summary").first().click();
    if (isEnterprise) await root.locator("input[type=checkbox]").check();
    await snapshot(page, edition + "-brief");
    if (snapshots) {
      await root.locator("button[type=submit]").evaluate((el) => el.scrollIntoView({ block: "center" }));
      await snapshot(page, edition + "-start");
    }
    await root.locator("button[type=submit]").click();
    await root.locator(".dv-card .dv-button").waitFor();
    await worker.wake();
    assert.deepEqual(calls, ["first", "overflow", "removed"]);
    await root.locator(".dv-bar button").last().click();
    await root.locator(".dv-success").waitFor();
    await root.locator(".dv-phone").evaluate((el) => el.decode());
    assert.equal(await page.evaluate(() => window.injected), undefined);
    assert.equal(await root.locator("script").count(), 0);
    await snapshot(page, edition + "-mobile");
    assert.equal(await root.locator(".dv-checks span").count(), isEnterprise ? 5 : 4);
    const before = await root.locator(".dv-phone").getAttribute("src");
    await root.locator(".dv-visual > .dv-link").click();
    await root.locator(".dv-phone").evaluate((el) => el.decode());
    assert.notEqual(await root.locator(".dv-phone").getAttribute("src"), before);
    if (snapshots) {
      await root.locator(".dv-visual").evaluate((el) => el.scrollIntoView({ block: "center" }));
      await snapshot(page, edition + "-interaction");
      await root.locator(".dv-side > .dv-primary").evaluate((el) => el.scrollIntoView({ block: "center" }));
      await snapshot(page, edition + "-decision");
    }
    await page.setViewportSize({ width: 1440, height: 960 });
    await root.locator(".dv-tabs button").last().click();
    await root.locator(".dv-desktop").evaluate((el) => el.decode());
    await snapshot(page, edition + "-desktop");
    await root.locator(".dv-side > .dv-primary").click();
    await root.getByRole("button", { name: /ZIP/ }).waitFor();
    const download = page.waitForEvent("download");
    await root.getByRole("button", { name: /ZIP/ }).click();
    assert.match((await download).suggestedFilename(), /^lukas-\w+\.zip$/);
    revoked = true;
    await root.locator(".dv-bar button").last().click();
    await root.locator(".dv-alert:not(:empty)").waitFor();
    assert.equal(await root.locator("img, .dv-card, .dv-checks").count(), 0);
    assert.deepEqual(errors, []);
  });

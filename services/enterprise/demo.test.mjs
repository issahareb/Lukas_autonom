// SPDX-License-Identifier: AGPL-3.0-only
// Disposable PostgreSQL schema, local server and intercepted provider. No live model calls.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { isolatedFixture } from "./isolated-fixture.mjs";

const standard = await isolatedFixture();
const demo = await isolatedFixture();
let browser;
try {
  await standard.start();
  const employee = await standard.create("Regular");
  assert.equal(employee.status, 201);
  const account = async (app, id) =>
    (
      await app.query(
        "SELECT expires_at='infinity' AS permanent, CASE WHEN isfinite(expires_at) THEN round(extract(epoch from (expires_at-now()))/3600) END AS hours FROM enterprise_users WHERE id=$1",
        [id],
      )
    ).rows[0];
  for (const id of ["owner", employee.data.id])
    assert.equal((await account(standard, id)).permanent, true);
  assert.equal((await standard.call("/api/state")).data.demo, false);
  assert.equal(
    (await standard.call("/api/state")).data.users.find(
      (u) => u.id === employee.data.id,
    ).permanent,
    true,
  );
  const upgrade = (app, id, token = app.owner) =>
    app.call("/api/users/update", token, { id, removeExpiry: true });
  await standard.query(
    "UPDATE enterprise_users SET expires_at=now()+interval '1 day' WHERE id=$1",
    [employee.data.id],
  );
  const admin = await standard.create("Admin", { role: "admin" });
  assert.equal(
    (await upgrade(standard, employee.data.id, admin.data.token)).status,
    403,
  );
  await standard.start();
  assert.equal(Number((await account(standard, employee.data.id)).hours), 24);
  assert.equal((await upgrade(standard, employee.data.id)).status, 200);
  assert.equal((await account(standard, employee.data.id)).permanent, true);
  assert.equal((await upgrade(standard, employee.data.id)).status, 409);
  const invitation = await standard.create("Trial", { trial48h: true });
  await standard.call("/api/state", invitation.data.token);
  assert.equal((await upgrade(standard, invitation.data.id)).status, 409);
  await standard.expire(employee.data.id);
  assert.equal((await upgrade(standard, employee.data.id)).status, 409);
  await standard.start();
  assert.equal(
    (await standard.call("/api/state", employee.data.token)).status,
    401,
  );
  for (const path of ["/demo", "/demo/own", "/demo.js"]) {
    const res = await fetch(standard.base + path);
    assert.ok([401, 404].includes(res.status));
  }
  await demo.start({ demo: true });
  const person = await demo.create("Guest");
  assert.equal((await upgrade(demo, person.data.id)).status, 403);
  assert.equal((await demo.call("/api/state")).data.demo, true);
  for (const id of ["owner", person.data.id])
    assert.equal(Number((await account(demo, id)).hours), 336);
  const trial = await demo.create("First login", { trial48h: true });
  const signed = await demo.call("/api/state", trial.data.token);
  assert.equal(signed.status, 200);
  assert.equal(Number((await account(demo, trial.data.id)).hours), 48);
  assert.equal((await fetch(demo.base + "/api/state")).status, 401);
  for (const path of ["/demo", "/demo/own"]) {
    const res = await fetch(demo.base + path);
    const csp = res.headers.get("content-security-policy");
    assert.equal(res.status, 200);
    assert.match(
      csp,
      path === "/demo"
        ? /connect-src 'none'/
        : /connect-src https:\/\/api.x.ai https:\/\/api.openai.com;/,
    );
    assert.match(csp, /frame-ancestors 'none'/);
    assert.equal(res.headers.get("cache-control"), "no-store");
  }

  browser = await chromium.launch({
    executablePath: process.env.BROWSER_EXECUTABLE_PATH || undefined,
  });
  for (const [lang, width] of [
    ["de", 390],
    ["en", 1440],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height: 844 },
      locale: lang,
    });
    page.setDefaultTimeout(7500);
    const text = (en, de) => (lang === "de" ? de : en);
    const errors = [],
      external = [],
      writes = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin === demo.base) {
        if (req.method() !== "GET" || url.pathname.startsWith("/api/"))
          writes.push(url.pathname);
        return route.continue();
      }
      external.push(req);
      return route.fulfill({
        json: {
          choices: [{ message: { content: JSON.stringify(["A", "B", "C"]) } }],
        },
      });
    });
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    const tab = (id) => page.locator('[data-tab="' + id + '"]').click();
    const fits = async () =>
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
    const capture = async (id) => {
      if (process.env.DEMO_SHOTS)
        await page.screenshot({
          path: process.env.DEMO_SHOTS + "/" + id + "-" + width + ".png",
          fullPage: true,
        });
    };
    await page.goto(demo.base);
    await page.locator("#demoChoices").waitFor();
    await fits();
    await capture("entry");
    await page.locator('a[href="/demo"]').click();
    await page.locator("#compose").waitFor();
    await fits();
    await capture("sample");
    await page.locator("#compose button").first().click();
    await click(text("Run", "Starten"));
    await page
      .getByText(/10[.,]620/)
      .first()
      .waitFor();
    await click(
      text(
        "Submit last reply for approval",
        "Letzte Antwort zur Freigabe vorlegen",
      ),
    );
    await click(text("Approve locally", "Lokal freigeben"));
    await page
      .getByText(text("Download draft", "Entwurf herunterladen"))
      .waitFor();
    await fits();
    await tab("team");
    await page.getByText("Mira Hahn").waitFor();
    await tab("agents");
    await page.locator("article input[type=text]").fill("Test");
    await click(text("Create group", "Gruppe anlegen"));
    await page.getByRole("heading", { name: "Test", exact: true }).waitFor();
    assert.equal(external.length, 0);
    await tab("knowledge");
    await page.locator("article input[type=text]").fill("Private addition");
    await page.locator("textarea").fill("Visitor content");
    await click(text("Add to knowledge", "Ins Wissen übernehmen"));
    const pending = page.waitForEvent("download");
    await click(text("Download company data", "Firmendaten herunterladen"));
    const pack = await pending;
    assert.equal(pack.suggestedFilename(), "Nordlicht-Studio.md");
    const file = await readFile(await pack.path(), "utf8");
    assert.match(file, /Mira Hahn/);
    assert.match(file, /Hotel Fjord/);
    assert.equal(file.match(/^## /gm).length, 5);
    assert.doesNotMatch(file, /Private addition|Visitor content/);
    await page.goto(demo.base + "/demo/own?lang=" + lang);
    await page.locator("input[type=file]").setInputFiles({
      name: pack.suggestedFilename(),
      mimeType: "text/markdown",
      buffer: Buffer.from(file),
    });
    await page.waitForFunction(() =>
      document.querySelector("textarea").value.includes("Hotel Fjord"),
    );
    await click(text("Add to knowledge", "Ins Wissen übernehmen"));
    await page.getByText("Nordlicht-Studio.md").waitFor();
    await page.reload();
    await page.locator("textarea").waitFor();
    await fits();
    await capture("own");
    assert.ok(!(await page.locator("body").innerText()).includes("Nordlicht"));
    await page.locator("article input[type=text]").nth(1).fill("Note");
    await page
      .locator("textarea")
      .fill("Project Juniper <script>alert(1)</script> 42");
    await click(text("Add to knowledge", "Ins Wissen übernehmen"));
    await tab("chat");
    await page.locator("textarea").fill("Juniper");
    await click(text("Run", "Starten"));
    await page
      .getByText(/Project Juniper/)
      .first()
      .waitFor();
    await tab("model");
    await page.locator("article input[type=text]").fill("fixture-model");
    await page.locator("input[type=password]").fill("test-key");
    await click(text("Use in this tab", "In diesem Tab verwenden"));
    await tab("chat");
    await page.locator("textarea").fill("Juniper");
    await click(text("Review request", "Anfrage prüfen"));
    await click(text("Cancel", "Abbrechen"));
    assert.equal(external.length, 0);
    await click(text("Review request", "Anfrage prüfen"));
    await click(text("Send once", "Einmal senden"));
    await page
      .locator(".message strong")
      .filter({ hasText: "fixture-model" })
      .first()
      .waitFor();
    assert.equal(external.length, 1);
    assert.equal(external[0].url(), "https://api.x.ai/v1/chat/completions");
    assert.match(external[0].postData(), /Project Juniper/);
    assert.doesNotMatch(external[0].postData(), /test-key|Hotel Fjord/);
    assert.equal(external[0].headers().authorization, "Bearer test-key");
    assert.equal(
      await page.evaluate(() =>
        JSON.stringify([localStorage, sessionStorage]).includes("test-key"),
      ),
      false,
    );
    await page.reload();
    await tab("model");
    await page.locator("input[type=password]").waitFor();
    assert.equal(await page.locator("input[type=password]").inputValue(), "");
    await tab("knowledge");
    assert.equal(await page.getByText(/Project Juniper/).count(), 0);
    assert.deepEqual(writes, []);
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log(
    "PASS account lifetimes, disabled demos, private session, offline group chat, draft approvals, explicit provider consent and reset, mobile and desktop.",
  );
} finally {
  await browser?.close();
  await demo.close();
  await standard.close();
}

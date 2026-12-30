// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// The script on connected websites, in a real browser with intercepted example hosts.
// Every batch has to pass the server's own schema. No real website is contacted.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

const root = fileURLToPath(new URL("..", import.meta.url));
const source = readFileSync(join(root, "public/lukas-visits.js"), "utf8");
const shop = "https://shop.example.test", api = "https://lukas.example.test", key = "K".repeat(24);
let browser, dir, websiteBatch;
before(async () => {
  dir = mkdtempSync(join(root, ".visits-browser-"));
  await build({ entryPoints: [join(root, "src/lib/website-event-schema.ts")], outfile: join(dir, "schema.mjs"), bundle: true, format: "esm", platform: "node", packages: "external", logLevel: "silent" });
  ({ websiteBatch } = await import(pathToFileURL(join(dir, "schema.mjs")).href));
  browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE_PATH || undefined });
});
after(async () => { await browser?.close(); rmSync(dir, { recursive: true, force: true }); });

const html = (lang, data) => `<!doctype html><html lang="${lang}"><meta charset="utf-8"><title>Shop</title><body style="margin:0">
  <section id="hero" style="height:900px"><a id="buy" href="https://pay.example.test/kasse/a,b(1)?mail=erika@example.org#x">Kaufen</a><a href="mailto:erika@example.org">Mail</a>
    <form id="contact" onsubmit="event.preventDefault()"><input name="email" value=""><button>Senden</button></form></section>
  <section id="angebot" style="height:1400px"><button data-track-ignore>Nicht zählen</button><a href="#" data-lukas-visits>Auswahl ändern</a></section>
  <script src="${api}/lukas-visits.js" data-site="${key}" ${data}></script></body></html>`;

async function visit(t, { lang = "de", data = "", privacy = false, status = 202, robot = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors = [], batches = [], unexpected = [];
  page.on("pageerror", e => errors.push(e.message));
  t.after(async () => { await context.close(); assert.deepEqual(errors, []); assert.deepEqual(unexpected, []); });
  await page.addInitScript(([privacy, robot]) => {
    Object.defineProperty(navigator, "webdriver", { get: () => robot });
    if (privacy) Object.defineProperty(navigator, "globalPrivacyControl", { get: () => true });
  }, [privacy, robot]);
  await context.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin === shop) return route.fulfill({ contentType: "text/html", body: html(lang, data) });
    if (url.href === api + "/lukas-visits.js") return route.fulfill({ contentType: "text/javascript", body: source });
    if (url.href === api + "/api/public/website-events") {
      const headers = await request.allHeaders();
      assert.equal(request.method(), "POST", "text/plain needs no permission request");
      assert.equal(headers.origin, shop);
      assert.equal(headers["content-type"], "text/plain");
      const { key: sent, ...body } = JSON.parse(request.postData());
      assert.equal(sent, key);
      const parsed = websiteBatch.safeParse({ ...body, site: "shop.example.test" });
      assert(parsed.success, JSON.stringify(parsed.error?.issues));
      batches.push(body);
      return route.fulfill({ status, headers: { "access-control-allow-origin": "*" }, body: "{}", contentType: "application/json" });
    }
    unexpected.push(url.href);
    await route.abort();
  });
  await page.goto(shop + "/angebote/bäder.html?name=Erika");
  const events = () => batches.flatMap(b => b.events.map(e => ({ ...e, path: b.path, session: b.session })));
  const until = async (name, n = 1) => {
    for (let i = 0; i < 100; i++) { if (events().filter(e => e.event === name).length >= n) return events().filter(e => e.event === name); await page.waitForTimeout(50); }
    assert.fail(name + " did not arrive: " + events().map(e => e.event));
  };
  const stored = () => page.evaluate(() => [localStorage.getItem("lukas-visits"), sessionStorage.getItem("lukas-visit") !== null]);
  return { page, batches, events, until, stored };
}

test("nothing is counted or stored before the answer, and no is as easy as yes", async t => {
  const { page, batches, stored } = await visit(t);
  const ask = page.getByRole("region", { name: "Besuche zählen" });
  await ask.waitFor();
  await page.waitForTimeout(300);
  assert.deepEqual([batches.length, await stored()], [0, [null, false]]);
  const [no, yes] = await Promise.all(["Ablehnen", "Erlauben"].map(name => ask.getByRole("button", { name }).evaluate(el => {
    const { width, height } = el.getBoundingClientRect(), { backgroundColor, color, fontWeight } = getComputedStyle(el);
    return [Math.round(width), height, backgroundColor, color, fontWeight].join();
  })));
  assert.equal(no, yes);
  await ask.getByRole("button", { name: "Ablehnen" }).click();
  await page.mouse.wheel(0, 500);
  await page.reload();
  await page.waitForTimeout(400);
  assert.deepEqual([batches.length, await ask.count(), await stored()], [0, 0, ["no", false]]);
});

test("after a yes: pages, clicks, scrolling and forms arrive without private contents", async t => {
  const { page, events, until, batches } = await visit(t);
  await page.getByRole("button", { name: "Erlauben" }).click();
  const [view] = await until("page_view");
  assert.equal(view.path, "/angebote/baeder-html");
  assert.deepEqual([view.data.device, view.data.referrer], ["mobile", ""]);
  await page.evaluate(() => document.addEventListener("click", e => { if (e.target.closest("a[href]")) e.preventDefault(); }));
  await page.locator("#buy").click();
  await page.getByText("Mail", { exact: true }).click();
  const clicks = await until("click", 2);
  assert.deepEqual(clicks.map(c => [c.data.section, c.data.target, c.data.destination]),
    [["hero", "buy", "https://pay.example.test/kasse/a-b-1-"], ["hero", clicks[1].data.target, "mailto:"]]);
  await page.locator("input").fill("erika@example.org");
  await page.getByRole("button", { name: "Senden" }).click();
  await until("form_attempt");
  await page.evaluate(() => window.lukasVisits.formResult(document.querySelector("form"), true));
  const [sent] = await until("form_success");
  assert.equal(sent.data.target, "contact");
  await page.mouse.wheel(0, 900);
  await until("scroll_stop");
  await page.getByRole("button", { name: "Nicht zählen" }).click();
  await page.evaluate(() => history.pushState({}, "", "/kontakt"));
  const views = await until("page_view", 2);
  assert.deepEqual([views[1].path, views[1].session], ["/kontakt", view.session]);
  await until("page_exit");
  assert.equal(events().filter(e => e.event === "click" && e.data.section === "angebot").length, 0);
  assert(!/erika|Erika|name=|mail=/.test(JSON.stringify(batches)), "nothing typed and no query string");
});

test("a changed mind stops everything and takes the visit number away", async t => {
  const { page, batches, until, stored } = await visit(t);
  await page.getByRole("button", { name: "Erlauben" }).click();
  await until("page_view");
  assert.deepEqual(await stored(), ["yes", true]);
  await page.getByText("Auswahl ändern").click();
  await page.getByRole("button", { name: "Ablehnen" }).click();
  await page.waitForTimeout(200);
  const before = batches.length;
  await page.locator("input").fill("x");
  await page.mouse.wheel(0, 400);
  await page.waitForTimeout(1300);
  assert.deepEqual([batches.length, await stored()], [before, ["no", false]]);
});

test("a website with its own consent banner decides itself", async t => {
  const { page, batches, until } = await visit(t, { data: 'data-consent="own"' });
  await page.waitForTimeout(300);
  assert.deepEqual([batches.length, await page.getByRole("region").count()], [0, 0]);
  await page.evaluate(() => window.lukasVisits.start());
  await until("page_view");
});

test("privacy signals and automated browsers are never counted or asked", async t => {
  for (const options of [{ privacy: true }, { robot: true }]) {
    const { page, batches, stored } = await visit(t, options);
    await page.evaluate(() => window.lukasVisits.start());
    await page.waitForTimeout(300);
    assert.deepEqual([batches.length, await page.getByRole("region").count(), await stored()], [0, 0, [null, false]]);
  }
});

test("a removed website stops sending, and an English page asks in English", async t => {
  const { page, batches } = await visit(t, { status: 403, lang: "en" });
  await page.getByRole("region", { name: "Count visits" }).getByRole("button", { name: "Allow" }).click();
  await page.waitForTimeout(300);
  await page.locator("input").fill("x");
  await page.locator("#contact button").click();
  await page.waitForTimeout(300);
  assert.equal(batches.length, 1);
});

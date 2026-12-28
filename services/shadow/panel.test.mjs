// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// UI contract tests use only synthetic responses. They do not operate Windows.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import test from "node:test";

const html = await readFile(new URL("index.html", import.meta.url), "utf8");
test("Local PC panel", { timeout: 90000 }, async (t) => {
  const browser = await chromium.launch({
    executablePath: process.env.BROWSER_EXECUTABLE_PATH || undefined,
  });
  t.after(() => browser.close());
  for (const width of [320, 390, 1366])
    await t.test("width " + width, async () => {
      const page = await browser.newPage({ viewport: { width, height: 800 } });
      const calls = [],
        errors = [],
        base = "http://127.0.0.1:7777/";
      page.on("pageerror", (err) => errors.push(err.message));
      await page.route("**/*", (route) => {
        const req = route.request();
        if (req.url() !== base) {
          errors.push(req.url());
          return route.abort();
        }
        if (req.method() === "GET")
          return route.fulfill({ contentType: "text/html", body: html });
        if (req.headers()["x-session"] !== "test-local") {
          errors.push("Invalid session");
          return route.abort();
        }
        const v = req.postDataJSON();
        calls.push(v);
        if (v.cmd) return route.fulfill({ body: "OK" });
        return route.fulfill({
          json: {
            Message: v.op,
            Items:
              v.op === "list" ? [{ Name: "Test.txt", Folder: false }] : null,
            Windows:
              v.op === "windows"
                ? [{ ID: "first", Title: "Editor <tag>" }]
                : null,
          },
        });
      });
      await page.goto(base + "#test-local");
      await page.waitForSelector("#items option", { state: "attached" });
      assert.equal(page.url(), base);
      await page.getByRole("button", { name: "Rechner", exact: true }).click();
      await page.click("#refresh");
      await page.waitForSelector("#windows option[value=first]", {
        state: "attached",
      });
      await page.selectOption("#windows", "first");
      await page.click("[data-op=maximize]");
      await page.fill("#name", "Beispiel.txt");
      await page.fill("#text", "Lokaler Test");
      await page.click("#create");
      await page.waitForFunction(
        () => document.querySelector("#state").textContent === "create",
      );
      await page.click("#end");
      await page.waitForFunction(() => document.querySelector("#end").disabled);
      assert.ok(calls.some((v) => v.op === "launch" && v.name === "calc"));
      assert.ok(calls.some((v) => v.op === "maximize" && v.window === "first"));
      assert.ok(
        calls.some((v) => v.op === "create" && v.text === "Lokaler Test"),
      );
      assert.equal(await page.locator("tag").count(), 0);
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      assert.deepEqual(errors, []);
      await page.close();
    });
});

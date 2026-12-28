// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { once } from "node:events";
import { chromium } from "playwright";

test("local approval walkthrough", { timeout: 120000 }, async (t) => {
  const child = spawn(
    process.execPath,
    ["--import", "tsx", fileURLToPath(new URL("server.mjs", import.meta.url))],
    {
      stdio: ["ignore", "pipe", "inherit"],
      env: {
        ...process.env,
        DATABASE_URL: "postgresql://unused.invalid/disallowed",
      },
    },
  );
  const exited = once(child, "exit");
  t.after(async () => {
    child.kill();
    await exited;
  });
  const lines = createInterface({ input: child.stdout });
  const base = await Promise.race([
    new Promise((resolve) =>
      lines.on("line", (line) => {
        if (line.startsWith("Demo: ")) resolve(line.slice(6));
      }),
    ),
    exited.then(() => {
      throw Error("Server failed to start");
    }),
  ]);
  assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
  const post = (action, version, origin = base) =>
    fetch(base + "/step", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ action, version }),
    });
  const view = async () => (await post("view")).json();
  await t.test(
    "no off-origin mutation, no arbitrary tool API, no approval before a request",
    async () => {
      const first = await view();
      assert.equal(first.orders, 0);
      assert.equal(
        (await post("prepare", first.revision, "https://other.invalid")).status,
        403,
      );
      assert.equal(
        (await fetch(base + "/lukas/approvals/1/allow", { method: "POST" }))
          .status,
        404,
      );
      assert.equal((await post("allow", first.revision)).status, 409);
      assert.equal((await view()).phase, "ready");
      assert.equal(
        (await post("browser_do", (await view()).revision)).status,
        409,
      );
    },
  );
  const browser = await chromium.launch({
    executablePath: process.env.BROWSER_EXECUTABLE_PATH || undefined,
  });
  t.after(() => browser.close());
  for (const [width, height, locale] of [
    [1360, 765, "en-US"],
    [390, 844, "de-DE"],
  ]) {
    await t.test(
      locale + " real browser handover, rejection and separate source check",
      async () => {
        const page = await browser.newPage({
          viewport: { width, height },
          locale,
        });
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        page.on("request", (r) => {
          if (!r.url().startsWith(base + "/") && !r.url().startsWith("data:"))
            errors.push(r.url());
        });
        await page.goto(base);
        await page.waitForSelector("body[aria-busy=false]");
        assert.equal(
          await page.locator("html").getAttribute("lang"),
          locale.slice(0, 2),
        );
        async function click(action) {
          await page
            .locator(
              action.startsWith("#") ? action : "[data-action=" + action + "]",
            )
            .click();
          await page.waitForSelector("body[aria-busy=false]");
          assert.equal(await page.locator("#error").textContent(), "");
          assert.ok(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          );
        }
        await click("prepare");
        const pending = await view();
        assert.equal(pending.approval.tier, "R3");
        assert.equal(pending.approval.status, "pending");
        assert.equal(pending.orders, 0);
        assert.equal(await page.locator("#details").isVisible(), false);
        await click("take");
        assert.ok((await view()).held);
        await click("#details");
        assert.ok((await view()).details);
        await click("deny");
        const denied = await view();
        assert.equal(denied.approval.status, "denied");
        assert.equal(denied.held, false);
        assert.equal(denied.orders, 0);
        assert.deepEqual(denied.ledger, []);
        assert.equal((await post("allow", pending.revision)).status, 409);
        await click("email");
        await click("source");
        const { source, orders } = await view();
        assert.equal(orders, 0);
        assert.deepEqual(source.callbacks, ["R2", "R2"]);
        assert.equal(source.credentialBlocked, true);
        assert.equal(source.actions, 0);
        assert.equal(source.clean, "R1");
        assert.equal(source.tier, "R2");
        assert.equal(source.status, "pending");
        assert.match(source.scope, /^chat:\d+$/);
        await click("#reset");
        assert.equal((await view()).source, undefined);
        assert.deepEqual(errors, []);
        await page.close();
      },
    );
  }
  await t.test(
    "one grant under duplicate submission, including replay after reset",
    async () => {
      await post("prepare", (await view()).revision);
      const held = await (await post("take", (await view()).revision)).json();
      const results = await Promise.all([
        post("allow", held.revision),
        post("allow", held.revision),
      ]);
      assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
      const sent = await view();
      assert.equal(sent.phase, "sent");
      assert.equal(sent.approval.status, "used");
      assert.equal(sent.orders, 1);
      assert.deepEqual(sent.ledger, [{ status: "erfolgreich" }]);
      assert.equal((await post("allow", sent.revision)).status, 409);
      assert.equal((await view()).orders, 1);
      await post("reset", (await view()).revision);
      assert.equal((await post("allow", held.revision)).status, 409);
      assert.equal((await view()).orders, 0);
    },
  );
  await t.test(
    "loopback request budget also protects static assets",
    async () => {
      let code;
      for (let i = 0; i < 121; i++) {
        const response = await fetch(base + "/style.css", { method: "HEAD" });
        code = response.status;
        if (code === 429) break;
        assert.equal(code, 200);
      }
      assert.equal(code, 429);
    },
  );
});

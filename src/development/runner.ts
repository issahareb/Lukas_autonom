// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import { RECORDS } from "./backend.js";
import { parseStrictJson } from "../agent/strict-json.js";
import {
  assertLab,
  digest,
  exact,
  sources,
  VIEWS,
  type CheckFailure,
  type Interaction,
  type Project,
  type Storage,
  type Verdict,
} from "./project.js";

// The build context contains only these two operator-controlled files. No generated
// data or provider credentials go into Docker build layers, arguments or commands.
export const DOCKERFILE = `FROM node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070
WORKDIR /runner
RUN apt-get update && apt-get install -y --no-install-recommends chromium fonts-liberation ca-certificates && rm -rf /var/lib/apt/lists/*
RUN node -e "require('fs').writeFileSync('package-lock.json',JSON.stringify({lockfileVersion:3,packages:{'':{dependencies:{'playwright-core':'1.63.0'}},'node_modules/playwright-core':{version:'1.63.0',resolved:'https://registry.npmjs.org/playwright-core/-/playwright-core-1.63.0.tgz',integrity:'sha512-rYCsBF/M5HjUch52bbtVONEFjv6Xu8sm8h72dNlR5bzIE1fvC/bxgspzkjSfU+MweEMmPM8KJebG6nnyxo5mCg=='}}}));require('fs').writeFileSync('package.json',JSON.stringify({dependencies:{'playwright-core':'1.63.0'}}))" && npm ci --ignore-scripts --no-audit --no-fund
COPY --chown=node:node --chmod=0444 check.cjs /runner/check.cjs
USER node
ENTRYPOINT ["node","/runner/check.cjs"]
`;

// This program runs only in the disposable guest. Playwright owns the assertions
// and the output pipe. Browser code cannot return its own test verdict.
export const RUNNER = String.raw`"use strict";
${RECORDS}
const { chromium } = require("playwright-core");
const { createHash } = require("node:crypto");
const raw = require("node:fs").readFileSync(0, "utf8");
const { files, views, steps, check, interaction, storage } = JSON.parse(raw);
const input = createHash("sha256").update(raw).digest("hex");
const finish = (result) => process.stdout.write(JSON.stringify({ input, ...result }));
const types = { "index.html": "text/html", "style.css": "text/css", "app.js": "text/javascript" };
const last = steps[steps.length - 1];

async function run() {
  const browser = await chromium.launch({
    executablePath: "/usr/bin/chromium",
    args: ["--disable-background-networking", "--disable-sync", "--no-first-run"],
  });
  let reason;
  const screenshots = [];
  function fail(code) {
    reason ||= code;
    throw Error();
  }
  async function visit(viewport, records) {
    const origin = records?.url || "https://preview.invalid/";
    const ctx = await browser.newContext({
      viewport,
      offline: !records,
      serviceWorkers: "block",
      reducedMotion: "reduce",
      acceptDownloads: false,
    });
    await ctx.route("**/*", async (route) => {
      const req = route.request(),
        url = req.url();
      const file = url === origin ? "index.html" : url.slice(origin.length);
      const asset = req.method() === "GET" && Object.hasOwn(types, file);
      const local = records && (/^api\/records(?:\/[1-9]\d{0,8})?$/.test(file) || file === "favicon.ico");
      if (!url.startsWith(origin) || (!asset && !local)) {
        reason = "external-access";
        return route.abort();
      }
      if (records) return route.continue();
      await route.fulfill({ contentType: types[file] + "; charset=utf-8", body: files[file] });
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(2500);
    page.on("pageerror", () => {
      reason ||= "page-error";
    });
    page.on("console", (msg) => {
      if (msg.type() === "error")
        reason ||= /content security policy/i.test(msg.text()) ? "external-access" : "page-error";
    });
    page.on("websocket", () => {
      reason = "external-access";
    });
    page.on("popup", (popup) => {
      reason = "external-access";
      void popup.close().catch(() => {});
    });
    page.on("download", () => {
      reason = "external-access";
    });
    page.on("dialog", (dialog) => {
      reason ||= "interaction";
      void dialog.dismiss().catch(() => {});
    });
    const layout = async () => {
      if (page.url() !== origin) fail("external-access");
      if (!(await page.locator("body").isVisible()) || !(await page.locator("body").innerText()).trim())
        fail("empty-page");
      if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2)) fail("overflow");
      if (reason) throw Error();
    };
    await page.goto(origin, { waitUntil: "load", timeout: 6000 });
    await layout();
    return { ctx, page, layout };
  }
  async function expect(page, step) {
    const el = page.locator("#" + step.id);
    await el.waitFor({ state: "visible" });
    await page.waitForFunction(
      ({ id, value }) => document.getElementById(id)?.innerText.includes(value),
      step,
    );
    if (!(await el.innerText()).includes(step.value)) throw Error();
  }
  async function exercise(viewport, index, human, records) {
    const { ctx, page, layout } = await visit(viewport, records);
    if (check) {
      try {
        await page
          .getByText(check, { exact: false })
          .filter({ visible: true })
          .first()
          .waitFor({ state: "visible" });
      } catch {
        fail("missing-text");
      }
    }
    const capture = async (slot) => {
      if (interaction && !human) return;
      const jpg = await page.screenshot({ type: "jpeg", quality: 74, animations: "disabled", timeout: 4500 });
      screenshots[slot] = jpg.toString("base64");
    };
    await capture(index);
    const before = records?.counters();
    if (human) {
      try {
        const outcome = page.getByText(interaction.outcome, { exact: false }).filter({ visible: true });
        if (await outcome.count()) throw Error();
        await page.getByRole("button", { name: interaction.button, exact: true }).click();
        await outcome.first().waitFor({ state: "visible" });
      } catch {
        fail("human-check");
      }
    } else {
      const result = page.locator("#" + last.id);
      if ((await result.isVisible()) && (await result.innerText()).includes(last.value)) fail("interaction");
      for (const step of steps) {
        const el = page.locator("#" + step.id);
        if (step.action === "click") await el.click();
        else if (step.action === "fill") await el.fill(step.value);
        else await expect(page, step);
      }
    }
    await layout();
    await capture(index + views.length);
    await ctx.close();
    if (reason) throw Error();
    if (records && !human) {
      // A fresh browser with no prior local storage must recover the saved result.
      const saved = records.counters();
      if (saved.writes <= before.writes || !saved.rows) fail("persistence");
      try {
        const next = await visit(viewport, records);
        await expect(next.page, last);
        await next.layout();
        await next.ctx.close();
      } catch {
        fail("persistence");
      }
      const again = records.counters();
      if (again.reads <= saved.reads || again.writes !== saved.writes) fail("persistence");
    }
  }
  try {
    for (const human of interaction ? [false, true] : [false]) {
      for (const [index, viewport] of views.entries()) {
        const records = storage === "sqlite" ? await startRecords(files, ":memory:") : undefined;
        try {
          await exercise(viewport, index, human, records);
        } finally {
          records?.close();
        }
      }
    }
    if (reason) throw Error();
    finish({ passed: true, screenshots });
  } catch {
    finish({ passed: false, reason: reason || "interaction" });
  } finally {
    await browser.close();
  }
}
run().catch(() => {
  process.exitCode = 1;
});
`;

export const BUILD =
  "set -eu; cd /tmp/lukas-runner; docker build --quiet -t lukas-review:fixed . >/dev/null; docker image inspect --format='{{.Id}}' lukas-review:fixed";
export const CHECK =
  "docker run --name lukas-private-check --rm --pull=never --network=none --read-only --cap-drop=ALL --security-opt=no-new-privileges --pids-limit=192 --memory=1400m --memory-swap=1400m --cpus=1 --tmpfs /tmp:rw,noexec,nosuid,nodev,size=192m --shm-size=256m --user=1000:1000 --env HOME=/tmp -i lukas-review:fixed < /tmp/lukas-input.json";

export function payload(
  project: Project,
  check: string,
  nonce: string,
  interaction?: Interaction,
  storage?: Storage,
) {
  // The trusted backend is already installed in the runner, never take it from input.
  const { "server.cjs": _backend, ...files } = sources(project, storage);
  return JSON.stringify({ files, views: VIEWS, steps: project.steps, check, nonce, interaction, storage });
}

export function parseVerdict(raw: string, input: string): Verdict {
  assertLab(raw.length <= 2_000_000, "invalid-evidence");
  const report = parseStrictJson(raw);
  exact(report, ["input", "passed", (report as any)?.passed === true ? "screenshots" : "reason"]);
  assertLab(report.input === digest(input), "invalid-evidence");
  if (report.passed === false) {
    const allowed = [
      "page-error",
      "external-access",
      "overflow",
      "missing-text",
      "interaction",
      "human-check",
      "persistence",
      "empty-page",
    ];
    assertLab(typeof report.reason === "string" && allowed.includes(report.reason), "invalid-evidence");
    return { passed: false, reason: report.reason as CheckFailure };
  }
  const shots = report.screenshots;
  assertLab(
    report.passed === true && Array.isArray(shots) && shots.length === VIEWS.length * 2,
    "invalid-evidence",
  );
  for (const jpg of shots) {
    assertLab(
      typeof jpg === "string" &&
        jpg.length >= 500 &&
        jpg.length <= 480_000 &&
        /^\/9j\/[a-zA-Z0-9+/]+={0,2}$/.test(jpg) &&
        Buffer.from(jpg, "base64").subarray(-2).toString("hex") === "ffd9",
      "invalid-evidence",
    );
  }
  return { passed: true, screenshots: shots };
}

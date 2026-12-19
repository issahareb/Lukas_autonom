// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { sample } from "./fixture.mjs";
import { readProject } from "../../lib/lukas-core/src/development/project.ts";
import { RUNNER, payload, parseVerdict } from "../../lib/lukas-core/src/development/runner.ts";

function check(overrides = {}, phrase = "Morning blend", interaction, storage) {
  const input = payload(
    readProject(JSON.stringify({ ...sample, ...overrides })),
    phrase,
    "fixture",
    interaction,
    storage,
  );
  const child = spawnSync(process.execPath, ["-e", RUNNER], {
    input,
    encoding: "utf8",
    timeout: 45_000,
    maxBuffer: 2_000_000,
    env: { PATH: process.env.PATH, HOME: process.env.TMPDIR || "/tmp", TMPDIR: process.env.TMPDIR || "/tmp" },
  });
  assert.equal(child.status, 0, String(child.error ?? child.stderr));
  return parseVerdict(child.stdout, input);
}

test("actual Chromium renders, interacts and captures both widths with networking disabled", () => {
  const report = check();
  assert.equal(report.passed, true, report.reason);
  assert.equal(report.screenshots.length, 4);
  assert.notEqual(report.screenshots[0], report.screenshots[2]);
  assert.notEqual(report.screenshots[1], report.screenshots[3]);
  assert.notEqual(report.screenshots[0], report.screenshots[1]);
});
test("reject a mobile overflow, inaccessible workflow, missing phrase, script errors and network requests", () => {
  assert.equal(check({ css: sample.css + "main{min-width:800px}" }).reason, "overflow");
  assert.equal(check({ js: "void 0" }).reason, "interaction");
  assert.equal(check({}, "Missing guarantee").reason, "missing-text");
  assert.equal(check({ js: "throw Error('fixture')" }).reason, "page-error");
  assert.equal(
    check({ js: "fetch('https://blocked.invalid/').catch(()=>{});" + sample.js }).reason,
    "external-access",
  );
});

test("customer criteria run in a fresh context and cannot be replaced with easier model-generated steps", () => {
  const interaction = { button: "Add coffee", outcome: "1 bag in cart" };
  assert.equal(check({}, "", interaction).passed, true);
  assert.equal(check({}, "", { ...interaction, outcome: "Morning blend" }).reason, "human-check");
  assert.equal(check({}, "", { ...interaction, button: "Buy everything" }).reason, "human-check");
});

test("SQLite mode requires an actual write and a second browser session that recovers the result from the isolated API", async () => {
  const { cartWithRecords } = await import("./fixture.mjs");
  const interaction = { button: "Add coffee", outcome: "1 bag in cart" };
  const report = check(cartWithRecords, "Morning blend", interaction, "sqlite");
  assert.equal(report.passed, true, report.reason);
  assert.equal(check(sample, "", undefined, "sqlite").reason, "persistence");
  const writeOnly = { js: cartWithRecords.js.replace("const ready = render()", "const ready = Promise.resolve()") };
  assert.equal(check(writeOnly, "", undefined, "sqlite").reason, "persistence");
  const external = { js: "fetch('https://outside.invalid/').catch(()=>{});" + cartWithRecords.js };
  assert.equal(check(external, "", undefined, "sqlite").reason, "external-access");
});

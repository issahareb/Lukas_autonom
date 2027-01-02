// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { test } from "node:test";
import { matters, plan, results, split, requirePasses } from "./plan-walks.mjs";

const folder = "apps/ios/LukasUITests/";
const source = (type, tests, around = "") => `final class ${type} {\n${around}${Object.entries(tests).map(([name, body]) => `    func ${name}() throws {\n        ${body}\n    }\n`).join("\n")}}\n`;
const now = {
  [`${folder}DemoTests.swift`]: source("DemoTests", { testBrain: "zoom()", testVoice: "talk()" }),
  [`${folder}ServerTests.swift`]: source("ServerTests", { testConnect: "ask()" }),
  [`${folder}HostedTests.swift`]: source("HostedTests", { testGuest: "ask()" }),
  [`${folder}StoreMediaTests.swift`]: source("StoreMediaTests", { testStoreMedia: "show()" }),
};
const passed = (...names) => new Map(names.map((name) => [name, true]));
const green = () => ({
  walks: { german: passed("DemoTests/testBrain", "DemoTests/testVoice"), english: passed("DemoTests/testBrain", "DemoTests/testVoice"), server: passed("ServerTests/testConnect"), account: passed("HostedTests/testGuest"), media: passed("StoreMediaTests/testStoreMedia") },
  changed: [], tests: { ...now },
});
const none = { german: [], english: [], server: [], account: [], media: [] };
const brain = { ...none, german: ["DemoTests/testBrain"], english: ["DemoTests/testBrain"] };
const everything = { german: ["DemoTests/testBrain", "DemoTests/testVoice"], english: ["DemoTests/testBrain", "DemoTests/testVoice"], server: ["ServerTests/testConnect"], account: ["HostedTests/testGuest"], media: ["StoreMediaTests/testStoreMedia"] };

test("without an earlier run everything runs", () => assert.deepEqual(plan(now, []), everything));
test("what has passed and depends on nothing new rests", () => {
  assert.deepEqual(plan(now, [green()]), none);
  assert.deepEqual(plan(now, [{ ...green(), changed: ["apps/ios/README.md", "docs/a.md", "apps/ios/store/x.txt", "apps/ios/LukasKit/Tests/A.swift"] }]), none);
});
test("a change of the brain needs the walk through the brain", () => {
  assert.deepEqual(plan(now, [{ ...green(), changed: ["apps/ios/Lukas/Brain/BrainShaders.swift"] }]), brain);
  assert.deepEqual(plan(now, [{ ...green(), changed: ["apps/ios/LukasKit/Sources/LukasKit/BrainDrawing.swift"] }]), brain);
});
test("a file nobody has named can matter to all of them", () => {
  for (const file of ["apps/ios/Lukas/Design/Theme.swift", "apps/ios/LukasUITests/AtRest.swift", "apps/ios/Lukas.xcodeproj/project.pbxproj"])
    assert.deepEqual(plan(now, [{ ...green(), changed: [file] }]), everything, file);
});
test("the servers matter to the walks that use them", () => {
  assert.deepEqual(plan(now, [{ ...green(), changed: ["services/cloud/src/app.ts"] }]), { ...none, account: everything.account, media: everything.media });
  assert.deepEqual(plan(now, [{ ...green(), changed: ["apps/ios/LukasUITests/CloudWalk.swift"] }]), { ...none, account: everything.account, media: everything.media });
  assert.deepEqual(plan(now, [{ ...green(), changed: ["artifacts/api-server/src/app.ts"] }]), { ...none, server: everything.server });
  assert.deepEqual(plan(now, [{ ...green(), changed: ["lib/lukas-core/src/a.ts"] }]), { ...none, server: everything.server, account: everything.account, media: everything.media });
  assert.equal(matters("services/cloud/cloud.test.mjs", "HostedTests/testGuest"), false);
  assert.equal(matters(".github/workflows/ios.yml", "HostedTests/testGuest"), false);
  assert.equal(matters(".github/workflows/ios.yml", "DemoTests/testComposerRetapKeepsEditing"), true);
});
test("a test that failed last runs again, even if it passed before", () => {
  const last = green();
  last.walks.german.set("DemoTests/testBrain", false);
  assert.deepEqual(plan(now, [last, green()]), { ...none, german: ["DemoTests/testBrain"] });
});
test("a walk that did not run is looked up in an older run", () => {
  const last = { ...green(), walks: { german: passed("DemoTests/testBrain") } };
  assert.deepEqual(plan(now, [last, green()]), none);
  assert.deepEqual(plan(now, [last, { ...green(), changed: ["apps/ios/Lukas/Voice/VoicePage.swift"] }]), { ...none, german: ["DemoTests/testVoice"], english: ["DemoTests/testVoice"] });
});
test("a changed test runs, and a changed helper lets its whole file run", () => {
  const file = `${folder}DemoTests.swift`, changed = [file];
  const other = { ...green(), changed, tests: { ...now, [file]: source("DemoTests", { testBrain: "old()", testVoice: "talk()" }) } };
  assert.deepEqual(plan(now, [other]), brain);
  const helper = { ...green(), changed, tests: { ...now, [file]: source("DemoTests", { testBrain: "zoom()", testVoice: "talk()" }, "    var a = 1\n") } };
  assert.deepEqual(plan(now, [helper]), { ...none, german: everything.german, english: everything.english });
});
test("the log says how each test ended", () => {
  const log = "Test Case '-[LukasUITests.DemoTests testBrain]' started.\nTest Case '-[LukasUITests.DemoTests testBrain]' failed (9 seconds).\nTest Case '-[LukasUITests.DemoTests testVoice]' passed (2 seconds).";
  assert.deepEqual([...results(log)], [["DemoTests/testBrain", false], ["DemoTests/testVoice", true]]);
  assert.deepEqual([...split(now[`${folder}DemoTests.swift`]).keys()], ["", "testBrain", "testVoice"]);
});

test("a successful runner exit cannot hide a skipped, missing or failed test", () => {
  const name = "DemoTests/testBrain";
  const entry = "Test Case '-[LukasUITests.DemoTests testBrain]' ";
  const pass = entry + "passed (1.0 seconds).";
  requirePasses(pass, [name]);
  assert.throws(() => requirePasses(pass, []));
  assert.throws(() => requirePasses(pass, [name, "DemoTests/testVoice"]));
  for (const outcome of ["skipped", "failed"]) {
    assert.throws(() => requirePasses(pass + "\n" + entry + outcome, [name]));
    assert.equal(results(entry + outcome).get(name), false);
  }
});

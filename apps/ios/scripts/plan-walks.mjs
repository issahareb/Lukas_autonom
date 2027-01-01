#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Decides which UI tests a change needs. A Mac in CI takes about an hour for all of them, so a test runs again only
 * if it has not passed yet, failed last time, or a file it depends on has changed since it passed.
 *
 *   node apps/ios/scripts/plan-walks.mjs          reads the earlier runs from GitHub (needs GH_TOKEN and GITHUB_REPOSITORY)
 *   node apps/ios/scripts/plan-walks.mjs --all    every test
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** Every walk is one Mac with one class of tests. */
export const walks = { german: "DemoTests", english: "DemoTests", server: "ServerTests", account: "HostedTests", media: "StoreMediaTests" };
const folder = "apps/ios/LukasUITests/";
const nothing = () => false;
const only = (...names) => (test) => names.includes(test.split("/")[1]) || names.includes(test.split("/")[0]);

// The first line that fits counts. A file that fits none of them can matter to every test.
const rules = [
  [/^apps\/ios\/(README\.md$|store\/|LukasKit\/Tests\/)/, nothing],
  [/^apps\/ios\/scripts\/(store-|check-|upload\.sh|icon\.mjs|head|labels\.mjs|trace-|plan-walks)/, nothing],
  [/^apps\/ios\/Lukas\/Brain\/|^apps\/ios\/LukasKit\/Sources\/LukasKit\/(Brain\w*|DemoBrain)\.swift$/, only("testBrain")],
  [/^apps\/ios\/Lukas\/Voice\/|^apps\/ios\/LukasKit\/Sources\/LukasKit\/(DemoVoice|Voice)\.swift$/, only("testVoice")],
  [/^apps\/ios\/Lukas\/Home\/ColourPage\.swift$/, only("testColour")],
  [/^apps\/ios\/Lukas\/Chat\/GoogleSheet\.swift$|^apps\/ios\/LukasKit\/Sources\/LukasKit\/GoogleText\.swift$/, only("testAnswerWithSourcesAndTable")],
  [/^apps\/ios\/Lukas\/Goals\/|^apps\/ios\/LukasKit\/Sources\/LukasKit\/Goals\.swift$/, only("testGoalsToolsAndCommands", "HostedTests", "StoreMediaTests")],
  [/^apps\/ios\/Lukas\/Home\/(InvitesView|MemoryImportView|NewsView|PlansView)\.swift$/, only("HostedTests", "StoreMediaTests")],
  [/^apps\/ios\/Lukas\/App\/Shop\.swift$|^apps\/ios\/LukasKit\/Sources\/LukasKit\/(GoogleSignIn|LukasCloud|MemoryDraft|Meeting)\.swift$/, only("HostedTests", "StoreMediaTests")],
  [/^apps\/ios\/Lukas\/Connect\/(MeetView|SignInView)\.swift$/, only("HostedTests", "StoreMediaTests")],
  [/^apps\/ios\/Lukas\/Tools\/ServerPage\.swift$/, only("ServerTests")],
  [/^apps\/ios\/LukasUITests\/CloudWalk\.swift$/, only("HostedTests", "StoreMediaTests")],
  [/^apps\/ios\/scripts\/live-check\.mjs$/, only("ServerTests", "HostedTests", "StoreMediaTests")],
  // How a walk is started shows in any walk. The shortest one will do.
  [/^\.github\/workflows\/ios\.yml$|^apps\/ios\/scripts\/(ui-tests|build|simulator|calm)\.sh$/, only("testComposerRetapKeepsEditing")],
  [/^apps\/ios\//, () => true],
  [/^services\/cloud\/.*\.(test|check)\.\w+$|\.md$/, nothing],
  [/^services\/cloud\//, only("HostedTests", "StoreMediaTests")],
  [/^lib\/lukas-core\//, only("HostedTests", "StoreMediaTests", "ServerTests")],
  [/^(lib|artifacts\/api-server|artifacts\/lukas-ui)\//, only("ServerTests")],
  [/./, nothing],
];
export const matters = (file, test) => rules.find(([path]) => path.test(file))[1](test);

/** The tests of a file with their text, and under "" everything around them. */
export function split(source) {
  const parts = new Map([["", ""]]);
  let name = "";
  for (const line of source.split("\n")) {
    const start = /^ {4}func (test\w+)\(/.exec(line);
    if (start) name = start[1];
    parts.set(name, `${parts.get(name) ?? ""}${line}\n`);
    if (line === "    }") name = "";
  }
  return parts;
}

/** What each test did in the log of one walk. */
export function results(log) {
  const found = new Map();
  for (const [, type, name, end] of log.matchAll(/Test Case '-\[LukasUITests\.(\w+) (\w+)\]' (passed|failed|skipped)/g)) found.set(`${type}/${name}`, end === "passed");
  return found;
}

/** XCTest can exit successfully even if a fixture was missing and a test skipped. */
export function requirePasses(log, selected) {
  const found = results(log);
  if (!selected.length) throw Error("No iPhone tests selected");
  const missing = selected.filter(name => found.get(name) !== true);
  if (missing.length) throw Error("No passing result for " + missing.join(", "));
  console.log("Confirmed " + selected.length + " passing iPhone tests");
}

/**
 * `now` maps a file of tests to its text, `runs` are the earlier runs with the newest first: { walks: { german: Map } , changed: [files], tests: { file: text } }.
 * Returns the tests every walk still needs.
 */
export function plan(now, runs) {
  const needed = {};
  for (const [walk, type] of Object.entries(walks)) {
    const file = `${folder}${type}.swift`, parts = split(now[file]);
    const tests = [...parts.keys()].filter(Boolean);
    needed[walk] = tests.filter((name) => {
      const test = `${type}/${name}`, last = runs.find((run) => run.walks[walk]?.has(test));
      if (!last?.walks[walk].get(test)) return true;
      const before = split(last.tests[file] ?? "");
      if (before.get("") !== parts.get("") || before.get(name) !== parts.get(name)) return true;
      return last.changed.some((path) => path !== file && !(path.startsWith(folder) && Object.values(walks).some((other) => path === `${folder}${other}.swift`)) && matters(path, test));
    }).map((name) => `${type}/${name}`);
  }
  return needed;
}

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "ignore"] });
const github = (path) => execFileSync("gh", ["api", path], { maxBuffer: 1 << 28 });
const files = [...new Set(Object.values(walks))].map((type) => `${folder}${type}.swift`);

/** The earlier runs this change is built on. A run from a fork could tell anything and does not count. */
function history(repository) {
  const place = mkdtempSync(join(tmpdir(), "walks-")), runs = [];
  try {
    const list = JSON.parse(github(`repos/${repository}/actions/workflows/ios.yml/runs?per_page=60`)).workflow_runs;
    for (const run of list) {
      if (runs.length === 12 || String(run.id) === process.env.GITHUB_RUN_ID || run.head_repository?.full_name !== repository) continue;
      try { git("merge-base", "--is-ancestor", run.head_sha, "HEAD"); } catch { continue; }
      const kept = JSON.parse(github(`repos/${repository}/actions/runs/${run.id}/artifacts?per_page=100`)).artifacts;
      const found = {};
      for (const walk of Object.keys(walks)) {
        const artifact = kept.find((one) => one.name === `iphone-logs-${walk}` && !one.expired);
        if (!artifact) continue;
        const target = join(place, `${run.id}-${walk}`);
        writeFileSync(`${target}.zip`, github(`repos/${repository}/actions/artifacts/${artifact.id}/zip`));
        execFileSync("unzip", ["-qo", `${target}.zip`, "-d", target]);
        const log = readdirSync(target, { recursive: true }).find((name) => name.endsWith(`${walk}.log`));
        if (log) found[walk] = results(readFileSync(join(target, log), "utf8"));
      }
      if (!Object.keys(found).length) continue;
      const tests = Object.fromEntries(files.map((file) => { try { return [file, git("show", `${run.head_sha}:${file}`)]; } catch { return [file, ""]; } }));
      runs.push({ sha: run.head_sha, walks: found, changed: git("diff", "--name-only", run.head_sha, "HEAD").split("\n").filter(Boolean), tests });
    }
  } finally { rmSync(place, { recursive: true, force: true }); }
  return runs;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.chdir(fileURLToPath(new URL("../../../", import.meta.url)));
  if (process.argv[2] === "--verify") {
    const walk = process.argv[3];
    if (!Object.hasOwn(walks, walk)) throw Error("Unknown walk");
    const selected = (process.env.TESTS ?? "").split(/\s+/).filter(Boolean);
    requirePasses(readFileSync(join("build/results", walk + ".log"), "utf8"), selected);
    process.exit(0);
  }
  const now = Object.fromEntries(files.map((file) => [file, readFileSync(file, "utf8")]));
  let runs = [];
  // Without a history everything runs. That takes longer, but nothing is missed.
  if (!process.argv.includes("--all")) try { runs = history(process.env.GITHUB_REPOSITORY); } catch (error) { console.log(`No earlier runs: ${error.message}`); }
  for (const run of runs) console.log(`${run.sha.slice(0, 8)}: ${Object.entries(run.walks).map(([walk, tests]) => `${walk} ${[...tests.values()].filter(Boolean).length}/${tests.size}`).join(", ")}`);
  const all = plan(now, []), needed = plan(now, runs), names = Object.keys(needed).filter((walk) => needed[walk].length);
  for (const walk of Object.keys(walks)) console.log(`${walk}: ${needed[walk].length} of ${all[walk].length} ${needed[walk].join(" ")}`);
  const tests = Object.fromEntries(names.map((walk) => [walk, needed[walk].join(" ")]));
  // The pictures for the App Store need every screen.
  const whole = ["german", "english", "media"].every((walk) => needed[walk].length === all[walk].length);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `walks=${JSON.stringify(names)}\ntests=${JSON.stringify(tests)}\nwhole=${whole}\n`);
}

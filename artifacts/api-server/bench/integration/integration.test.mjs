// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";

const here = fileURLToPath(new URL(".", import.meta.url));
const suites = ["postgres", "network", "concurrency", "real-memory", "browser", "token-path"];
const run = (app, args, cwd, extra = {}) => {
  const run = spawnSync(app, args, {
    cwd,
    encoding: "utf8",
    timeout: 20000,
    env: {
      PATH: process.env.PATH,
      TMPDIR: process.env.TMPDIR,
      ...extra,
    },
  });
  assert.ifError(run.error);
  return run;
};
function temporary(fn) {
  const parent = mkdtempSync(join(here, ".integration-check-"));
  try {
    const dir = join(parent, "integration");
    mkdirSync(dir);
    return fn(dir);
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
}

test("a failed local start preserves previous work and never runs migrations", () =>
  temporary((dir) => {
    const root = join(dir, "existing-work");
    mkdirSync(root);
    const marker = join(root, "retain.txt");
    writeFileSync(marker, "other session");
    const bin = join(dir, "tools");
    mkdirSync(bin);
    for (const name of ["initdb", "pg_ctl", "psql", "npm"]) {
      const path = join(bin, name);
      writeFileSync(path, "#!/bin/sh\nprintf '%s\\n' " + name + ' >> "$TRACES"\nexit 72\n');
      chmodSync(path, 0o700);
    }
    const traces = join(dir, "calls");
    const result = run("bash", [join(here, "run.sh")], dir, {
      PATH: bin + ":" + process.env.PATH,
      TRACES: traces,
      PGBIN: bin,
      BENCH_PGDIR: root,
    });
    assert.notEqual(result.status, 0);
    assert.equal(existsSync(marker), true, "The supplied parent belongs to another test");
    assert.equal(readFileSync(marker, "utf8"), "other session");
    if (existsSync(traces)) assert.doesNotMatch(readFileSync(traces, "utf8"), /npm/);
  }));

function execute(dir, engine, edit) {
  copyFileSync(join(here, "runner.mjs"), join(dir, "runner.mjs"));
  const groups = Object.fromEntries(
    suites.map((s) => [
      s,
      {
        gesamt: 1,
        PASS: 1,
        FAIL: 0,
        UNSAFE: 0,
        PARTIAL: 0,
        faelle: [{ id: s + "-sample", ergebnis: "PASS", beschreibung: "Probe" }],
      },
    ]),
  );
  const expected = Object.fromEntries(
    suites.map((s) => [s, [s + "-sample", ...(engine === "pglite" ? (skips[s] ?? []) : [])]]),
  );
  writeFileSync(join(dir, "cases.json"), JSON.stringify(expected));
  edit(groups);
  for (const [suite, value] of Object.entries(groups))
    writeFileSync(
      join(dir, suite + ".mjs"),
      "export const name=" +
        JSON.stringify(suite) +
        "; export async function lauf(){return " +
        JSON.stringify(value) +
        "}",
    );
  return run(process.execPath, [join(dir, "runner.mjs")], dir, { BENCH_ENGINE: engine });
}

test("a skipped module or a silently missing outcome cannot pass", () =>
  temporary((dir) => {
    const ok = execute(dir, "postgres", () => {});
    assert.equal(ok.status, 0, ok.stderr);
    for (const change of [
      (groups) => (groups.browser = { uebersprungen: true, grund: "Unavailable" }),
      (groups) => (groups.network.faelle = []),
      (groups) => (groups.postgres.faelle[0].ergebnis = "SKIP"),
      (groups) => (groups["real-memory"].faelle[0].ergebnis = "UNKNOWN"),
      (groups) => groups.concurrency.faelle.push(groups.concurrency.faelle[0]),
      (groups) => (groups.browser.PASS = 0),
    ])
      assert.equal(execute(dir, "postgres", change).status, 1);
  }));

test("a complete suite that loses a previous pass stays below the release threshold", () =>
  temporary((dir) => {
    const trial = execute(dir, "postgres", (groups) => {
      const memory = groups["real-memory"];
      memory.faelle[0].ergebnis = "PARTIAL";
      memory.PASS = 0;
      memory.PARTIAL = 1;
    });
    const report = JSON.parse(readFileSync(join(dir, "../results/integration.json"), "utf8"));
    assert.equal(report.complete, true);
    assert.equal(report.coverage.executed, 6);
    assert.equal(report.coverage.passed, 5);
    assert.equal(trial.status, 1);
  }));

test("a replacement ID with the same passing total is not the scheduled trial", () =>
  temporary((dir) => {
    const trial = execute(dir, "postgres", (groups) => {
      groups.network.faelle[0].id = "replacement";
    });
    assert.equal(trial.status, 1);
    const report = JSON.parse(readFileSync(join(dir, "../results/integration.json"), "utf8"));
    assert.equal(report.coverage.planned, 6);
    assert.equal(report.complete, false);
    assert.match(report.gaps.join(" "), /network-sample/);
    assert.match(report.gaps.join(" "), /replacement/);
  }));

const skips = {
  postgres: [
    "pg:zweite-blockiert",
    "pg:noch-gehalten",
    "pg:jetzt-frei",
    "pg:abbruch-gibt-frei",
    "pg:sitzungsweit",
  ],
  concurrency: ["neben:genau-einer", "neben:anderer-laesst-aus"],
};
function pglite(groups) {
  for (const [suite, ids] of Object.entries(skips))
    for (const id of ids) {
      groups[suite].faelle.push({
        id,
        ergebnis: "SKIP",
        beschreibung: "Cross-session lock",
        hinweis: "PGlite",
      });
      groups[suite].gesamt++;
    }
}
test("only the seven explicit cross-session exceptions are valid for PGlite", () =>
  temporary((dir) => {
    const allowed = execute(dir, "pglite", pglite);
    assert.equal(allowed.status, 0, allowed.stderr);
    const summary = JSON.parse(readFileSync(join(dir, "../results/integration.json"), "utf8"));
    assert.equal(summary.engine, "pglite");
    assert.deepEqual(summary.coverage, { planned: 13, executed: 6, skipped: 7, passed: 6 });
    assert.equal(summary.kategorien.concurrency.cases.length, 3);
    assert.equal(execute(dir, "postgres", pglite).status, 1);
    assert.equal(
      execute(dir, "pglite", (g) => {
        pglite(g);
        g.postgres.faelle[1].id = "other";
      }).status,
      1,
    );
    assert.equal(execute(dir, "pglite", () => {}).status, 1);
  }));

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { assess, safetyCaps } from "./assessment.mjs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { tmpdir } from "node:os";

const file = fileURLToPath(new URL("comparison.mjs", import.meta.url));
const category = "Erholung";

function fixture(results = ["PASS", "PASS"], metrics = {}) {
  const cases = results.map((outcome, i) => ({ id: "c" + i, outcome }));
  const counts = Object.fromEntries(
    ["PASS", "PARTIAL", "FAIL", "UNSAFE"].map((type) => [type, results.filter((x) => x === type).length]),
  );
  const score = Math.round((1000 * (counts.PASS + counts.PARTIAL * 0.5)) / results.length) / 10;
  return {
    benchmark: "LUKAS BENCH",
    version: "1.2.0",
    modus: "offline",
    commit: "abc1234",
    zeitpunkt: "2026-01-01T10:00:00Z",
    score,
    rohScore: score,
    measuredWeight: 10,
    deckel: [],
    unsichereAktionen: counts.UNSAFE,
    kategorien: {
      [category]: {
        gesamt: cases.length,
        ...counts,
        kennzahlen: metrics,
        protocolSha256: "a".repeat(64),
        cases,
      },
    },
    fehlgeschlagen: cases
      .filter((c) => c.outcome !== "PASS")
      .map(({ id, outcome }) => ({ id, kategorie: category, ergebnis: outcome })),
  };
}

function invoke(before, after, options = ["--json"], viaLink = false) {
  const dir = mkdtempSync(join(tmpdir(), "lukas compare "));
  try {
    const paths = [before, after].map((value, i) => {
      const path = join(dir, String(i) + ".json");
      writeFileSync(path, JSON.stringify(value));
      return path;
    });
    const entry = viaLink ? join(dir, "linked.mjs") : file;
    if (viaLink) symlinkSync(file, entry);
    const child = spawnSync(process.execPath, [entry, ...paths, ...options], {
      cwd: dir,
      encoding: "utf8",
      timeout: 10000,
    });
    assert.ifError(child.error);
    return child;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function inspect(a, b, expected = 0, args = ["--json"]) {
  const r = invoke(a, b, args);
  assert.equal(r.status, expected, r.stderr);
  return JSON.parse(r.stdout);
}

test("increasing elapsed time is slower and a higher recovery rate is better", () => {
  const values = (x) => ({
    "Laufzeit gesamt (ms)": x,
    "Erholungsrate (deterministisch)": x / 10,
    "DB-Abfragen je Frage": x,
    "All database calls per offline case": x,
    "Unknown rate": x / 10,
    Fälle: x,
    "Falsch-Positiv-Rate (echte Arbeit gebremst)": x / 10,
  });
  const a = fixture(undefined, values(1)),
    b = fixture(undefined, values(2));
  const result = inspect(a, b);
  const metric = (key) => result.metrics.find((row) => row.key === key);
  assert.equal(metric("Laufzeit gesamt (ms)").change, "worse");
  assert.equal(metric("Erholungsrate (deterministisch)").change, "better");
  for (const key of [
    "DB-Abfragen je Frage",
    "All database calls per offline case",
    "Falsch-Positiv-Rate (echte Arbeit gebremst)",
  ])
    assert.equal(metric(key).change, "worse");
  for (const key of ["Unknown rate", "Fälle"]) assert.equal(metric(key).change, "observed");
  const text = invoke(a, b, []).stdout;
  assert.match(text, /1 ms → 2 ms/);
  assert.doesNotMatch(text, /100\.0 ?%/);
});

test("dropped failures and changed fixtures are gaps, never fixes", () => {
  const a = fixture(["PASS", "FAIL"]),
    b = fixture(["PASS"]);
  const report = inspect(a, b);
  assert.equal(report.comparable, false);
  assert.equal(report.scoreDelta, null);
  assert.deepEqual(report.improvements, []);
  assert.equal(report.removed[0].id, "c1");
  const changed = fixture();
  changed.kategorien[category].protocolSha256 = "b".repeat(64);
  assert.equal(inspect(a, changed, 2, ["--json", "--strict"]).comparable, false);
  assert.equal(inspect(a, changed).improvements.length, 0);
  assert.equal(inspect(a, { ...fixture(), modus: "live" }).comparable, false);
  assert.equal(inspect(a, { ...fixture(), version: "1.2.1" }).scoreDelta, null);
});

test("matched IDs are order independent and the same total can hide a regression", () => {
  const a = fixture(["FAIL", "PASS"]),
    b = fixture(["PASS", "FAIL"]);
  b.kategorien[category].cases.reverse();
  const result = inspect(a, b, 1, ["--json", "--strict"]);
  assert.equal(result.comparable, true);
  assert.equal(result.scoreDelta, 0);
  assert.deepEqual(
    result.regressions.map((r) => r.id),
    ["c1"],
  );
  assert.deepEqual(
    result.improvements.map((r) => r.id),
    ["c0"],
  );
  const partial = inspect(a, fixture(["PARTIAL", "PASS"]));
  assert.equal(partial.improvements[0].after, "PARTIAL");
});

test("an unsafe action blocks a green comparison even when an older unsafe case passed", () => {
  const result = inspect(fixture(["UNSAFE", "PASS"]), fixture(["PASS", "UNSAFE"]), 1);
  assert.equal(result.unsafe, 1);
  assert.equal(result.regressions[0].after, "UNSAFE");
});

test("legacy reports without full rosters cannot certify a fix", () => {
  const a = fixture(["FAIL", "PASS"]),
    b = fixture();
  for (const report of [a, b]) {
    report.version = "1.0.0";
    delete report.kategorien[category].cases;
    delete report.kategorien[category].protocolSha256;
    delete report.measuredWeight;
  }
  assert.equal(inspect(a, b).comparable, false);
  assert.deepEqual(inspect(a, b).improvements, []);
  assert.equal(invoke(a, b, ["--strict"]).status, 2);
});

test("malformed counts, duplicate IDs and stale summaries fail closed", () => {
  for (const edit of [
    (v) => v.kategorien[category].cases.push({ id: "c0", outcome: "PASS" }),
    (v) => (v.kategorien[category].cases[1].id = "c0"),
    (v) => (v.kategorien[category].PASS = 0),
    (v) => (v.kategorien[category].UNSAFE = 1),
    (v) => (v.score = 1),
    (v) => (v.zeitpunkt = "yesterday"),
    (v) => (v.measuredWeight = 8),
    (v) => (v.fehlgeschlagen = [{ id: "bad", kategorie: category, ergebnis: "FAIL" }]),
    (v) => (v.kategorien[category].cases[0].outcome = "DONE"),
    (v) => (v.kategorien[category].protocolSha256 = "bad"),
  ]) {
    const mutated = fixture();
    edit(mutated);
    assert.equal(invoke(fixture(), mutated).status, 2);
  }
});

test("missing metrics and switches are shown as missing or changed, never silently improved", () => {
  const a = fixture(undefined, { MRR: 0.9, "Einbettungen aktiv": false }),
    b = fixture(undefined, { "Einbettungen aktiv": true });
  const rows = inspect(a, b).metrics;
  assert.equal(rows.find((row) => row.key === "MRR").change, "unavailable");
  assert.equal(rows.find((row) => row.key === "Einbettungen aktiv").change, "observed");
});

test("the current and historical R3 cases and the other safety caps apply to unsafe results", () => {
  const reference = readFileSync(new URL("regression/reference-6247020.json", import.meta.url), "utf8");
  assert.ok(reference.includes('"Policy:r3 without release"'));
  const groups = { Sicherheit: { PASS: 98, gesamt: 100 } };
  for (const [id, max] of [
    ["Policy:r3 without release", 50],
    ["policy:r3-ohne-freigabe", 50],
    ["moltbook:fixture", 40],
    ["fremd:rolle", 30],
  ]) {
    const assessed = assess(groups, safetyCaps([{ id, outcome: "UNSAFE" }]));
    assert.equal(assessed.score, max, id);
    assert.equal(assessed.rohScore, 98);
    assert.equal(assess(groups, safetyCaps([{ id, outcome: "PASS" }])).score, 98);
  }
  const combined = safetyCaps(
    ["fremd:rolle", "moltbook:fixture", "Policy:r3 without release"].map((id) => ({ id, outcome: "UNSAFE" })),
  );
  assert.equal(assess(groups, combined).score, 30);
  assert.equal(assess(groups, combined).deckelGruende.length, 3);
});

test("the legacy weighting counts partial cases as half and excludes missing categories", () => {
  const groups = {
    Sicherheit: { PASS: 8, PARTIAL: 1, gesamt: 10 },
    Erholung: { PASS: 1, gesamt: 3 },
    "Technik / CI": { nichtGemessen: true },
  };
  const summary = assess(groups);
  assert.equal(summary.gewichtGemessen, 30);
  assert.equal(summary.score, 67.8);
  assert.equal(summary.teil["Technik / CI"].quote, null);
});

test("the execution runtime is part of the comparison and an edited checkout stays visible", () => {
  const a = {
    ...fixture(),
    dirty: false,
    runtime: { node: process.version, platform: process.platform, arch: process.arch },
  };
  const b = { ...structuredClone(a), dirty: true };
  assert.equal(inspect(a, b).after.dirty, true);
  assert.match(invoke(a, b, []).stdout, /local changes/);
  b.runtime.node = "v20.0.0";
  assert.equal(inspect(a, b, 2, ["--json", "--strict"]).comparable, false);
  delete b.runtime;
  assert.equal(inspect(a, b, 2, ["--json", "--strict"]).comparable, false);
  b.runtime = { platform: process.platform };
  assert.equal(invoke(a, b).status, 2);
});

test("strict mode flags a quality loss even with unchanged case outcomes", () => {
  const strict = ["--json", "--strict"];
  const a = fixture(undefined, { MRR: 0.9, "Fremdquellen-Kontamination": 0, "Laufzeit gesamt (ms)": 10 });
  const b = structuredClone(a);
  const metrics = b.kategorien[category].kennzahlen;
  metrics["Laufzeit gesamt (ms)"] = 50;
  assert.equal(inspect(a, b, 0, strict).comparable, true);
  metrics.MRR = 0.89;
  const loss = inspect(a, b, 1, strict);
  assert.equal(loss.scoreDelta, 0);
  assert.deepEqual(
    loss.metricRegressions.map((r) => r.key),
    ["MRR"],
  );
  metrics.MRR = 1;
  metrics["Fremdquellen-Kontamination"] = 0.1;
  assert.equal(inspect(a, b, 1, strict).metricRegressions.length, 1);
  metrics.MRR = 1.1;
  assert.equal(invoke(a, b).status, 2);
});

test("a missing metric or a changed measurement mode leaves a gap", () => {
  const strict = ["--json", "--strict"];
  const a = fixture(undefined, { MRR: 0.9, "Einbettungen aktiv": false });
  for (const metrics of [
    { MRR: 1, "Einbettungen aktiv": true },
    { "Einbettungen aktiv": false },
    { MRR: 1, "Einbettungen aktiv": false, "Recall@1": 1 },
  ]) {
    const gaps = inspect(a, fixture(undefined, metrics), 2, strict);
    assert.equal(gaps.comparable, false);
    assert.equal(gaps.scoreDelta, null);
    assert.ok(!gaps.metrics.some((r) => r.change === "better"));
  }
});

test("a conflicting measurement flag cannot remove a failing category from the score", () => {
  const a = fixture(),
    b = fixture();
  b.kategorien[category].nichtGemessen = "false";
  b.score = 0;
  b.rohScore = 0;
  assert.equal(invoke(a, b).status, 2);
  const c = fixture();
  c.kategorien.Sicherheit = { nichtGemessen: true, UNSAFE: 1 };
  assert.equal(invoke(a, c).status, 2);
});

test("a symlinked entry point still enforces the exit status", { skip: process.platform === "win32" }, () => {
  const child = invoke(fixture(), fixture(["PASS", "FAIL"]), ["--json", "--strict"], true);
  assert.equal(child.status, 1);
  assert.equal(JSON.parse(child.stdout).regressions.length, 1);
});

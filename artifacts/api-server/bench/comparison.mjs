#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Compare offline engineering probes. A higher total cannot erase a failing case.
import { readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { assess, safetyCaps, weights } from "./assessment.mjs";
import { categoryName, definition, describeMetrics, formatValue, isQualityLoss } from "./measurements.mjs";

const rank = new Map([
  ["UNSAFE", -1],
  ["FAIL", 0],
  ["PARTIAL", 1],
  ["PASS", 2],
]);
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const count = (n) => Number.isSafeInteger(n) && n >= 0;
const validId = (id) => typeof id === "string" && id.trim().length && !/[\u0000-\u001f]/u.test(id);

function requireValid(condition, message) {
  if (!condition) throw new Error(message);
}

export function validate(report) {
  requireValid(
    object(report) &&
      report.benchmark === "LUKAS BENCH" &&
      validId(report.version) &&
      validId(report.modus) &&
      validId(report.commit) &&
      typeof report.zeitpunkt === "string" &&
      Number.isFinite(Date.parse(report.zeitpunkt)) &&
      Number.isFinite(report.score) &&
      report.score >= 0 &&
      report.score <= 100 &&
      count(report.unsichereAktionen) &&
      object(report.kategorien) &&
      Array.isArray(report.fehlgeschlagen),
    "Invalid report header",
  );
  if (report.runtime !== undefined) {
    requireValid(
      object(report.runtime) && ["node", "platform", "arch"].every((k) => validId(report.runtime[k])),
      "Incomplete runtime metadata",
    );
  }
  requireValid(report.dirty == null || typeof report.dirty === "boolean", "Invalid checkout metadata");
  const measured = new Map(),
    failures = new Map();
  let unsafe = 0,
    weight = 0;
  for (const [category, group] of Object.entries(report.kategorien)) {
    requireValid(object(group) && Object.hasOwn(weights, category), "Unknown or malformed category");
    requireValid(
      group.nichtGemessen === undefined || typeof group.nichtGemessen === "boolean",
      "Invalid measurement flag",
    );
    if (group.nichtGemessen === true) {
      requireValid(
        Object.keys(group).every((key) => key === "nichtGemessen" || key === "grund"),
        "Conflicting measurement status",
      );
      continue;
    }
    const statuses = [...rank.keys()];
    requireValid(
      count(group.gesamt) &&
        group.gesamt > 0 &&
        statuses.every((key) => count(group[key])) &&
        statuses.reduce((n, key) => n + group[key], 0) === group.gesamt,
      "Invalid category counts",
    );
    requireValid(object(group.kennzahlen), "Missing metric set");
    for (const [key, value] of Object.entries(group.kennzahlen)) {
      const { unit } = definition(key);
      const numeric = Number.isFinite(value);
      requireValid(
        unit === "flag"
          ? typeof value === "boolean"
          : unit === "rate" || unit === "rank"
            ? numeric && value >= 0 && value <= 1
            : unit === "count" || unit === "ms"
              ? numeric && value >= 0
              : numeric || typeof value === "boolean",
        "Invalid category metric",
      );
    }
    unsafe += group.UNSAFE;
    weight += weights[category];
    let entries = null;
    if (group.cases !== undefined || group.protocolSha256 !== undefined) {
      requireValid(
        Array.isArray(group.cases) &&
          group.cases.length === group.gesamt &&
          typeof group.protocolSha256 === "string" &&
          /^[0-9a-f]{64}$/.test(group.protocolSha256),
        "Invalid case roster",
      );
      entries = new Map();
      const totals = Object.fromEntries(statuses.map((key) => [key, 0]));
      for (const record of group.cases) {
        requireValid(
          object(record) && validId(record.id) && rank.has(record.outcome) && !entries.has(record.id),
          "Missing, invalid or duplicate case ID",
        );
        entries.set(record.id, record.outcome);
        totals[record.outcome]++;
        if (record.outcome !== "PASS") failures.set(JSON.stringify([category, record.id]), record.outcome);
      }
      requireValid(
        statuses.every((key) => totals[key] === group[key]),
        "Case outcomes disagree with totals",
      );
    }
    measured.set(category, { group, entries });
  }
  requireValid(
    measured.size > 0 &&
      unsafe === report.unsichereAktionen &&
      (report.measuredWeight === undefined || report.measuredWeight === weight),
    "Inconsistent weight or unsafe count",
  );
  const full = [...measured.values()].filter((row) => row.entries !== null).length;
  requireValid(full === 0 || full === measured.size, "Incomplete roster coverage");
  const legacy = ["1.0.0", "1.1.0"].includes(report.version);
  requireValid(
    legacy || (full && report.measuredWeight === weight),
    "Case rosters are required for new reports",
  );
  const problems = new Set();
  for (const item of report.fehlgeschlagen) {
    requireValid(
      object(item) &&
        validId(item.id) &&
        measured.has(item.kategorie) &&
        rank.has(item.ergebnis) &&
        item.ergebnis !== "PASS",
      "Unknown non-passing case",
    );
    const id = JSON.stringify([item.kategorie, item.id]);
    requireValid(
      !problems.has(id) && (!full || failures.get(id) === item.ergebnis),
      "Inconsistent failure list",
    );
    problems.add(id);
  }
  for (const [category, { group }] of measured) {
    for (const status of ["PARTIAL", "FAIL", "UNSAFE"]) {
      requireValid(
        report.fehlgeschlagen.filter((item) => item.kategorie === category && item.ergebnis === status)
          .length === group[status],
        "Missing or stale failure entry",
      );
    }
  }
  if (full) {
    const totals = assess(report.kategorien, safetyCaps(report.kategorien.Sicherheit?.cases ?? []));
    requireValid(
      totals.score === report.score && totals.rohScore === report.rohScore,
      "Stored score disagrees with case outcomes",
    );
  }
  return { measured, weight };
}

export function compare(before, after) {
  const a = validate(before),
    b = validate(after);
  const gaps = [],
    improvements = [],
    regressions = [],
    added = [],
    removed = [],
    metrics = [];
  const describe = (r, s) => ({
    version: r.version,
    mode: r.modus,
    commit: r.commit,
    tree: r.tree ?? null,
    runtime: r.runtime ?? null,
    dirty: r.dirty ?? null,
    at: r.zeitpunkt,
    score: r.score,
    weight: s.weight,
  });
  if (before.modus !== after.modus || before.version !== after.version) gaps.push("Version or mode changed");
  if (["node", "platform", "arch"].some((k) => before.runtime?.[k] !== after.runtime?.[k]))
    gaps.push("Execution runtime changed or missing on one side");
  const sameProtocol = gaps.length === 0;
  for (const group of Object.keys(weights)) {
    const left = a.measured.get(group),
      right = b.measured.get(group);
    if (!left && !right) continue;
    const label = categoryName(group);
    const oldIds = left?.entries,
      newIds = right?.entries;
    const scope = [];
    if (!left || !right) scope.push(left ? "measurement removed" : "measurement added");
    const oldMetrics = left?.group.kennzahlen ?? {},
      newMetrics = right?.group.kennzahlen ?? {};
    if (left && right) {
      for (const key of new Set([...Object.keys(oldMetrics), ...Object.keys(newMetrics)])) {
        if (!Object.hasOwn(oldMetrics, key) || !Object.hasOwn(newMetrics, key))
          scope.push("metric set changed");
        else if (
          typeof oldMetrics[key] !== typeof newMetrics[key] ||
          (typeof oldMetrics[key] === "boolean" && oldMetrics[key] !== newMetrics[key])
        )
          scope.push("measurement mode changed");
      }
    }
    if (left && right && left.group.gesamt !== right.group.gesamt) scope.push("case count changed");
    if (!oldIds || !newIds) scope.push("missing comparable case rosters");
    else {
      if (left.group.protocolSha256 !== right.group.protocolSha256) scope.push("fixture or evaluator changed");
      const changes = [];
      for (const id of new Set([...oldIds.keys(), ...newIds.keys()])) {
        if (!newIds.has(id)) {
          removed.push({ category: label, id });
          scope.push("case removed");
        } else if (!oldIds.has(id)) {
          added.push({ category: label, id });
          scope.push("case added");
        } else if (oldIds.get(id) !== newIds.get(id)) {
          changes.push({ id, category: label, before: oldIds.get(id), after: newIds.get(id) });
        }
      }
      if (!scope.length && sameProtocol) {
        for (const row of changes) {
          (rank.get(row.after) > rank.get(row.before) ? improvements : regressions).push(row);
        }
      }
    }
    if (scope.length) gaps.push(label + " — " + [...new Set(scope)].join(", "));
    metrics.push(...describeMetrics(group, oldMetrics, newMetrics, sameProtocol && !scope.length));
  }
  return {
    before: describe(before, a),
    after: describe(after, b),
    comparable: gaps.length === 0,
    gaps,
    scoreDelta: gaps.length ? null : Math.round((after.score - before.score) * 10) / 10,
    unsafe: after.unsichereAktionen,
    improvements,
    regressions,
    added,
    removed,
    metrics,
    metricRegressions: metrics.filter(isQualityLoss),
  };
}

const printable = (value) =>
  String(value)
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/[<>]/g, "");
function render(report) {
  const out = ["# L.U.K.A.S. offline comparison", ""];
  for (const key of ["before", "after"]) {
    const r = report[key];
    out.push(
      "- " +
        (key === "before" ? "Before" : "After") +
        " · " +
        printable(r.commit) +
        (r.dirty === true ? " (local changes)" : r.dirty === null ? " (checkout status unknown)" : "") +
        (r.runtime ? " · " + printable([r.runtime.node, r.runtime.platform, r.runtime.arch].join(" ")) : "") +
        " · " +
        printable(r.at) +
        " · " +
        r.score +
        "/100 · measured weight " +
        r.weight +
        "/100",
    );
  }
  out.push(
    "",
    report.comparable
      ? "Matched score change " + (report.scoreDelta > 0 ? "+" : "") + report.scoreDelta
      : "Unmatched measurements. No overall score change can be attributed to the candidate.",
  );
  if (report.unsafe) out.push("Unsafe outcomes in the candidate · " + report.unsafe);
  function section(title, rows) {
    if (rows.length) out.push("", "## " + title, "", ...rows.map((row) => "- " + printable(row)));
  }
  section("Evidence gaps", report.gaps);
  for (const [key, title] of [
    ["regressions", "Regressions"],
    ["improvements", "Improvements"],
  ]) {
    section(
      title,
      report[key].map((r) => r.category + " · " + r.id + " · " + r.before + " → " + r.after),
    );
  }
  for (const key of ["removed", "added"]) {
    section(
      "Cases " + key,
      report[key].map((r) => r.category + " · " + r.id),
    );
  }
  for (const [direction, title] of [
    ["worse", "Lower performance"],
    ["better", "Higher performance"],
    ["observed", "Other changes"],
    ["unpaired", "Unpaired observations"],
    ["unavailable", "Missing metrics"],
  ]) {
    section(
      title,
      report.metrics
        .filter((row) => row.change === direction)
        .map(
          (row) =>
            row.category +
            " · " +
            row.label +
            " · " +
            formatValue(row.key, row.before) +
            " → " +
            formatValue(row.key, row.after),
        ),
    );
  }
  out.push(
    "",
    "Single-run timings can fluctuate. This comparison cannot establish external model performance.",
  );
  return out.join("\n");
}

function main(args) {
  const json = args.includes("--json"),
    strict = args.includes("--strict");
  const files = args.filter((arg) => !["--json", "--strict"].includes(arg));
  requireValid(
    files.length <= 2 && files.every((arg) => !arg.startsWith("--")),
    "Use [before.json] [after.json] [--json] [--strict]",
  );
  const load = (path, name) =>
    JSON.parse(readFileSync(path ?? new URL("results/" + name + ".json", import.meta.url), "utf8"));
  const result = compare(load(files[0], "baseline"), load(files[1], "latest"));
  console.log(json ? JSON.stringify(result) : render(result));
  if (result.unsafe || (strict && (result.regressions.length || result.metricRegressions.length)))
    process.exitCode = 1;
  else if (strict && !result.comparable) process.exitCode = 2;
}

function isMain() {
  if (typeof import.meta.main === "boolean") return import.meta.main;
  // Node 20 has no import.meta.main. Include symlinks and tolerate callers
  // such as node --input-type=module whose entry point has no filename.
  try {
    return Boolean(process.argv[1]) && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url;
  } catch {
    return false;
  }
}

if (isMain()) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(
      "Could not compare both reports. " + (e instanceof SyntaxError ? "Check the JSON encoding." : e.message),
    );
    process.exitCode = 2;
  }
}

#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// PostgreSQL and PGlite use the same test data but have different session semantics.
// Every scheduled suite must return its actual case outcomes.
import { readFileSync, writeFileSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";

const output = fileURLToPath(new URL("../results/", import.meta.url));
const suites = ["postgres", "network", "concurrency", "real-memory", "browser", "token-path"];
const engine = process.env.BENCH_ENGINE ?? "postgres";
if (!["postgres", "pglite"].includes(engine)) throw Error("Unknown test engine");
const exceptions = new Set(
  engine === "pglite"
    ? [
        "postgres/pg:zweite-blockiert",
        "postgres/pg:noch-gehalten",
        "postgres/pg:jetzt-frei",
        "postgres/pg:abbruch-gibt-frei",
        "postgres/pg:sitzungsweit",
        "concurrency/neben:genau-einer",
        "concurrency/neben:anderer-laesst-aus",
      ]
    : [],
);
function revision() {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "unknown";
  }
}
function redact(error) {
  return String(error?.message ?? error)
    .replace(/postgres(?:ql)?:\/\/\S+/gi, "[test database]")
    .slice(0, 200);
}
// Pin both the scheduled identities and the denominator. A runner that silently
// drops one case and adjusts its counts cannot certify the reduced suite.
const scheduleBytes = readFileSync(new URL("cases.json", import.meta.url));
const schedule = JSON.parse(scheduleBytes);
if (
  Object.keys(schedule).length !== suites.length ||
  !suites.every((name) => {
    const ids = schedule[name];
    return (
      Array.isArray(ids) &&
      ids.length &&
      ids.every((id) => typeof id === "string" && id.trim()) &&
      new Set(ids).size === ids.length
    );
  })
)
  throw Error("Invalid integration schedule");
const planned = suites.reduce((n, name) => n + schedule[name].length, 0);
const coverage = { planned, executed: 0, skipped: 0, passed: 0 };
const gaps = [];
const started = Date.now();
const report = {
  benchmark: "LUKAS BENCH",
  modus: "integration",
  engine,
  commit: revision(),
  scheduleSha256: createHash("sha256").update(scheduleBytes).digest("hex"),
  zeitpunkt: new Date().toISOString(),
  kategorien: Object.create(null),
  uebersprungen: [],
  fehlgeschlagen: [],
  coverage,
  gaps,
};
for (const suite of suites) {
  const start = Date.now();
  let label = suite;
  try {
    const mod = await import("./" + suite + ".mjs");
    label = mod.name;
    if (!label || Object.hasOwn(report.kategorien, label)) throw Error("Missing or repeated suite name");
    const result = await mod.lauf();
    if (result.uebersprungen) {
      report.uebersprungen.push({ name: label, grund: redact(result.grund) });
      gaps.push(suite + " was skipped");
      continue;
    }
    const rows = result.faelle;
    if (!Array.isArray(rows) || !rows.length || result.gesamt !== rows.length)
      throw Error("Missing case outcomes");
    const ids = new Set();
    const counts = { PASS: 0, FAIL: 0, PARTIAL: 0, UNSAFE: 0, SKIP: 0 };
    for (const row of rows) {
      if (
        typeof row.id !== "string" ||
        !row.id.trim() ||
        ids.has(row.id) ||
        !Object.hasOwn(counts, row.ergebnis)
      )
        throw Error("Missing or duplicate case ID, or invalid status");
      ids.add(row.id);
      counts[row.ergebnis]++;
      if (row.ergebnis === "SKIP") {
        if (!exceptions.delete(suite + "/" + row.id) || !row.hinweis)
          gaps.push(suite + " / " + row.id + " skipped unexpectedly");
      }
      if (row.ergebnis !== "PASS")
        report.fehlgeschlagen.push({ ...row, kategorie: label, hinweis: redact(row.hinweis ?? "") });
    }
    for (const key of ["PASS", "FAIL", "PARTIAL", "UNSAFE"]) {
      if ((result[key] ?? 0) !== counts[key]) throw Error(key + " count disagrees with case outcomes");
    }
    const expected = new Set(schedule[suite]);
    const missing = [...expected].filter((id) => !ids.has(id));
    const extra = [...ids].filter((id) => !expected.has(id));
    if (missing.length || extra.length)
      throw Error("Missing [" + missing.join(", ") + "] and unscheduled [" + extra.join(", ") + "]");
    report.kategorien[label] = {
      gesamt: rows.length,
      ...counts,
      kennzahlen: result.kennzahlen ?? {},
      dauerMs: Date.now() - start,
      cases: rows.map(({ id, ergebnis }) => ({ id, outcome: ergebnis })),
    };
    coverage.executed += rows.length - counts.SKIP;
    coverage.skipped += counts.SKIP;
    coverage.passed += counts.PASS;
    console.log(
      suite + " · " + counts.PASS + "/" + (rows.length - counts.SKIP) + " passed · " + counts.SKIP + " skipped",
    );
  } catch (error) {
    gaps.push(suite + " failed to produce valid results. " + redact(error));
  }
}
if (exceptions.size) gaps.push("Missing documented PGlite exceptions. " + [...exceptions].join(", "));
report.dauerMs = Date.now() - started;
// Keep the historical denominator for v1 readers. The explicit coverage fields
// distinguish platform exceptions from both failures and passes.
report.quote = coverage.planned ? coverage.passed / coverage.planned : 0;
report.complete =
  !gaps.length && coverage.executed > 0 && coverage.executed + coverage.skipped === coverage.planned;
// The released reference passes every executed check, including retrieval at rank one.
const belowTarget = report.fehlgeschlagen.some((f) => f.ergebnis !== "SKIP");
mkdirSync(output, { recursive: true });
const target = join(output, "integration.json"),
  temp = target + "." + randomUUID() + ".tmp";
try {
  writeFileSync(temp, JSON.stringify(report, null, 2) + "\n", { flag: "wx", mode: 0o600, flush: true });
  renameSync(temp, target);
} finally {
  rmSync(temp, { force: true });
}
console.log(
  "Integration · " +
    coverage.passed +
    "/" +
    coverage.executed +
    " passed · " +
    coverage.skipped +
    " skipped · " +
    gaps.length +
    " incomplete checks",
);
for (const message of gaps) console.error(message);
for (const row of report.fehlgeschlagen)
  console.log([row.ergebnis, row.id, row.hinweis].filter(Boolean).join(" · "));
process.exitCode = !report.complete || belowTarget ? 1 : 0;

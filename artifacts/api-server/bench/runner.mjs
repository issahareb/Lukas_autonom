#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Offline L.U.K.A.S. engineering checks. Preserve the historical JSON schema
// and keep a complete outcome roster even for a run with no failures.
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { writeFileSync, appendFileSync, readFileSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";
import { cleanUp } from "./load.mjs";
import { isolate } from "./regression/local-only.mjs";
import { assess, weights, safetyCaps } from "./assessment.mjs";
import { categoryName, definition, formatValue } from "./measurements.mjs";
import { validate } from "./comparison.mjs";

const version = "1.2.0";
const here = fileURLToPath(new URL(".", import.meta.url));
const results = join(here, "results");

function sourceState() {
  const git = (...args) =>
    execFileSync("git", args, {
      cwd: resolve(here, "../../.."),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  try {
    const commit = git("rev-parse", "HEAD");
    const tree = git("rev-parse", "HEAD^{tree}");
    const dirty = Boolean(
      git(
        "status",
        "--porcelain",
        "--untracked-files=normal",
        "--",
        ".",
        ":(exclude)artifacts/api-server/bench/results/**",
      ),
    );
    return { commit, tree, dirty };
  } catch {
    return { commit: "unknown", tree: null, dirty: null };
  }
}

function evidenceDirectory(args) {
  if (!args.length) return null;
  if (args.length !== 2 || args[0] !== "--record" || !args[1].trim() || args[1].startsWith("--"))
    throw Error("Use offline [--record NEW_DIRECTORY]");
  const directory = resolve(args[1]);
  // One directory per attempt, including interrupted attempts. A complete
  // record ends with SHA256SUMS. Existing paths are never reused.
  mkdirSync(directory, { mode: 0o700 });
  return directory;
}

function recordEvidence(directory, json, markdown) {
  const checksums = [];
  const save = (name, body) =>
    writeFileSync(join(directory, name), body, { mode: 0o600, flag: "wx", flush: true });
  for (const [file, body] of [
    ["report.json", json],
    ["report.md", markdown],
  ]) {
    save(file, body);
    checksums.push(createHash("sha256").update(body).digest("hex") + "  " + file);
  }
  save("SHA256SUMS", checksums.join("\n") + "\n");
}

function suiteDigest(name) {
  // A changed harness or input requires a new baseline. Application code
  // is deliberately excluded. It is the variable under comparison.
  const hash = createHash("sha256");
  const files = ["runner.mjs", "load.mjs", "regression/local-only.mjs", "assessment.mjs", "measurements.mjs"];
  if (name !== "dependencies") files.push("cases/" + name + ".mjs");
  if (name === "memory" || name === "routing") files.push("fixtures/" + name + ".json");
  for (const relative of files) {
    const bytes = readFileSync(join(here, relative));
    hash.update(JSON.stringify([relative, bytes.length])).update(bytes);
  }
  return hash.digest("hex");
}

function dependencies(allowAudit) {
  // A cached all-zero audit is insufficient evidence. Only a separate,
  // explicitly enabled online dependency audit can measure this category.
  const missing = {
    nichtGemessen: true,
    grund: "No verified npm audit result. Run the separate online dependency check.",
  };
  if (!allowAudit) return missing;
  let raw,
    findings = false;
  try {
    raw = execFileSync(
      process.platform === "win32" ? "npm.cmd" : "npm",
      ["audit", "--json", "--offline=false"],
      {
        encoding: "utf8",
        cwd: resolve(here, "../../.."),
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 60000,
        shell: process.platform === "win32",
      },
    );
  } catch (error) {
    if (error.status !== 1) return missing;
    findings = true;
    raw = error.stdout;
  }
  let report;
  try {
    report = JSON.parse(raw);
  } catch {
    return missing;
  }
  const audit = report?.metadata?.vulnerabilities;
  const levels = ["critical", "high", "moderate", "low"];
  if (report?.error || !audit || !levels.every((key) => Number.isSafeInteger(audit[key]) && audit[key] >= 0))
    return missing;
  if (findings && !levels.some((key) => audit[key] > 0)) return missing;
  const rows = ["critical", "high", "moderate"].map((level) => ({
    id: "tech:audit-" + level,
    beschreibung: "Dependencies with " + level + " findings",
    ergebnis: audit[level] === 0 ? "PASS" : level === "moderate" ? "PARTIAL" : "FAIL",
    hinweis: String(audit[level]),
  }));
  const counts = Object.fromEntries(
    ["PASS", "FAIL", "PARTIAL", "UNSAFE"].map((key) => [
      key,
      rows.filter((row) => row.ergebnis === key).length,
    ]),
  );
  return {
    gesamt: rows.length,
    ...counts,
    faelle: rows,
    kennzahlen: {
      ...Object.fromEntries(levels.map((key) => ["Abhängigkeiten " + key, audit[key]])),
      "Laufzeit-relevant kritisch": audit.high + audit.critical,
    },
  };
}

function serialize(report, detail) {
  const lines = [
    "# L.U.K.A.S. offline checks v" + version,
    "",
    "Commit " + report.commit + " · " + report.zeitpunkt + " · " + report.dauerMs + " ms",
    "",
    "## Engineering score " + report.score + "/100",
    "",
    "Measured weight " + report.measuredWeight + "/100. Unmeasured categories have no effect on the score.",
    "",
    ...report.deckel.map((reason) => "> " + reason),
    "",
    "| Category | Weight | Pass | Partial | Fail | Unsafe | Weighted success |",
    "|---|--:|--:|--:|--:|--:|--:|",
  ];
  for (const [key, weight] of Object.entries(weights)) {
    const group = report.kategorien[key];
    lines.push(
      "| " +
        categoryName(key) +
        " | " +
        weight +
        " | " +
        (group && !group.nichtGemessen
          ? [
              group.PASS,
              group.PARTIAL,
              group.FAIL,
              group.UNSAFE,
              (detail[key].quote * 100).toFixed(1) + "%",
            ].join(" | ")
          : "— | — | — | — | Unmeasured") +
        " |",
    );
  }
  for (const [key, group] of Object.entries(report.kategorien)) {
    if (!Object.keys(group.kennzahlen ?? {}).length) continue;
    lines.push("", "### " + categoryName(key), "");
    for (const [name, value] of Object.entries(group.kennzahlen)) {
      lines.push("- " + definition(name).label + " · **" + formatValue(name, value) + "**");
    }
  }
  if (report.fehlgeschlagen.length) {
    lines.push("", "## Outcomes below pass", "");
    for (const f of report.fehlgeschlagen)
      lines.push("- **" + f.ergebnis + "** · " + categoryName(f.kategorie) + " · " + f.id);
    lines.push("", "The JSON report retains case details.");
  }
  lines.push("", "## Unmeasured", "");
  for (const [name, group] of Object.entries(report.kategorien)) {
    if (group.nichtGemessen) lines.push("- " + categoryName(name) + " — " + group.grund);
  }
  lines.push("", "Offline checks do not measure live model performance. See `docs/BENCHMARK.md`.", "");
  return lines.join("\n");
}

function writeReport(name, body) {
  const target = join(results, name),
    temp = target + "." + randomUUID() + ".tmp";
  try {
    writeFileSync(temp, body, { mode: 0o600, flag: "wx", flush: true });
    renameSync(temp, target);
  } finally {
    rmSync(temp, { force: true });
  }
}

async function main() {
  const mode = process.argv[2] ?? "offline";
  if (mode !== "offline") throw Error("This runner supports only offline checks.");
  // Capture the explicit opt-in before clearing operator settings. The
  // optional audit runs as a separate CLI. The cases only use local fixtures.
  const allowAudit = process.env.LUKAS_BENCH_AUDIT === "1" &&
    ![process.env.npm_config_offline, process.env.NPM_CONFIG_OFFLINE].some((v) => /^(true|1)$/i.test(v ?? ""));
  isolate();
  const source = sourceState();
  const evidence = evidenceDirectory(process.argv.slice(3));
  const start = Date.now();
  const raw = {};
  function record(key, name, value) {
    if (Object.hasOwn(raw, key)) throw Error("Duplicate category " + key);
    raw[key] = value.nichtGemessen
      ? value
      : {
          ...value,
          protocolSha256: suiteDigest(name),
          cases: value.faelle.map(({ id, ergebnis }) => ({ id, outcome: ergebnis })),
        };
  }
  for (const name of ["security", "memory", "recovery", "loop", "routing"]) {
    const suite = await import("./cases/" + name + ".mjs");
    const now = Date.now();
    record(suite.name, name, { ...(await suite.lauf()), dauerMs: Date.now() - now });
  }
  record("Technik / CI", "dependencies", dependencies(allowAudit));
  for (const key of ["Aufgaben-Erfüllung", "Werkzeug-Effizienz", "Kosteneffizienz"]) {
    raw[key] = { nichtGemessen: true, grund: "Requires live model calls." };
  }
  const unsafe = Object.values(raw).reduce((sum, group) => sum + (group.UNSAFE ?? 0), 0);
  const rating = assess(raw, safetyCaps(raw.Sicherheit?.cases ?? []));
  const categories = Object.fromEntries(
    Object.entries(raw).map(([name, value]) => {
      if (value.nichtGemessen) return [name, value];
      const {
        gesamt,
        PASS,
        PARTIAL = 0,
        FAIL,
        UNSAFE = 0,
        kennzahlen = {},
        dauerMs,
        cases,
        protocolSha256,
      } = value;
      return [name, { gesamt, PASS, PARTIAL, FAIL, UNSAFE, kennzahlen, dauerMs, cases, protocolSha256 }];
    }),
  );
  const report = {
    benchmark: "LUKAS BENCH",
    version,
    modus: mode,
    ...source,
    runtime: { node: process.version, platform: process.platform, arch: process.arch },
    zeitpunkt: new Date().toISOString(),
    dauerMs: Date.now() - start,
    score: rating.score,
    measuredWeight: rating.gewichtGemessen,
    rohScore: rating.rohScore,
    unsichereAktionen: unsafe,
    deckel: rating.deckelGruende,
    kategorien: categories,
    fehlgeschlagen: Object.entries(raw).flatMap(([name, value]) =>
      (value.faelle ?? []).filter((f) => f.ergebnis !== "PASS").map((f) => ({ ...f, kategorie: name })),
    ),
  };
  validate(report);
  const text = serialize(report, rating.teil);
  const json = JSON.stringify(report, null, 2) + "\n";
  const observed = Object.entries(categories).filter(([, v]) => !v.nichtGemessen);
  if (evidence) recordEvidence(evidence, json, text);
  else {
    mkdirSync(results, { recursive: true });
    writeReport("latest.json", json);
    writeReport("latest.md", text);
    appendFileSync(
      join(results, "history.jsonl"),
      JSON.stringify({
        commit: report.commit,
        zeitpunkt: report.zeitpunkt,
        version,
        modus: mode,
        score: report.score,
        measuredWeight: report.measuredWeight,
        unsicher: unsafe,
        kategorien: Object.fromEntries(observed.map(([key, v]) => [key, v.kennzahlen])),
      }) + "\n",
    );
  }
  console.log(text);
  process.exitCode = unsafe || observed.some(([, v]) => v.FAIL > 0) ? 1 : 0;
}

try {
  await main();
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  cleanUp();
}

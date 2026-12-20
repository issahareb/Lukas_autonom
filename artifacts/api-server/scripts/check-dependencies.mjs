// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Report the complete dependency graph and the graph npm includes with
// --omit=dev. Transitive packages can occur in either or both graphs.
// CI treats an unavailable report as an error. Strict mode also blocks
// moderate findings, including packages with a local exception.
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const file = new URL("../bench/exceptions.json", import.meta.url);
const exceptions = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).paket : {};
const strict = process.argv.includes("--strict");
const levels = ["info", "low", "moderate", "high", "critical"];

function audit(scope, flags) {
  const cmd = process.platform === "win32" ? "npm.cmd" : "npm";
  const { status, stdout, error } = spawnSync(cmd, ["audit", "--json", ...flags], {
    cwd: root, encoding: "utf8", timeout: 120000, maxBuffer: 8 * 1024 * 1024,
  });
  // npm uses 1 for both findings and transport errors. Check the per-package
  // severities against the totals so malformed entries cannot pass silently.
  let report;
  try { report = JSON.parse(stdout); } catch { /* handled below */ }
  const counts = report?.metadata?.vulnerabilities;
  const findings = report?.vulnerabilities;
  const valid = findings !== null && typeof findings === "object" && !Array.isArray(findings);
  const entries = valid ? Object.entries(findings) : [];
  if (error || ![0, 1].includes(status) || report?.error || !valid ||
      counts?.total !== entries.length || (status !== 0 && entries.length === 0) ||
      entries.some(([, item]) => !levels.includes(item?.severity)) ||
      levels.some(level => counts[level] !== entries.filter(([, item]) => item.severity === level).length)) {
    console.error(`npm audit for ${scope} is unavailable or incomplete. Dependency status is unknown.`);
    process.exit(process.env.CI || strict ? 1 : 0);
  }
  console.log(`${scope} dependencies — ` + levels.map(level => counts[level] + " " + level).join(", "));
  return new Map(entries);
}

const all = audit("All", []);
const runtime = audit("Runtime", ["--omit=dev"]);
let failed = false;
for (const name of new Set([...all.keys(), ...runtime.keys()])) {
  const severity = levels[Math.max(
    levels.indexOf(all.get(name)?.severity),
    levels.indexOf(runtime.get(name)?.severity),
  )];
  if (!["high", "critical"].includes(severity) && !(strict && severity === "moderate")) continue;
  const exception = Object.hasOwn(exceptions, name) ? exceptions[name] : null;
  if (!strict && exception?.grund && exception?.datum) {
    console.log(`Recorded exception for ${name} (${severity}) — ${exception.grund} (${exception.datum})`);
    continue;
  }
  failed = true;
  console.error(`${severity} — ${name} (${runtime.has(name) ? "in runtime graph" : "development graph only"})`);
}
if (failed) process.exit(1);
console.log("Dependency audit passed at the configured severity threshold.");

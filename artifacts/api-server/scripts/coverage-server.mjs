// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Test server coverage, measured instead of generated. Runs the same check chain as `npm run
 * typecheck` (without tsc), with V8 coverage and the preloader Coverage-preload.mjs, and returns the
 * result to artifacts/api-server/src via the source maps. Files that do not load any check, count
 * with 0% (-- all): a number that conceals untested would be worthless. Writes
 * bench/results/coverage server.json and checks a lower limit (ratchet as with check-openapi:
 * decreases the cover, it becomes red). DB-protected tests run only with ADMIN_DATABASE_URL.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, rmSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tmpdir } from "node:os";

const here = dirname(fileURLToPath(import.meta.url));
const server = join(here, "..");
const root = join(server, "../..");

// Lower limits in percent. Just raise, never lower without a welcome in the commit.
const AT_LEAST = { lines: Number(process.env.ABDECKUNG_MIN_ZEILEN ?? 70) };

const work = mkdtempSync(join(tmpdir(), "lukas-abdeckung-"));
const raw = join(work, "v8");
const storage = join(work, "buendel");
mkdirSync(raw); mkdirSync(storage);

// Include the same offline group run by typecheck. The coverage runner
// spawns node entries directly and otherwise skips nested npm scripts.
const scripts = JSON.parse(readFileSync(join(server, "package.json"), "utf8")).scripts;
const chain = scripts.typecheck.split("&&")
  .flatMap((s) => s.trim() === "npm run test:offline-core" ? scripts["test:offline-core"].split("&&") : [s])
  .flatMap((s) => s.trim() === "npm run test:workspace" ? scripts["test:workspace"].split("&&") : [s])
  .map((s) => s.trim())
  .filter((s) => s.startsWith("node ") && !s.startsWith("node --check"));

const env = {
  ...process.env,
  NODE_V8_COVERAGE: raw,
  LUKAS_ABDECKUNG_ABLAGE: storage,
  NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import ${pathToFileURL(join(here, "coverage-preload.mjs")).href}`.trim(),
};
const additional = process.env.ADMIN_DATABASE_URL ? [
  "node scripts/check-skill-learning-sql.mjs",
  "node scripts/check-instance-bus-sql.mjs",
  "node scripts/check-setup-sql.mjs",
  "node scripts/check-daily-report-sql.mjs",
  "node bench/memory-eval-sql.mjs",
] : [];

let failed = [];
for (const command of [...chain, ...additional]) {
  const cwd = command.includes("gedaechtnis-eval") || command.includes("-sql.mjs") ? root : server;
  // Package scripts use simple Node invocations. Pass the flags as arguments,
  // never as part of the filename, and do not route commands through a shell.
  const args = command.trim().split(/\s+/).slice(1);
  const entry = args.findIndex(arg => arg.endsWith(".mjs"));
  if (entry === -1 || args.some(arg => !/^[a-zA-Z0-9._/-]+$/.test(arg))) {
    throw Error("Unsupported Node coverage command: " + command);
  }
  if (cwd === root) args[entry] = join("artifacts/api-server", args[entry]);
  const r = spawnSync(process.execPath, args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (r.status !== 0) {
    failed.push(command);
    // Without output, a failure cannot be diagnosed here.
    const off = `${r.stdout ?? ""}\n${r.stderr ?? ""}`.trim().split("\n").slice(-25).join("\n");
    console.error(`--- ${command} (Status ${r.status}) ---\n${off}`);
  }
}

// V8 knows the disposable paths; the copies are in the storage.
const assignment = new Map();
const zf = join(storage, "zuordnung.jsonl");
if (existsSync(zf)) for (const z of readFileSync(zf, "utf8").trim().split("\n")) {
  const { von: sourceValue, nach: after } = JSON.parse(z);
  assignment.set(pathToFileURL(sourceValue).href, pathToFileURL(after).href);
}
for (const file of readdirSync(raw)) {
  const p = join(raw, file);
  const data = JSON.parse(readFileSync(p, "utf8"));
  data.result = data.result
    .map((s) => ({ ...s, url: assignment.get(s.url.split("?")[0]) ?? s.url }))
    .filter((s) => s.url.startsWith("file://") && (s.url.includes(storage) || s.url.includes("/artifacts/api-server/src/") || s.url.includes("/lib/lukas-core/src/")));
  writeFileSync(p, JSON.stringify(data));
}

const report = join(work, "bericht");
// Without --include: c8 otherwise filters before the calculation and discards the bumps, because
// they are not below src/.
const c8 = spawnSync("npx", ["c8", "report",
  "--temp-directory", raw, "--reports-dir", report, "--reporter", "json-summary",
  "--all", "--src", "src", "--src", "../../lib/lukas-core/src", "--exclude", "**/*.d.ts",
  "--exclude-after-remap", "--allowExternal"], { cwd: server, encoding: "utf8" });
if (c8.status !== 0) { console.error(c8.stderr); process.exit(1); }

// It counts what the personal Lukas explains: his src and the common core he brings since
// lib/lukas-core.
const sources = join(server, "src") + "/";
const core = join(server, "../../lib/lukas-core/src") + "/";
const rawSum = JSON.parse(readFileSync(join(report, "coverage-summary.json"), "utf8"));
const entriesValue = Object.entries(rawSum).filter(([k]) => (k.startsWith(sources) || k.startsWith(core)) && !k.endsWith(".d.ts"));
const sum = { total: {} };
for (const art of ["lines", "statements", "functions", "branches"]) {
  const total = entriesValue.reduce((n, [, w]) => n + w[art].total, 0);
  const covered = entriesValue.reduce((n, [, w]) => n + w[art].covered, 0);
  sum.total[art] = { total, covered, pct: total ? +(100 * covered / total).toFixed(2) : 0 };
}
const pro = entriesValue.map(([file, w]) => ({ datei: file.startsWith(core) ? "kern/" + file.slice(core.length) : file.slice(sources.length), zeilen: w.lines.pct, gesamt: w.lines.total }));
const resultValue = {
  datum: new Date().toISOString().slice(0, 10),
  pruefungen: chain.length + additional.length,
  fehlgeschlagen: failed,
  gesamt: Object.fromEntries(["lines", "statements", "functions", "branches"].map((k) => [k, sum.total[k].pct])),
  dateien: pro.length,
  ohneAbdeckung: pro.filter((d) => d.zeilen === 0).length,
  groessteLuecken: pro.filter((d) => d.gesamt > 150).sort((a, b) => a.zeilen - b.zeilen).slice(0, 15),
};
mkdirSync(join(server, "bench/results"), { recursive: true });
writeFileSync(join(server, "bench/results/coverage-server.json"), JSON.stringify(resultValue, null, 2) + "\n");
rmSync(work, { recursive: true, force: true });

console.log(`Server-Abdeckung: ${resultValue.gesamt.lines} % Zeilen, ${resultValue.gesamt.functions} % Funktionen, ` +
  `${resultValue.dateien} Dateien, davon ${resultValue.ohneAbdeckung} ohne jede Pruefung.`);
if (failed.length) { console.error("FAILURE — Tests failed:", failed.join(", ")); process.exit(1); }
if (resultValue.gesamt.lines < AT_LEAST.lines) {
  console.error(`FEHLER — Zeilenabdeckung ${resultValue.gesamt.lines} % unter der Untergrenze ${AT_LEAST.lines} %.`);
  process.exit(1);
}

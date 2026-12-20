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

const hier = dirname(fileURLToPath(import.meta.url));
const server = join(hier, "..");
const wurzel = join(server, "../..");

// Lower limits in percent. Just raise, never lower without a welcome in the commit.
const MINDESTENS = { lines: Number(process.env.ABDECKUNG_MIN_ZEILEN ?? 70) };

const arbeit = mkdtempSync(join(tmpdir(), "lukas-abdeckung-"));
const roh = join(arbeit, "v8");
const ablage = join(arbeit, "buendel");
mkdirSync(roh); mkdirSync(ablage);

// Include the same offline group run by typecheck. The coverage runner
// spawns node entries directly and otherwise skips nested npm scripts.
const scripts = JSON.parse(readFileSync(join(server, "package.json"), "utf8")).scripts;
const kette = scripts.typecheck.split("&&")
  .flatMap((s) => s.trim() === "npm run test:offline-core" ? scripts["test:offline-core"].split("&&") : [s])
  .map((s) => s.trim())
  .filter((s) => s.startsWith("node ") && !s.startsWith("node --check"));

const env = {
  ...process.env,
  NODE_V8_COVERAGE: roh,
  LUKAS_ABDECKUNG_ABLAGE: ablage,
  NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import ${pathToFileURL(join(hier, "abdeckung-preload.mjs")).href}`.trim(),
};
const zusatz = process.env.ADMIN_DATABASE_URL ? [
  "node scripts/check-skill-lernen-sql.mjs",
  "node scripts/check-instanz-bus-sql.mjs",
  "node scripts/check-einrichtung-sql.mjs",
  "node scripts/check-tagesbericht-sql.mjs",
  "node bench/gedaechtnis-eval-sql.mjs",
] : [];

let fehlgeschlagen = [];
for (const befehl of [...kette, ...zusatz]) {
  const cwd = befehl.includes("gedaechtnis-eval") || befehl.includes("-sql.mjs") ? wurzel : server;
  const pfad = befehl.replace(/^node /, "");
  const r = spawnSync("node", [cwd === wurzel ? join("artifacts/api-server", pfad) : pfad], { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (r.status !== 0) {
    fehlgeschlagen.push(befehl);
    // Without output, a failure cannot be diagnosed here.
    const aus = `${r.stdout ?? ""}\n${r.stderr ?? ""}`.trim().split("\n").slice(-25).join("\n");
    console.error(`--- ${befehl} (Status ${r.status}) ---\n${aus}`);
  }
}

// V8 knows the disposable paths; the copies are in the storage.
const zuordnung = new Map();
const zf = join(ablage, "zuordnung.jsonl");
if (existsSync(zf)) for (const z of readFileSync(zf, "utf8").trim().split("\n")) {
  const { von, nach } = JSON.parse(z);
  zuordnung.set(pathToFileURL(von).href, pathToFileURL(nach).href);
}
for (const datei of readdirSync(roh)) {
  const p = join(roh, datei);
  const daten = JSON.parse(readFileSync(p, "utf8"));
  daten.result = daten.result
    .map((s) => ({ ...s, url: zuordnung.get(s.url.split("?")[0]) ?? s.url }))
    .filter((s) => s.url.startsWith("file://") && (s.url.includes(ablage) || s.url.includes("/artifacts/api-server/src/") || s.url.includes("/lib/lukas-core/src/")));
  writeFileSync(p, JSON.stringify(daten));
}

const bericht = join(arbeit, "bericht");
// Without --include: c8 otherwise filters before the calculation and discards the bumps, because
// they are not below src/.
const c8 = spawnSync("npx", ["c8", "report",
  "--temp-directory", roh, "--reports-dir", bericht, "--reporter", "json-summary",
  "--all", "--src", "src", "--src", "../../lib/lukas-core/src", "--exclude", "**/*.d.ts",
  "--exclude-after-remap", "--allowExternal"], { cwd: server, encoding: "utf8" });
if (c8.status !== 0) { console.error(c8.stderr); process.exit(1); }

// It counts what the personal Luke explains: his src and the common core he brings since
// lib/lukas-core.
const quellen = join(server, "src") + "/";
const kern = join(server, "../../lib/lukas-core/src") + "/";
const roheSumme = JSON.parse(readFileSync(join(bericht, "coverage-summary.json"), "utf8"));
const eintraege = Object.entries(roheSumme).filter(([k]) => (k.startsWith(quellen) || k.startsWith(kern)) && !k.endsWith(".d.ts"));
const summe = { total: {} };
for (const art of ["lines", "statements", "functions", "branches"]) {
  const total = eintraege.reduce((n, [, w]) => n + w[art].total, 0);
  const covered = eintraege.reduce((n, [, w]) => n + w[art].covered, 0);
  summe.total[art] = { total, covered, pct: total ? +(100 * covered / total).toFixed(2) : 0 };
}
const pro = eintraege.map(([datei, w]) => ({ datei: datei.startsWith(kern) ? "kern/" + datei.slice(kern.length) : datei.slice(quellen.length), zeilen: w.lines.pct, gesamt: w.lines.total }));
const ergebnis = {
  datum: new Date().toISOString().slice(0, 10),
  pruefungen: kette.length + zusatz.length,
  fehlgeschlagen,
  gesamt: Object.fromEntries(["lines", "statements", "functions", "branches"].map((k) => [k, summe.total[k].pct])),
  dateien: pro.length,
  ohneAbdeckung: pro.filter((d) => d.zeilen === 0).length,
  groessteLuecken: pro.filter((d) => d.gesamt > 150).sort((a, b) => a.zeilen - b.zeilen).slice(0, 15),
};
mkdirSync(join(server, "bench/results"), { recursive: true });
writeFileSync(join(server, "bench/results/abdeckung-server.json"), JSON.stringify(ergebnis, null, 2) + "\n");
rmSync(arbeit, { recursive: true, force: true });

console.log(`Server-Abdeckung: ${ergebnis.gesamt.lines} % Zeilen, ${ergebnis.gesamt.functions} % Funktionen, ` +
  `${ergebnis.dateien} Dateien, davon ${ergebnis.ohneAbdeckung} ohne jede Pruefung.`);
if (fehlgeschlagen.length) { console.error("FAILURE — Tests failed:", fehlgeschlagen.join(", ")); process.exit(1); }
if (ergebnis.gesamt.lines < MINDESTENS.lines) {
  console.error(`FEHLER — Zeilenabdeckung ${ergebnis.gesamt.lines} % unter der Untergrenze ${MINDESTENS.lines} %.`);
  process.exit(1);
}

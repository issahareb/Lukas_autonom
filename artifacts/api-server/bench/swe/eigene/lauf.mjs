// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Eigene SWE-Aufgaben ausfuehren.
 *
 *   node bench/swe/eigene/lauf.mjs --pruefen         Tests validieren (Original scheitert, Referenz besteht)
 *   node bench/swe/eigene/lauf.mjs [--nur id,id]     Lukas loest die Aufgaben (braucht ein Modell)
 *
 * Je Aufgabe: Container ohne Netz, Repository mit Git-Basis, Lukas-Coder
 * (bench/swe/dist/lukas-coder.mjs), danach versteckte Tests hinein und
 * bewerten. Ergebnis: bench/swe/eigene/ergebnis.md + ergebnis.json.
 */
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { AUFGABEN } from "./aufgaben.mjs";
import { LOESUNGEN } from "./loesungen.mjs";

const hier = dirname(fileURLToPath(import.meta.url));
const image = process.env.LUKAS_AUFGABEN_IMAGE ?? "lukas-aufgabe:py";
const coder = join(hier, "../dist/lukas-coder.mjs");
const arg = (n) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] ?? "" : undefined; };
const nur = arg("nur")?.split(",").filter(Boolean);
const aufgaben = AUFGABEN.filter((a) => !nur || nur.includes(a.id));
const dk = (...a) => execFileSync("docker", a, { encoding: "utf8", maxBuffer: 64 << 20 });

function schreibe(name, dateien) {
  for (const [pfad, inhalt] of Object.entries(dateien)) {
    const p = spawnSync("docker", ["exec", "-i", name, "bash", "-c", `mkdir -p "$(dirname /testbed/${pfad})" && cat > /testbed/${pfad}`], { input: inhalt });
    if (p.status !== 0) throw new Error(`schreiben ${pfad}: ${p.stderr}`);
  }
}

function container(a) {
  const name = `lukas-eigen-${a.id}-${process.pid}`;
  spawnSync("docker", ["rm", "-f", name]);
  dk("run", "-d", "--name", name, "--network", "none", "--memory", "2g", image, "sleep", "infinity");
  dk("exec", name, "mkdir", "-p", "/testbed");
  schreibe(name, a.dateien);
  dk("exec", "-w", "/testbed", name, "bash", "-c", "git init -q && git add -A && git -c user.email=b@b -c user.name=b commit -qm base");
  return name;
}

function bewerte(name, a) {
  schreibe(name, a.versteckt);
  const r = spawnSync("docker", ["exec", "-w", "/testbed", name, "python", "-m", "pytest", "-q", "-p", "no:cacheprovider", "tests/"], { encoding: "utf8" });
  const zeile = (r.stdout.match(/(\d+ (?:passed|failed)[^\n]*)\s*$/m) ?? [])[1] ?? r.stdout.slice(-200);
  return { ok: r.status === 0, zeile: zeile.trim() };
}

if (process.argv.includes("--pruefen")) {
  let fehler = 0;
  for (const a of aufgaben) {
    const name = container(a);
    try {
      const vorher = bewerte(name, a);
      dk("exec", "-w", "/testbed", name, "bash", "-c", "git checkout -q -- . && git clean -qfd");
      schreibe(name, LOESUNGEN[a.id]);
      const nachher = bewerte(name, a);
      const gut = !vorher.ok && nachher.ok;
      if (!gut) fehler++;
      console.log(`${gut ? "OK  " : "FEHL"} ${a.id}: Original → ${vorher.zeile} | Referenz → ${nachher.zeile}`);
    } finally { spawnSync("docker", ["rm", "-f", name]); }
  }
  if (fehler) process.exit(1);
  console.log(`OK — ${aufgaben.length} Aufgaben: versteckte Tests scheitern am Original und bestehen mit Referenz.`);
  process.exit(0);
}

if (!existsSync(coder)) { console.error(`fehlt: ${coder} — erst node bench/swe/build-coder.mjs`); process.exit(2); }
const ergebnisse = [];
for (const a of aufgaben) {
  const name = container(a);
  const tmp = mkdtempSync(join(tmpdir(), `lukas-${a.id}-`));
  const prompt = join(tmp, "prompt.txt");
  writeFileSync(prompt, `The code repository is at /testbed.\n\nConstraints:\n- Do NOT use the network.\n- Do NOT modify any test files.\n\n<issue_description>\n${a.issue}\n</issue_description>\n\nResolve the issue.`);
  const start = Date.now();
  try {
    const r = await new Promise((resolve) => {
      const p = spawn("node", [coder, "--container", name, "--prompt-file", prompt, "--out", join(tmp, "out"), "--timeout", process.env.LUKAS_AUFGABE_TIMEOUT ?? "900", "--max-turns", "60"], { env: process.env });
      let out = "", err = "";
      p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (err += d));
      p.on("close", (code) => resolve({ code, out, err }));
    });
    const zeile = r.out.split("\n").find((l) => l.startsWith("[LUKAS RESULT] "));
    const lauf = zeile ? JSON.parse(zeile.slice(15)) : { finish: "crash", turns: 0, usage: {} };
    const patch = dk("exec", "-w", "/testbed", name, "git", "diff");
    const testsAngefasst = /^diff --git a\/tests\//m.test(patch);
    const bewertung = bewerte(name, a);
    const e = { id: a.id, schwierigkeit: a.schwierigkeit, geloest: bewertung.ok && !testsAngefasst, tests: bewertung.zeile, testsAngefasst, finish: lauf.finish, runden: lauf.turns, usage: lauf.usage, sekunden: Math.round((Date.now() - start) / 1000), patchZeilen: patch.split("\n").filter((l) => /^[+-][^+-]/.test(l)).length, protokoll: join(tmp, "out", "transcript.jsonl"), fehler: r.code ? r.err.slice(-500) : undefined };
    ergebnisse.push(e);
    console.log(`${e.geloest ? "GELÖST " : "OFFEN  "} ${a.id} (${a.schwierigkeit}): ${e.tests}; ${e.runden} Runden, ${e.sekunden}s, finish=${e.finish}, Tokens ${JSON.stringify(e.usage)}`);
  } finally { spawnSync("docker", ["rm", "-f", name]); }
}
const geloest = ergebnisse.filter((e) => e.geloest).length;
const summe = (k) => ergebnisse.reduce((s, e) => s + (e.usage?.[k] ?? 0), 0);
const md = [`# Eigene SWE-Aufgaben — Lukas`, ``, `Modell: \`${process.env.LUKAS_MODEL_CODE ?? "Standard (code-Profil)"}\` · ${new Date().toISOString()}`, ``,
  `**Gelöst: ${geloest} / ${ergebnisse.length}** · Tokens: ${summe("input")} Eingang (frisch), ${summe("cacheRead")} aus Cache, ${summe("output")} Ausgabe`, ``,
  `| Aufgabe | Schwierigkeit | Ergebnis | Versteckte Tests | Runden | Zeit | finish |`, `|---|---|---|---|--:|--:|---|`,
  ...ergebnisse.map((e) => `| ${e.id} | ${e.schwierigkeit} | ${e.geloest ? "✅" : "❌"} | ${e.tests}${e.testsAngefasst ? " (Tests verändert!)" : ""} | ${e.runden} | ${e.sekunden}s | ${e.finish} |`)].join("\n");
writeFileSync(join(hier, "ergebnis.md"), md + "\n");
writeFileSync(join(hier, "ergebnis.json"), JSON.stringify(ergebnisse, null, 2));
console.log(`\n${md}`);

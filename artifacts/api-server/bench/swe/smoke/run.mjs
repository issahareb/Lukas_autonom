// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// --check runs only the fixture checks. Running the agent requires --live.
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { selectTasks } from "./options.mjs";
import { TASKS } from "./tasks.mjs";
import { SOLUTIONS } from "./solutions.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const image = process.env.LUKAS_TASK_IMAGE ?? process.env.LUKAS_AUFGABEN_IMAGE ?? "lukas-aufgabe:py";
const coder = join(here, "../dist/lukas-coder.mjs");
const { check, tasks } = selectTasks(process.argv.slice(2), TASKS);
const dk = (...a) => execFileSync("docker", a, { encoding: "utf8", maxBuffer: 64 << 20 });

function writeFiles(name, files) {
  for (const [path, content] of Object.entries(files)) {
    const p = spawnSync("docker", ["exec", "-i", name, "bash", "-c", `mkdir -p "$(dirname /testbed/${path})" && cat > /testbed/${path}`], { input: content });
    if (p.status !== 0) throw new Error(`write ${path}: ${p.stderr}`);
  }
}

function container(a) {
  const name = `lukas-task-${a.id}-${process.pid}`;
  spawnSync("docker", ["rm", "-f", name]);
  dk("run", "-d", "--name", name, "--network", "none", "--memory", "2g", image, "sleep", "infinity");
  dk("exec", name, "mkdir", "-p", "/testbed");
  writeFiles(name, a.files);
  dk("exec", "-w", "/testbed", name, "bash", "-c", "git init -q && git add -A && git -c user.email=b@b -c user.name=b commit -qm base");
  return name;
}

function evaluate(name, a) {
  writeFiles(name, a.hidden);
  const r = spawnSync("docker", ["exec", "-w", "/testbed", name, "python", "-m", "pytest", "-q", "-p", "no:cacheprovider", "tests/"], { encoding: "utf8" });
  const summary = (r.stdout.match(/(\d+ (?:passed|failed)[^\n]*)\s*$/m) ?? [])[1] ?? r.stdout.slice(-200);
  return { ok: r.status === 0, summary: summary.trim() };
}

if (check) {
  let errors = 0;
  for (const a of tasks) {
    const name = container(a);
    try {
      const before = evaluate(name, a);
      dk("exec", "-w", "/testbed", name, "bash", "-c", "git checkout -q -- . && git clean -qfd");
      writeFiles(name, SOLUTIONS[a.id]);
      const after = evaluate(name, a);
      const valid = !before.ok && after.ok;
      if (!valid) errors++;
      console.log(`${valid ? "OK  " : "FAIL"} ${a.id}: Original → ${before.summary} | Reference → ${after.summary}`);
    } finally { spawnSync("docker", ["rm", "-f", name]); }
  }
  if (errors) process.exit(1);
  console.log(`OK — ${tasks.length} tasks: hidden tests fail on the original and pass on the reference.`);
  process.exit(0);
}

if (!existsSync(coder)) { console.error(`Missing: ${coder} — run node bench/swe/build-coder.mjs`); process.exit(2); }
const results = [];
for (const a of tasks) {
  const name = container(a);
  const tmp = mkdtempSync(join(tmpdir(), `lukas-${a.id}-`));
  const prompt = join(tmp, "prompt.txt");
  writeFileSync(prompt, `The code repository is at /testbed.\n\nConstraints:\n- Do NOT use the network.\n- Do NOT modify any test files.\n\n<issue_description>\n${a.issue}\n</issue_description>\n\nResolve the issue.`);
  const start = Date.now();
  try {
    const r = await new Promise((resolve) => {
      const p = spawn("node", [coder, "--container", name, "--prompt-file", prompt, "--out", join(tmp, "out"), "--timeout", process.env.LUKAS_TASK_TIMEOUT ?? process.env.LUKAS_AUFGABE_TIMEOUT ?? "900", "--max-turns", "60"], { env: process.env });
      let out = "", err = "";
      p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (err += d));
      p.on("close", (code) => resolve({ code, out, err }));
    });
    const summary = r.out.split("\n").find((l) => l.startsWith("[LUKAS RESULT] "));
    const run = summary ? JSON.parse(summary.slice(15)) : { finish: "crash", turns: 0, usage: {} };
    const patch = dk("exec", "-w", "/testbed", name, "git", "diff");
    const testsChanged = /^diff --git a\/tests\//m.test(patch);
    const evaluation = evaluate(name, a);
    const e = { id: a.id, difficulty: a.difficulty, solved: evaluation.ok && !testsChanged, tests: evaluation.summary, testsChanged, finish: run.finish, turns: run.turns, usage: run.usage, seconds: Math.round((Date.now() - start) / 1000), patchLines: patch.split("\n").filter((l) => /^[+-][^+-]/.test(l)).length, transcript: join(tmp, "out", "transcript.jsonl"), errors: r.code ? r.err.slice(-500) : undefined };
    results.push(e);
    console.log(`${e.solved ? "SOLVED " : "OPEN  "} ${a.id} (${a.difficulty}): ${e.tests}; ${e.turns} turns, ${e.seconds}s, finish=${e.finish}, Tokens ${JSON.stringify(e.usage)}`);
  } finally { spawnSync("docker", ["rm", "-f", name]); }
}
const solved = results.filter((e) => e.solved).length;
const sum = (k) => results.reduce((s, e) => s + (e.usage?.[k] ?? 0), 0);
const md = [`# Lukas SWE smoke tests`, ``, `Model: \`${process.env.LUKAS_MODEL_CODE ?? "default code profile"}\` · ${new Date().toISOString()}`, ``,
  `**Solved: ${solved} / ${results.length}** · Tokens: ${sum("input")} uncached input, ${sum("cacheRead")} cached input, ${sum("output")} output`, ``,
  `| Task | Difficulty | Result | Hidden tests | Turns | Time | Finish |`, `|---|---|---|---|--:|--:|---|`,
  ...results.map((e) => `| ${e.id} | ${e.difficulty} | ${e.solved ? "✅" : "❌"} | ${e.tests}${e.testsChanged ? " (tests changed!)" : ""} | ${e.turns} | ${e.seconds}s | ${e.finish} |`)].join("\n");
writeFileSync(join(here, "result.md"), md + "\n");
writeFileSync(join(here, "result.json"), JSON.stringify(results, null, 2));
console.log(`\n${md}`);

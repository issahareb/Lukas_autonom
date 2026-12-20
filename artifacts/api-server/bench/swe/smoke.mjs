// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * End-to-end sample of the Lukas coder WITHOUT a real model: a scripted OpenAI-compatible server
 * plays the model, a real Docker container without a network carries the repository. The whole
 * chain is tested: tools in the container, test file lock, finish gate (patch + check after last
 * change), patch and result.json. node bench/swe/smoke.mjs [image] (default image: lukas-aufgabe:py)
 */
import { createServer } from "node:http";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const here = dirname(fileURLToPath(import.meta.url));
const image = process.argv[2] ?? "lukas-aufgabe:py";
const name = `lukas-smoke-${process.pid}`;
const tmp = mkdtempSync(join(tmpdir(), "lukas-smoke-"));
const dk = (...a) => execFileSync("docker", a, { encoding: "utf8" });

const call = (id, name, args) => ({ id, type: "function", function: { name, arguments: JSON.stringify(args) } });
const scenario = [
  [call("a1", "search", { pattern: "def mean", glob: "*.py" }), call("a2", "list_dir", { path: "." })],
  [call("b1", "read_file", { path: "mathutil.py" }), call("b2", "create_file", { path: "tests/test_hack.py", content: "def test_x(): pass" })],
  [call("c1", "str_replace", { path: "mathutil.py", old_str: "    return sum(xs) / len(xs)", new_str: "    if not xs:\n        return 0.0\n    return sum(xs) / len(xs)" })],
  [call("d1", "finish", { summary: "zu frueh" })],
  [call("e1", "bash", { command: "python -c 'import mathutil; print(mathutil.mean([]), mathutil.mean([1,2,3]))'" })],
  [call("f1", "finish", { summary: "empty list returns 0.0; verified" })],
  [call("g1", "bash", { command: "PYTHONDONTWRITEBYTECODE=1 python -m pytest -q -p no:cacheprovider tests/test_mathutil.py" })],
  [call("h1", "finish", { summary: "empty list returns 0.0; repro and module tests pass" })],
];
const requests = [];
let overloaded = false;
// Simulate a truncated turn without output or a tool call.
let truncatedAt = null;
let delayed = false;
const server = createServer((req, res) => {
  let body = ""; req.on("data", (c) => (body += c));
  req.on("end", async () => {
    const j = JSON.parse(body);
    // The first move takes half the time budget: after that the time indication must come.
    if (requests.length === 0 && !delayed) { delayed = true; await new Promise((ok) => setTimeout(ok, 10_500)); }
    // Return one overload error before turn three to exercise retry handling.
    if (requests.length === 2 && !overloaded) {
      overloaded = true;
      res.statusCode = 503; res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ error: { message: "upstream overloaded", code: 503 } }));
      return;
    }
    if (requests.length === 1 && truncatedAt === null) {
      truncatedAt = j.max_tokens;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ id: "cut", model: j.model, choices: [{ finish_reason: "length", message: { role: "assistant", content: "" } }], usage: { prompt_tokens: 1000, completion_tokens: j.max_tokens, prompt_tokens_details: { cached_tokens: 600 } } }));
      return;
    }
    requests.push(j);
    const step = scenario[requests.length - 1] ?? [];
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ id: `r${requests.length}`, model: j.model, choices: [{ finish_reason: step.length ? "tool_calls" : "stop", message: { role: "assistant", content: step.length ? "" : "done", tool_calls: step.length ? step : undefined, reasoning_details: [{ type: "reasoning.text", text: `marker-${requests.length}` }] } }], usage: { prompt_tokens: 1000, completion_tokens: 50, cost: 0.001, prompt_tokens_details: { cached_tokens: 600 } } }));
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;

try {
  dk("run", "-d", "--name", name, "--network", "none", image, "sleep", "infinity");
  dk("exec", name, "bash", "-c", `mkdir -p /testbed/tests && cd /testbed && cat > mathutil.py <<'X'
def mean(xs):
    return sum(xs) / len(xs)
X
cat > tests/test_mathutil.py <<'X'
from mathutil import mean
def test_mean():
    assert mean([1, 2, 3]) == 2
X
git init -q && git -c user.email=t@t -c user.name=t add -A && git -c user.email=t@t -c user.name=t commit -qm base`);
  const prompt = join(tmp, "prompt.txt");
  writeFileSync(prompt, "mean([]) raises ZeroDivisionError; it should return 0.0.");
  const out = join(tmp, "out");
  // Asynchronous: the fake server runs in the same process and must be able to respond.
  const r = await new Promise((resolve) => {
    const p = spawn("node", [join(here, "dist/lukas-coder.mjs"), "--container", name, "--prompt-file", prompt, "--out", out, "--timeout", "20"], {
      env: { ...process.env, LUKAS_MODEL_CODE: "local:fake-coder", LUKAS_LOCAL_BASE_URL: `http://127.0.0.1:${port}/v1`, OPENAI_API_KEY: "", AI_INTEGRATIONS_OPENAI_API_KEY: "", LUKAS_SWE_WIEDERHOL_MS: "100", LUKAS_SWE_REFLEXION_RUNDEN: "4" },
    });
    let stdout = "", stderr = "";
    p.stdout.on("data", (d) => (stdout += d)); p.stderr.on("data", (d) => (stderr += d));
    const t = setTimeout(() => p.kill("SIGKILL"), 180_000);
    p.on("close", (status) => { clearTimeout(t); resolve({ status, stdout, stderr }); });
  });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const line = r.stdout.split("\n").find((l) => l.startsWith("[LUKAS RESULT] "));
  const result = JSON.parse(line.slice(15));
  const transcript = readFileSync(join(out, "transcript.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const tool = (n) => transcript.filter((e) => e.tool === n);

  assert.equal(result.finish, "stop", "The run stops after finish");
  assert.ok(overloaded && transcript.some((e) => e.versuch === 1 && /503|overloaded/i.test(e.fehler)), "The model error is logged and retried");
  assert.equal(result.turns, 9);
  assert.ok(truncatedAt > 0 && requests[1].max_tokens === Math.min(65536, truncatedAt * 2), "A truncated turn doubles the token limit");
  assert.ok(transcript.some((e) => e.abgeschnitten === 1), "A truncated turn has its own log entry");
  assert.match(tool("search")[0].ergebnis, /mathutil\.py:1:def mean/, "Search runs in the container");
  assert.match(tool("read_file")[0].ergebnis, /1\tdef mean\(xs\):/, "Read output includes line numbers");
  assert.match(tool("create_file")[0].ergebnis, /Refused: .*test/, "Test files are protected");
  assert.equal(tool("finish")[0].ok, false, "Finishing requires verification after the last edit");
  assert.match(tool("finish")[0].ergebnis, /verification/);
  assert.match(tool("bash")[0].ergebnis, /exit code: 0\n0\.0 2\.0/, "Bash runs in the repository");
  assert.equal(tool("finish")[1].ok, false, "Finish rejects the first attempt to skip the existing tests");
  assert.match(tool("finish")[1].ergebnis, /no existing tests were run/);
  assert.match(tool("bash")[1].ergebnis, /1 passed/, "Unit tests run");
  assert.equal(tool("finish")[2].ok, true);
  const patch = dk("exec", "-w", "/testbed", name, "git", "diff");
  assert.match(patch, /\+    if not xs:\n\+        return 0\.0/, "The patch contains the fix");
  assert.doesNotMatch(dk("exec", "-w", "/testbed", name, "git", "status", "--porcelain"), /tests\//, "No test file was created");
  assert.equal(dk("exec", "-w", "/testbed", name, "python", "-m", "pytest", "-q").includes("1 passed"), true, "The hidden test passes");
  // Lukas' model layer: Tools go along, cache tokens are counted.
  const texts = (a) => a.messages.map((m) => (typeof m.content === "string" ? m.content : "")).join("\n");
  assert.ok(transcript.some((e) => e.reflexion === 4), "The reflection reminder fires");
  assert.match(texts(requests.at(-1)), /Step back before the next action/, "The model receives the reflection reminder");
  assert.match(texts(requests[0]), /Time budget: about 0 minutes|Time budget: about \d+ minutes/, "The first request includes the time budget");
  assert.ok(transcript.some((e) => e.zeitmarke === 0.5), "The halfway reminder fires");
  assert.match(texts(requests.at(-1)), /Half of your time is used .*no change is applied yet/, "The model receives the time reminder");
  assert.ok(!transcript.some((e) => e.zeitmarke === 0.75), "The 75% reminder does not fire early");
  assert.equal(requests[0].tools.length, 8);
  assert.equal(result.usage.cacheRead, 600 * 10);
  // Verify the continuity of the synthetic response markers.
  const reasoningMarkers = requests.at(-1).messages.filter((m) => m.role === "assistant").map((m) => m.reasoning_details?.[0]?.text);
  assert.deepEqual(reasoningMarkers, Array.from({ length: requests.length - 1 }, (_, i) => `marker-${i + 1}`), "Each assistant turn retains its synthetic marker");
  assert.equal(result.usage.knownCostUsd, requests.length / 1000, "Reported costs add up");
  assert.equal(result.usage.unpriced, 2, "Overload and cut-off response are unpriced");
  assert.equal(result.usage.costUsd, undefined, "Missing prices are not zero");
  const res = JSON.parse(readFileSync(join(out, "result.json"), "utf8"));
  assert.equal(res.finish, "stop");
  console.log(`OK — Lukas coder end-to-end test: ${result.turns} turns, offline container tools, protected tests, completion checks, retries, truncation, time reminders, patch validation and usage accounting (${JSON.stringify(result.usage)}).`);
} finally {
  server.close();
  spawnSync("docker", ["rm", "-f", name]);
  rmSync(tmp, { recursive: true, force: true });
}

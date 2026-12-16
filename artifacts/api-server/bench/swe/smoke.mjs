// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Ende-zu-Ende-Probe des Lukas-Coders OHNE echtes Modell:
 * ein geskripteter OpenAI-kompatibler Server spielt das Modell, ein echter
 * Docker-Container ohne Netz traegt das Repository. Geprueft wird die ganze
 * Kette: Werkzeuge im Container, Testdatei-Sperre, finish-Tor (Patch +
 * Pruefung nach letzter Aenderung), Patch und result.json.
 *
 *   node bench/swe/smoke.mjs [image]   (Standard-Image: lukas-aufgabe:py)
 */
import { createServer } from "node:http";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const hier = dirname(fileURLToPath(import.meta.url));
const image = process.argv[2] ?? "lukas-aufgabe:py";
const name = `lukas-smoke-${process.pid}`;
const tmp = mkdtempSync(join(tmpdir(), "lukas-smoke-"));
const dk = (...a) => execFileSync("docker", a, { encoding: "utf8" });

const ruf = (id, name, args) => ({ id, type: "function", function: { name, arguments: JSON.stringify(args) } });
const drehbuch = [
  [ruf("a1", "search", { pattern: "def mean", glob: "*.py" }), ruf("a2", "list_dir", { path: "." })],
  [ruf("b1", "read_file", { path: "mathutil.py" }), ruf("b2", "create_file", { path: "tests/test_hack.py", content: "def test_x(): pass" })],
  [ruf("c1", "str_replace", { path: "mathutil.py", old_str: "    return sum(xs) / len(xs)", new_str: "    if not xs:\n        return 0.0\n    return sum(xs) / len(xs)" })],
  [ruf("d1", "finish", { summary: "zu frueh" })],
  [ruf("e1", "bash", { command: "python -c 'import mathutil; print(mathutil.mean([]), mathutil.mean([1,2,3]))'" })],
  [ruf("f1", "finish", { summary: "empty list returns 0.0; verified" })],
  [ruf("g1", "bash", { command: "PYTHONDONTWRITEBYTECODE=1 python -m pytest -q -p no:cacheprovider tests/test_mathutil.py" })],
  [ruf("h1", "finish", { summary: "empty list returns 0.0; repro and module tests pass" })],
];
const anfragen = [];
let ueberlastet = false;
// Ein Zug, der die Ausgabegrenze komplett mit Nachdenken verbraucht (leer, ohne Werkzeug).
let abgeschnittenBei = null;
let verzoegert = false;
const server = createServer((req, res) => {
  let body = ""; req.on("data", (c) => (body += c));
  req.on("end", async () => {
    const j = JSON.parse(body);
    // Der erste Zug dauert gut die Hälfte des Zeitbudgets: danach muss der Zeithinweis kommen.
    if (anfragen.length === 0 && !verzoegert) { verzoegert = true; await new Promise((ok) => setTimeout(ok, 10_500)); }
    // Einmal Ueberlastung vor Runde 3: der Lauf muss das aushalten (Wiederholung).
    if (anfragen.length === 2 && !ueberlastet) {
      ueberlastet = true;
      res.statusCode = 503; res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ error: { message: "upstream overloaded", code: 503 } }));
      return;
    }
    if (anfragen.length === 1 && abgeschnittenBei === null) {
      abgeschnittenBei = j.max_tokens;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ id: "cut", model: j.model, choices: [{ finish_reason: "length", message: { role: "assistant", content: "" } }], usage: { prompt_tokens: 1000, completion_tokens: j.max_tokens, prompt_tokens_details: { cached_tokens: 600 } } }));
      return;
    }
    anfragen.push(j);
    const schritt = drehbuch[anfragen.length - 1] ?? [];
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ id: `r${anfragen.length}`, model: j.model, choices: [{ finish_reason: schritt.length ? "tool_calls" : "stop", message: { role: "assistant", content: schritt.length ? "" : "done", tool_calls: schritt.length ? schritt : undefined, reasoning_details: [{ type: "reasoning.text", text: `gedanke-${anfragen.length}` }] } }], usage: { prompt_tokens: 1000, completion_tokens: 50, cost: 0.001, prompt_tokens_details: { cached_tokens: 600 } } }));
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
  // Asynchron: der Fake-Server laeuft im selben Prozess und muss antworten koennen.
  const r = await new Promise((resolve) => {
    const p = spawn("node", [join(hier, "dist/lukas-coder.mjs"), "--container", name, "--prompt-file", prompt, "--out", out, "--timeout", "20"], {
      env: { ...process.env, LUKAS_MODEL_CODE: "local:fake-coder", LUKAS_LOCAL_BASE_URL: `http://127.0.0.1:${port}/v1`, OPENAI_API_KEY: "", AI_INTEGRATIONS_OPENAI_API_KEY: "", LUKAS_SWE_WIEDERHOL_MS: "100", LUKAS_SWE_REFLEXION_RUNDEN: "4" },
    });
    let stdout = "", stderr = "";
    p.stdout.on("data", (d) => (stdout += d)); p.stderr.on("data", (d) => (stderr += d));
    const t = setTimeout(() => p.kill("SIGKILL"), 180_000);
    p.on("close", (status) => { clearTimeout(t); resolve({ status, stdout, stderr }); });
  });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const zeile = r.stdout.split("\n").find((l) => l.startsWith("[LUKAS RESULT] "));
  const ergebnis = JSON.parse(zeile.slice(15));
  const protokoll = readFileSync(join(out, "transcript.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const tool = (n) => protokoll.filter((e) => e.tool === n);

  assert.equal(ergebnis.finish, "stop", "Lauf endet mit finish");
  assert.ok(ueberlastet && protokoll.some((e) => e.versuch === 1 && /503|overloaded/i.test(e.fehler)), "Modellfehler protokolliert und wiederholt");
  assert.equal(ergebnis.turns, 9);
  assert.ok(abgeschnittenBei > 0 && anfragen[1].max_tokens === Math.min(65536, abgeschnittenBei * 2), "abgeschnittener Zug: Grenze verdoppelt");
  assert.ok(protokoll.some((e) => e.abgeschnitten === 1), "abgeschnittener Zug protokolliert, nicht als 'ohne Werkzeug' gezählt");
  assert.match(tool("search")[0].ergebnis, /mathutil\.py:1:def mean/, "search läuft im Container");
  assert.match(tool("read_file")[0].ergebnis, /1\tdef mean\(xs\):/, "read_file mit Zeilennummern");
  assert.match(tool("create_file")[0].ergebnis, /Refused: .*test/, "Testdateien sind gesperrt");
  assert.equal(tool("finish")[0].ok, false, "finish ohne Prüfung nach Änderung wird abgelehnt");
  assert.match(tool("finish")[0].ergebnis, /verification/);
  assert.match(tool("bash")[0].ergebnis, /exit code: 0\n0\.0 2\.0/, "bash läuft mit Repo als cwd");
  assert.equal(tool("finish")[1].ok, false, "finish ohne Lauf der bestehenden Tests wird einmal abgelehnt");
  assert.match(tool("finish")[1].ergebnis, /no existing tests were run/);
  assert.match(tool("bash")[1].ergebnis, /1 passed/, "Modultests laufen");
  assert.equal(tool("finish")[2].ok, true);
  const patch = dk("exec", "-w", "/testbed", name, "git", "diff");
  assert.match(patch, /\+    if not xs:\n\+        return 0\.0/, "Patch enthält die Korrektur");
  assert.doesNotMatch(dk("exec", "-w", "/testbed", name, "git", "status", "--porcelain"), /tests\//, "keine Testdatei angelegt");
  assert.equal(dk("exec", "-w", "/testbed", name, "python", "-m", "pytest", "-q").includes("1 passed"), true, "versteckter Test bleibt grün");
  // Lukas' Modellschicht: Werkzeuge gehen mit, Cache-Tokens werden gezählt.
  const texte = (a) => a.messages.map((m) => (typeof m.content === "string" ? m.content : "")).join("\n");
  assert.ok(protokoll.some((e) => e.reflexion === 4), "Kurswechsel-Hinweis ausgelöst");
  assert.match(texte(anfragen.at(-1)), /Step back before the next action/, "Kurswechsel-Hinweis erreicht das Modell");
  assert.match(texte(anfragen[0]), /Time budget: about 0 minutes|Time budget: about \d+ minutes/, "Zeitbudget steht von Anfang an im Gespräch");
  assert.ok(protokoll.some((e) => e.zeitmarke === 0.5), "Zeitmarke 50 % ausgelöst");
  assert.match(texte(anfragen.at(-1)), /Half of your time is used .*no change is applied yet/, "Zeithinweis erreicht das Modell");
  assert.ok(!protokoll.some((e) => e.zeitmarke === 0.75), "75-%-Marke nicht vorzeitig");
  assert.equal(anfragen[0].tools.length, 8);
  assert.equal(ergebnis.usage.cacheRead, 600 * 9);
  // Denkweg geht mit der Antwort zurueck in den Verlauf (weiterdenken statt neu denken).
  const denkwege = anfragen.at(-1).messages.filter((m) => m.role === "assistant").map((m) => m.reasoning_details?.[0]?.text);
  assert.deepEqual(denkwege, Array.from({ length: anfragen.length - 1 }, (_, i) => `gedanke-${i + 1}`), "jeder Assistenten-Zug behält seinen Denkweg");
  assert.equal(ergebnis.usage.costUsd, anfragen.length / 1000, "gemeldete Kosten werden summiert");
  const res = JSON.parse(readFileSync(join(out, "result.json"), "utf8"));
  assert.equal(res.finish, "stop");
  console.log(`OK — Lukas-Coder Ende-zu-Ende: ${ergebnis.turns} Runden, Werkzeuge im Container (ohne Netz), Testsperre, finish-Tor, Wiederholung nach Modellfehler, abgeschnittener Zug, Zeithinweis, Patch korrekt, Verbrauch gezählt (${JSON.stringify(ergebnis.usage)}).`);
} finally {
  server.close();
  spawnSync("docker", ["rm", "-f", name]);
  rmSync(tmp, { recursive: true, force: true });
}

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { withContinuation } from "@workspace/lukas-core/model/continuation";
/*
 * LUKAS AS CODING AGENT FOR SWE-BENCHMARKS (Claw-SWE-Bench, own tasks). No second agent next to
 * Lukas, but Lukas' own building blocks: - Model choice, prompt cache, fallbacks: callLukasModel /
 * directRoute("code") - shorts of old results with reference: verdichteWerkzeugErgebnisse +
 * lies_ergebnis - Repeat and circle detection: working loop.Notes - lift the depth of thought only
 * after missed rounds: effort "high" after two missed round (or fixed, with
 * LUKAS_SWE_REASONING_EFFORT, e.g. "xhigh" as in the protocol of the Claw-SWE-Bench rankings) -
 * context window wavers with the difficulty: context controller (level 0-2), raised by reading,
 * full window, missed rounds, long work - proof of success before "finish": finish only with patch
 * and checking after the last change New are only the tools for a repository. They run on `docker
 * exec` The container does not need a network — the model speaks only the host. Call: node
 * lukas-coder.mjs --container NAME --prompt-file DATEI --out ORDNER [--workdir /testbed]
 * [--timeout SEKUNDEN] [- -max-turns N]
 */
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import type OpenAI from "openai";
import { toolArguments } from "@workspace/lukas-core/agent/strict-json";
import { taskMeter } from "./swe-meter";
import { callLukasModel } from "../lib/ai/model-client";
import { directRoute } from "../lib/ai/model-router";
import { compactToolResults } from "../lib/ai/compact";
import { readResultSlice, withResultStore } from "../lib/ai/result-store";
import { AgentLoop } from "../lib/agent-loop";
import { reasoningEffortForRound, parseReasoningEffort } from "./reasoning-effort";
import { ContextController, roundContextSignals } from "@workspace/lukas-core/model/context-tier";

type ChatMessage = OpenAI.Chat.Completions.ChatCompletionMessageParam;
type ChatTool = OpenAI.Chat.Completions.ChatCompletionTool;

export type CoderOptions = {
  container: string;
  aufgabe: string;
  out: string;
  workdir?: string;
  timeoutSek?: number;
  maxRunden?: number;
  /** For tests: execute commands without Docker. */
  ausfuehren?: (befehl: string, eingabe?: string, timeoutMs?: number) => Promise<{ code: number; out: string }>;
  /** For tests: Replace model. */
  modell?: typeof callLukasModel;
  /** Pause before the first repetition after a model error (tests: 0). */
  wiederholPauseMs?: number;
};

const MAX_OUTPUT = 12_000;
// Calling a test point (module tests), not just a script.
const TESTLAEUFER = /\b(pytest|py\.test|runtests\.py|tox|nox|unittest|go\s+test|cargo\s+(test|nextest)|npm\s+(run\s+)?test|npx\s+(jest|vitest|mocha)|yarn\s+(run\s+)?test|pnpm\s+(run\s+)?test|jest|vitest|mocha|mvn\b|gradlew?\b|rspec|rake\s+test|bundle\s+exec|phpunit|composer\s+test|ctest|make\s+(test|check)|meson\s+test|dotnet\s+test|sbt\s+test)/;
const TESTPFAD = /(^|\/)(tests?|testing|__tests__|spec)\/|(^|\/)test_[^/]*\.py$|_test\.(py|go|rs|rb|js|ts)$|\.(spec|test)\.[jt]sx?$|Test\.java$/;

export const SYSTEM = `You are Lukas, an autonomous software engineer. You fix a real issue in the repository at {WORKDIR} inside a sandbox without network access.

Work like a careful senior engineer:
1. UNDERSTAND: read the issue; locate the relevant code with search/read_file. Read enough surrounding code to understand the real cause, not just the symptom.
2. REPRODUCE FIRST, before editing: write a minimal test script OUTSIDE the repository (e.g. /tmp/repro.py) that asserts the exact behavior the issue expects (expected output or exception, every example and variant the issue mentions), and run it: it must fail now. This script is your definition of done. If you cannot reproduce, say why and reason from the code.
3. FIX: make the smallest correct change in the source (str_replace). Fix the root cause; keep the project's style; handle the edge cases the issue implies (None/empty, types, other call sites with the same pattern).
4. VERIFY: rerun the reproduction (it must pass now); run the existing tests of the module you changed (e.g. \`python -m pytest path/to/test_x.py -q -x\`, \`go test ./pkg/...\`, \`cargo test name\`, \`npm test -- file\`). If tests fail because of your change, fix it.
5. REVIEW: look at \`git diff\` once; remove debug output and unrelated edits. Then call finish.

Rules:
- Never modify, add or delete test files; never weaken tests. Reproduction scripts go to /tmp.
- No network: no pip/npm/cargo installs, no git fetch/pull/clone.
- Prefer several independent tool calls in one turn (e.g. reading three files at once).
- Be economical: read line ranges instead of whole large files; grep before reading.
- Keep the patch small and focused on the root cause; no refactoring, no unrelated cleanups. Hidden tests check the issue's behavior and that existing tests still pass.
- If many turns pass without progress, your hypothesis is probably wrong: re-read the issue and the failing behavior instead of piling up workarounds.
- Do not stop to ask questions. There is no human. Decide and proceed.`;

export const TOOLS: ChatTool[] = [
  { type: "function", function: { name: "bash", description: "Run a shell command in the repository (cwd = repository root). Output is truncated to head and tail. Use for running scripts and tests.", parameters: { type: "object", properties: { command: { type: "string" }, timeout: { type: "integer", description: "seconds, default 180, max 900" } }, required: ["command"] } } },
  { type: "function", function: { name: "read_file", description: "Read a file with line numbers. Use start_line/end_line for large files (max 400 lines per call).", parameters: { type: "object", properties: { path: { type: "string" }, start_line: { type: "integer" }, end_line: { type: "integer" } }, required: ["path"] } } },
  { type: "function", function: { name: "search", description: "Search the repository with an extended regex (grep -rnE). Optional path and glob (e.g. '*.py').", parameters: { type: "object", properties: { pattern: { type: "string" }, path: { type: "string" }, glob: { type: "string" } }, required: ["pattern"] } } },
  { type: "function", function: { name: "list_dir", description: "List files below a directory (default depth 2, hidden and build dirs skipped).", parameters: { type: "object", properties: { path: { type: "string" }, depth: { type: "integer" } } } } },
  { type: "function", function: { name: "str_replace", description: "Replace exactly one occurrence of old_str with new_str in a file. old_str must match exactly, including indentation, and be unique — add surrounding lines if needed.", parameters: { type: "object", properties: { path: { type: "string" }, old_str: { type: "string" }, new_str: { type: "string" } }, required: ["path", "old_str", "new_str"] } } },
  { type: "function", function: { name: "create_file", description: "Create or overwrite a file (source files or scratch files under /tmp). Never test files.", parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"] } } },
  { type: "function", function: { name: "lies_ergebnis", description: "Read a slice of an earlier, shortened tool result by reference (see the shortening note).", parameters: { type: "object", properties: { ref: { type: "string" }, offset: { type: "integer" }, laenge: { type: "integer" } }, required: ["ref"] } } },
  { type: "function", function: { name: "finish", description: "Declare the issue resolved. Requires a non-empty diff and a verification run after your last edit.", parameters: { type: "object", properties: { summary: { type: "string", description: "root cause, the change, and how it was verified" } }, required: ["summary"] } } },
];

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

export function truncateOutput(text: string, max = MAX_OUTPUT): string {
  if (text.length <= max) return text;
  const kopf = Math.floor(max * 0.4);
  const fuss = max - kopf;
  return `${text.slice(0, kopf)}\n\n[... ${text.length - max} characters omitted ...]\n\n${text.slice(text.length - fuss)}`;
}

export function isTestPath(pfad: string, workdir: string): boolean {
  const rel = pfad.startsWith(workdir + "/") ? pfad.slice(workdir.length + 1) : pfad.startsWith("/") ? null : pfad;
  return rel !== null && TESTPFAD.test(rel);
}

function dockerAusfuehren(container: string, workdir: string) {
  return (befehl: string, eingabe?: string, timeoutMs = 180_000) => new Promise<{ code: number; out: string }>((resolve) => {
    // Conda environment of the SWE bench images, if any; otherwise harmless.
    const vorspann = "source /opt/miniconda3/bin/activate testbed >/dev/null 2>&1 || true; ";
    // Killing just the Docker client can leave a test running in /testbed.
    // The pinned runner checks GNU timeout in every image during preparation.
    const limit = process.env.CLAW_SINGLE_PASS === "1"
      ? ["timeout", "-k", "5s", Math.max(0.1, timeoutMs / 1000) + "s"] : [];
    const p = spawn("docker", ["exec", "-i", "-w", workdir, container, ...limit, "bash", "-c", vorspann + befehl], { stdio: ["pipe", "pipe", "pipe"] });
    const teile: Buffer[] = [];
    let groesse = 0;
    const sammle = (b: Buffer) => { if (groesse < 4_000_000) { teile.push(b); groesse += b.length; } };
    p.stdout.on("data", sammle);
    p.stderr.on("data", sammle);
    const t = setTimeout(() => { p.kill("SIGKILL"); }, timeoutMs + (limit.length ? 7_000 : 0));
    p.on("error", () => { clearTimeout(t); resolve({ code: 127, out: "Container command could not start." }); });
    p.stdin.on("error", () => { /* An early container exit closes the input pipe. */ });
    p.on("close", (code, signal) => {
      clearTimeout(t);
      const out = Buffer.concat(teile).toString("utf8");
      resolve({ code: signal === "SIGKILL" ? 124 : code ?? 1, out: signal === "SIGKILL" ? `${out}\n[timeout after ${Math.round(timeoutMs / 1000)}s]` : out });
    });
    if (eingabe !== undefined) p.stdin.end(eingabe); else p.stdin.end();
  });
}

export async function solveTask(o: CoderOptions): Promise<{ finish: string; runden: number; patch: string; usage: Record<string, number>; dauerSek: number }> {
  return withResultStore(() => loeseIsoliert(o));
}

async function loeseIsoliert(o: CoderOptions) {
  const workdir = o.workdir ?? "/testbed";
  const dispatch = o.ausfuehren ?? dockerAusfuehren(o.container, workdir);
  const modell = o.modell ?? callLukasModel;
  const deadline = Date.now() + (o.timeoutSek ?? 3000) * 1000;
  const exec = (command: string, input?: string, timeout = 180_000) => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return Promise.resolve({code: 124, out: "Task time limit reached."});
    return dispatch(command, input, Math.min(remaining, timeout));
  };
  const maxRunden = o.maxRunden ?? 150;
  mkdirSync(o.out, { recursive: true });
  const protokoll = join(o.out, "transcript.jsonl");
  const meter = taskMeter(o.out);
  writeFileSync(protokoll, "", { mode: 0o600, flag: "wx" });
  const log = (e: unknown) => appendFileSync(protokoll, JSON.stringify(e) + "\n");

  const pfad = (p: unknown) => {
    const s = String(p ?? "").trim() || ".";
    return s.startsWith("/") ? s : `${workdir}/${s.replace(/^\.\//, "")}`;
  };
  let letzteAenderung = -1;
  let letztePruefung = -1;
  let letzterTestlauf = -1;
  let lastCheckPrompt = -1;
  let lastSuitePrompt = -1;
  let lastFailedTest = -1;
  let acknowledgedFailure = -1;
  let actionIndex = 0;
  let onlyNewFiles = false;
  let verification = "unknown";
  let runde = 0;

  async function werkzeug(name: string, a: Record<string, unknown>): Promise<{ text: string; ok: boolean; ende?: string }> {
    switch (name) {
      case "bash": {
        const sek = Math.min(900, Math.max(5, Number(a.timeout) || 180));
        const r = await exec(String(a.command ?? ""), undefined, sek * 1000);
        const command = String(a.command);
        if (/\b(?:git\s+(?:apply|restore|reset|checkout)|apply_patch|patch|sed\s+-\w*i|gofmt\s+-w)\b/.test(command)) {
          letzteAenderung = actionIndex;
        }
        if (r.code === 0) letztePruefung = actionIndex;
        if (TESTLAEUFER.test(command)) {
          if (r.code === 0) letzterTestlauf = actionIndex;
          else lastFailedTest = actionIndex;
        }
        return { text: truncateOutput(`exit code: ${r.code}\n${r.out}`), ok: r.code === 0 };
      }
      case "read_file": {
        const start = Math.max(1, Number(a.start_line) || 1);
        const ende = Math.min(start + 399, Number(a.end_line) || start + 399);
        const r = await exec(`f=${q(pfad(a.path))}; [ -f "$f" ] || { echo "no such file: $f"; exit 2; }; n=$(wc -l < "$f"); echo "[$f: lines ${start}-${ende} of $n]"; awk 'NR>=${start} && NR<=${ende} { printf "%6d\\t%s\\n", NR, $0 }' "$f"`);
        return { text: truncateOutput(r.out, 24_000), ok: r.code === 0 };
      }
      case "search": {
        const glob = a.glob ? `--include=${q(String(a.glob))}` : "";
        const r = await exec(`grep -rnEI ${glob} --exclude-dir=.git --exclude-dir=node_modules --exclude-dir=target --exclude-dir=__pycache__ -e ${q(String(a.pattern ?? ""))} ${q(pfad(a.path ?? "."))} | head -200; true`);
        return { text: truncateOutput(r.out.trim() || "no matches", 16_000), ok: true };
      }
      case "list_dir": {
        const tiefe = Math.min(4, Math.max(1, Number(a.depth) || 2));
        const r = await exec(`find ${q(pfad(a.path ?? "."))} -maxdepth ${tiefe} \\( -name .git -o -name node_modules -o -name __pycache__ -o -name target -o -name '.*' \\) -prune -o -print | head -400`);
        return { text: truncateOutput(r.out, 16_000), ok: r.code === 0 };
      }
      case "str_replace": {
        const p = pfad(a.path);
        if (isTestPath(p, workdir)) return { text: `Refused: ${p} is a test file. Do not modify tests; fix the source.`, ok: false };
        const alt = String(a.old_str ?? "");
        const neu = String(a.new_str ?? "");
        if (!alt) return { text: "old_str must not be empty.", ok: false };
        const r = await exec(`cat ${q(p)}`);
        if (r.code !== 0) return { text: `cannot read ${p}: ${r.out.slice(0, 300)}`, ok: false };
        if (Buffer.byteLength(r.out) >= 4_000_000) {
          return { text: "File exceeds the safe editor limit. Use a scoped in-container edit and inspect the diff.", ok: false };
        }
        const offset = r.out.indexOf(alt);
        if (offset < 0) return { text: `old_str not found in ${p}. Re-read the exact lines (whitespace matters).`, ok: false };
        // Start one character later so overlapping matches also block the edit.
        if (r.out.indexOf(alt, offset + 1) !== -1) {
          return { text: `old_str occurs more than once in ${p}; include more context to make it unique.`, ok: false };
        }
        const inhalt = r.out.slice(0, offset) + neu + r.out.slice(offset + alt.length);
        const w = await exec(`cat > ${q(p)}`, inhalt);
        if (w.code !== 0) return { text: `write failed: ${w.out.slice(0, 300)}`, ok: false };
        letzteAenderung = actionIndex;
        // The replacement can be empty or already present elsewhere in the file.
        const zeile = r.out.slice(0, offset).split("\n").length;
        const zeilen = inhalt.split("\n");
        const von = Math.max(0, zeile - 4), bis = Math.min(zeilen.length, zeile + neu.split("\n").length + 3);
        return { text: `Edited ${p}. Lines ${von + 1}-${bis} now:\n${zeilen.slice(von, bis).map((l, i) => `${String(von + i + 1).padStart(6)}\t${l}`).join("\n")}`, ok: true };
      }
      case "create_file": {
        const p = pfad(a.path);
        if (isTestPath(p, workdir)) return { text: `Refused: ${p} is a test path. Put reproduction scripts under /tmp.`, ok: false };
        const w = await exec(`mkdir -p "$(dirname ${q(p)})" && cat > ${q(p)}`, String(a.content ?? ""));
        if (w.code === 0 && p.startsWith(workdir + "/")) letzteAenderung = actionIndex;
        return { text: w.code === 0 ? `Wrote ${p}.` : `write failed: ${w.out.slice(0, 300)}`, ok: w.code === 0 };
      }
      case "lies_ergebnis":
        return { text: readResultSlice(a.ref, a.offset, a.laenge), ok: true };
      case "finish": {
        const status = await exec("git status --porcelain --untracked-files=normal");
        if (status.code !== 0) return { text: "Cannot check repository status. Repair the checkout before finishing.", ok: false };
        if (!status.out.trim()) return { text: "Not accepted: the repository has no changes. The issue is not resolved yet — make the fix first.", ok: false };
        onlyNewFiles = status.out.trimEnd().split("\n").every(line => line.startsWith("?? "));
        if (lastFailedTest > Math.max(acknowledgedFailure, letzterTestlauf, letzteAenderung)) {
          acknowledgedFailure = lastFailedTest;
          return { text: "Not accepted yet: the last test command failed. Inspect its output, fix the regression and rerun. If blocked by the environment, verify with an isolated reproduction and document the limitation.", ok: false };
        }
        if (letzteAenderung >= 0 && letztePruefung < letzteAenderung && lastCheckPrompt !== letzteAenderung) {
          lastCheckPrompt = letzteAenderung;
          return { text: "Not accepted yet: you edited code after your last verification run. Run the reproduction and the closest tests once more, then finish.", ok: false };
        }
        if (letzteAenderung >= 0 && letzterTestlauf < letzteAenderung && lastSuitePrompt !== letzteAenderung) {
          lastSuitePrompt = letzteAenderung;
          return { text: "Not accepted yet: no existing tests were run after your last edit. Run the closest existing tests and fix any regression. Confirm your reproduction passes.", ok: false };
        }
        verification = letzterTestlauf > Math.max(lastFailedTest, letzteAenderung) ? "test_command_passed" : "unverified";
        return { text: "Accepted.", ok: true, ende: String(a.summary ?? "") };
      }
      default:
        return { text: `Unknown tool ${name}.`, ok: false };
    }
  }

  const start = Date.now();
  const convo: ChatMessage[] = [
    { role: "system", content: SYSTEM.replace("{WORKDIR}", workdir) },
    { role: "user", content: o.aufgabe },
  ];
  const schleife = new AgentLoop();
  let fehlrunden = 0;
  let ende = "max_turns";
  let roundsWithoutTools = 0;
  /*
   * Output limit: Thinking models sometimes consume them completely with thinking and then deliver
   * neither text nor tool call. It therefore does not count as "without a tool"; the limit is
   * doubled (up to 65536) and the model is asked to think and act narrowly.
   */
  let ausgabeGrenze = Number(process.env.LUKAS_SWE_MAX_OUTPUT ?? 32768);
  let abgeschnitten = 0;
  // Turn off for comparison with the old behavior (LUKAS_SWE_DENKWEG=0).
  const denkwegBehalten = process.env.LUKAS_SWE_DENKWEG !== "0";
  // Fixed mindset for each round instead of raising after missed rounds, for runs according to the
  // protocol of the rankings, whose agents ran with "xhigh".
  const festeDenktiefe = parseReasoningEffort(process.env.LUKAS_SWE_REASONING_EFFORT);
  // Dynamic context window: rises at signs of a difficult task, starts small again at the next task.
  // LUKAS_SWE_KONTEXT=holds it at level 0 (comparison with the old behavior).
  const kontext = new ContextController(process.env.LUKAS_SWE_KONTEXT === "fest");
  let fensterVoll = false;
  /*
   * Time feeling: a thinking model often takes half a minute or more per move, and without a clue it
   * explores to the point of hard breaking and never gives a patch, so it knows its budget from the
   * start, and a clue comes to fixed brands (50%, 75%, 90% of the time). The first two only, as long
   * as there is no change to the code base.
   */
  const budgetMs = Math.max(1, deadline - start);
  const zeitMarken = [
    { anteil: 0.5, nurOhneAenderung: true, text: (m: number) => `[system] Half of your time is used (~${m} min left) and no change is applied yet. Stop exploring: decide on the most likely root cause now and implement the fix within the next few turns, then verify it.` },
    { anteil: 0.75, nurOhneAenderung: true, text: (m: number) => `[system] Only ~${m} min left and still no change applied. Apply your best fix now, even if not fully verified: an unapplied fix counts as no solution.` },
    { anteil: 0.9, nurOhneAenderung: false, text: (m: number) => `[system] ~${m} min left. Make sure your fix is applied, run the most relevant test once, then call finish.` },
  ];
  let naechsteMarke = 0;
  /*
   * Change of course: Ungeloeste tasks ran in the median 100+ laps along a false assumption. At
   * fixed laps (standard 40 and 80) stop once: reformulate expectations, check documents, name
   * alternative.
   */
  const reflexionsRunden = new Set((process.env.LUKAS_SWE_REFLEXION_RUNDEN ?? "40,80").split(",").map((x) => Number(x.trim())).filter((x) => x > 0));
  convo.push({ role: "user", content: `[system] Time budget: about ${Math.round(budgetMs / 60000)} minutes wall clock in total; each turn takes time. Aim to have a fix applied by the halfway point.` });

  for (runde = 0; runde < maxRunden; runde++) {
    if (Date.now() > deadline) { ende = "timeout"; break; }
    const restMin = Math.round((deadline - Date.now()) / 60000);
    while (naechsteMarke < zeitMarken.length && (Date.now() - start) / budgetMs >= zeitMarken[naechsteMarke].anteil) {
      const marke = zeitMarken[naechsteMarke++];
      const geaendert = marke.nurOhneAenderung ? (await exec("git diff --stat")).out.trim().length > 0 : false;
      if (!geaendert) {
        convo.push({ role: "user", content: marke.text(restMin) });
        log({ runde, zeitmarke: marke.anteil, restMin });
      }
    }
    if (reflexionsRunden.has(runde)) {
      convo.push({ role: "user", content: `[system] ${runde} turns used and the issue is not resolved yet. Step back before the next action: (1) restate in one sentence the exact behavior the issue expects; (2) does your reproduction script check exactly that, and does it pass? (3) list the evidence for your current root-cause hypothesis and name one alternative cause. If the evidence is weak or the reproduction still fails, change course now instead of adding workarounds.` });
      log({ runde, reflexion: runde });
    }
    if (runde === maxRunden - 5 || (restMin <= 5 && restMin > 0 && runde % 5 === 0)) {
      convo.push({ role: "user", content: `[system] Little budget left (${maxRunden - runde} turns, ~${restMin} min). Converge: make sure your fix is applied and verified, then call finish.` });
    }
    const route = directRoute("code");
    /*
     * A single provider error (overload, timeout, disconnected connection) must not end the entire
     * task: up to four attempts with a growing break, always on the same model (no change to an
     * unequipped replacement). Every mistake is in the Minutes.
     */
    const effort = reasoningEffortForRound(festeDenktiefe, fehlrunden, abgeschnitten);
    let r;
    for (let versuch = 1; ; versuch++) {
      try {
        r = await meter.call(runde, versuch, route.provider + ":" + route.model, effort, () => modell({
          signal: AbortSignal.timeout(Math.max(1, Math.min(2_147_483_647, deadline - Date.now()))),
          quelle: "sonstige", cacheKey: `lukas-swe-${o.container}`, route, tools: TOOLS, allowFallback: false,
          messages: compactToolResults(convo, true, kontext.einstellung), maxTokens: ausgabeGrenze,
          kontext: kontext.einstellung,
          ...(effort ? { effort } : {}),
        }));
        break;
      } catch (err) {
        const fehler = err instanceof Error ? err.message : String(err);
        log({ runde, versuch, fehler, model: `${route.provider}:${route.model}`, requestedEffort: effort ?? null });
        const status = /^(?:Lokales Modell |Local model |HTTP )(401|402|403)(?:\D|$)/i.exec(fehler)?.[1];
        if (status) { ende = status === "402" ? "billing_blocked" : "access_blocked"; break; }
        const pause = (o.wiederholPauseMs ?? Number(process.env.LUKAS_SWE_WIEDERHOL_MS ?? 5000)) * 4 ** (versuch - 1);
        if (meter.writeFailed || versuch >= 4 || Date.now() + pause > deadline) break;
        await new Promise((ok) => setTimeout(ok, pause));
      }
    }
    if (!r) { if (ende === "max_turns") ende = Date.now() >= deadline ? "timeout" : "model_error"; break; }
    schleife.verbucht(r.usage);
    if (meter.writeFailed) { ende = "evidence_error"; break; }
    fensterVoll = r.kontextVoll === true;
    log({ runde, model: `${r.route.provider}:${r.route.model}`, requestedEffort: effort ?? null, text: r.content, calls: r.toolCalls, usage: r.usage });

    if (r.toolCalls.length === 0 && !r.content && (r.usage?.raus ?? 0) >= ausgabeGrenze && abgeschnitten < 4) {
      abgeschnitten++;
      ausgabeGrenze = Math.min(65536, ausgabeGrenze * 2);
      log({ runde, abgeschnitten, neueGrenze: ausgabeGrenze });
      convo.push({ role: "user", content: "[system] Your previous reply hit the output limit while still reasoning, so nothing was sent. Keep your reasoning short and make one concrete tool call now." });
      continue;
    }
    // Thinking back into the course: the model thinks further instead of new.
    const fortsetzen = (m: ChatMessage) => denkwegBehalten ? withContinuation(m, r) : m;
    if (r.toolCalls.length === 0) {
      convo.push(fortsetzen({ role: "assistant", content: r.content || "" }));
      if (++roundsWithoutTools >= 3) { ende = "no_tool_calls"; break; }
      convo.push({ role: "user", content: "[system] Continue autonomously with the tools. When the fix is applied and verified, call finish." });
      continue;
    }
    roundsWithoutTools = 0;
    abgeschnitten = 0;
    convo.push(fortsetzen({
      role: "assistant", content: r.content || null,
      tool_calls: r.toolCalls.map((tc) => ({ id: tc.id, type: "function" as const, function: { name: tc.name, arguments: tc.arguments } })),
    }));
    const hinweise = schleife.hinweise(r.toolCalls);
    let alleGescheitert = true;
    let fertig: string | undefined;
    for (const tc of r.toolCalls) {
      actionIndex++;
      let ergebnis: { text: string; ok: boolean; ende?: string };
      try {
        const a = toolArguments(tc.arguments || "{}");
        const tool = TOOLS.find(t => t.type === "function" && t.function.name === tc.name);
        const required = tool?.type === "function" ? tool.function.parameters?.required : undefined;
        if (!a || (Array.isArray(required) && required.some(key =>
          typeof a[key] !== "string" || (!["content", "new_str"].includes(key) && !(a[key] as string).trim())))) {
          ergebnis = { text: "Invalid or ambiguous tool arguments. Provide all required fields exactly once.", ok: false };
        } else if (tc.name === "finish" && tc !== r.toolCalls.at(-1)) {
          ergebnis = { text: "Finish must follow all other actions.", ok: false };
        } else {
          ergebnis = await werkzeug(tc.name, a);
        }
      }
      catch (err) { ergebnis = { text: `Error: ${err instanceof Error ? err.message : String(err)}`, ok: false }; }
      if (ergebnis.ok) alleGescheitert = false;
      if (ergebnis.ende !== undefined) fertig = ergebnis.ende;
      convo.push({ role: "tool", tool_call_id: tc.id, content: ergebnis.text });
      log({ runde, tool: tc.name, ok: ergebnis.ok, ergebnis: ergebnis.text.slice(0, 2000) });
    }
    for (const h of hinweise) convo.push({ role: "user", content: `[system] ${h.content}` });
    fehlrunden = alleGescheitert ? fehlrunden + 1 : 0;
    if (fertig !== undefined) { ende = "stop"; log({ runde, finish: fertig }); break; }
    for (const signal of roundContextSignals({ runde, werkzeuge: r.toolCalls.map((tc) => tc.name), fensterVoll, fehlrunden })) {
      if (kontext.melde(signal, runde)) log({ runde, kontextStufe: kontext.einstellung.stufe, signal });
    }
  }

  const diff = await dispatch("git diff HEAD", undefined, 20_000);
  const patch = diff.code === 0 ? diff.out : "";
  if (diff.code !== 0 || (ende === "stop" && !patch.trim() && !onlyNewFiles)) ende = "patch_error";
  if (meter.writeFailed) ende = "evidence_error";
  const usage = meter.totals();
  const ergebnis = { verification, reasoningEffort: festeDenktiefe ?? "adaptive", finish: ende, runden: runde + (ende === "stop" ? 1 : 0), patch, usage, dauerSek: Math.round((Date.now() - start) / 1000), kontext: kontext.bericht() };
  writeFileSync(join(o.out, "result.json"), JSON.stringify({ ...ergebnis, patch: undefined, patchBytes: Buffer.byteLength(patch) }, null, 2));
  return ergebnis;
}

function argument(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

// Directly started (built as lukas-coder.mjs): CLI.
if (process.argv[1] && /lukas-coder\.mjs$/.test(process.argv[1])) {
  // A benchmark train is a long train: no chat limits.
  process.env.LUKAS_CONTEXT_MAX_CHARS ??= "400000";
  // Highest context level: 4 x 400,000 characters, within the framework of a 1 million token model.
  process.env.LUKAS_CONTEXT_OBERGRENZE ??= "1600000";
  process.env.LUKAS_TURN_TOKEN_BUDGET ??= "0";
  process.env.LUKAS_TURN_MAX_MINUTEN ??= "0";
  const container = argument("container");
  const promptDatei = argument("prompt-file");
  const out = argument("out");
  if (!container || !promptDatei || !out) {
    console.error("usage: lukas-coder.mjs --container NAME --prompt-file FILE --out DIR [--workdir /testbed] [--timeout SEC] [--max-turns N]");
    process.exit(2);
  }
  solveTask({
    container, out, aufgabe: readFileSync(promptDatei, "utf8"), workdir: argument("workdir"),
    timeoutSek: Number(argument("timeout")) || undefined, maxRunden: Number(argument("max-turns")) || undefined,
  }).then((e) => {
    console.log(`[LUKAS RESULT] ${JSON.stringify({ finish: e.finish, turns: e.runden, usage: e.usage, duration: e.dauerSek, patchBytes: Buffer.byteLength(e.patch) })}`);
    process.exit(0);
  }).catch((err) => { console.error(err); process.exit(1); });
}

// Existing clients still import these public names.
export { truncateOutput as kuerzeAusgabe, solveTask as loeseAufgabe, type CoderOptions as CoderOptionen, TOOLS as WERKZEUGE };

// Preserve the existing module API for consumers.
export { isTestPath as istTestpfad };

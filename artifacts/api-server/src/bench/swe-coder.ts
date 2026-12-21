// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { withContinuation } from "@workspace/lukas-core/model/continuation";
/**
 * L.U.K.A.S. uses its usual model route, tool result store, loop hints and
 * adaptive context for SWE tasks. Repository tools run inside the task
 * container. Only the host needs access to a model provider.
 *
 * The adapter can pin reasoning effort for every round. A finish request
 * needs a patch and a check that ran after the last edit.
 *
 * node lukas-coder.mjs --container NAME --prompt-file FILE --out DIR
 *   [--workdir /testbed] [--timeout SECONDS] [--max-turns N]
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
  ausfuehren?: (command: string, input?: string, timeoutMs?: number) => Promise<{ code: number; out: string }>;
  /** Override the model in offline tests. */
  modell?: typeof callLukasModel;
  /** Initial retry delay after a model error. Tests use zero. */
  wiederholPauseMs?: number;
};

const MAX_OUTPUT = 12_000;
// Identify test runners separately from ordinary shell commands.
const TEST_RUNNER = /\b(pytest|py\.test|runtests\.py|tox|nox|unittest|go\s+test|cargo\s+(test|nextest)|npm\s+(run\s+)?test|npx\s+(jest|vitest|mocha)|yarn\s+(run\s+)?test|pnpm\s+(run\s+)?test|jest|vitest|mocha|mvn\b|gradlew?\b|rspec|rake\s+test|bundle\s+exec|phpunit|composer\s+test|ctest|make\s+(test|check)|meson\s+test|dotnet\s+test|sbt\s+test)/;
const TEST_PATH = /(^|\/)(tests?|testing|__tests__|spec)\/|(^|\/)test_[^/]*\.py$|_test\.(py|go|rs|rb|js|ts)$|\.(spec|test)\.[jt]sx?$|Test\.java$/;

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
  const headLength = Math.floor(max * 0.4);
  const tailLength = max - headLength;
  return `${text.slice(0, headLength)}\n\n[... ${text.length - max} characters omitted ...]\n\n${text.slice(text.length - tailLength)}`;
}

export function isTestPath(path: string, workdir: string): boolean {
  const rel = path.startsWith(workdir + "/") ? path.slice(workdir.length + 1) : path.startsWith("/") ? null : path;
  return rel !== null && TEST_PATH.test(rel);
}

/** Model access stays in the coder. The Docker client receives runtime options only. */
export function dockerEnvironment(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = {};
  for (const name of ["PATH", "HOME", "LANG", "LC_ALL", "TMPDIR", "TZ", "DOCKER_HOST", "DOCKER_CONFIG", "XDG_RUNTIME_DIR"]) {
    if (source[name] !== undefined) clean[name] = source[name];
  }
  return clean;
}

function evidenceString(value: unknown, indent?: number): string {
  const keys = Object.entries(process.env)
    .filter(([name, secret]) => name.endsWith("_API_KEY") && secret && secret.length >= 8)
    .map(([, secret]) => secret!);
  return JSON.stringify(value, (_field, item) => {
    if (typeof item !== "string") return item;
    return keys.reduce((text, key) => text.replaceAll(key, "[redacted]"), item);
  }, indent);
}

function dockerExecutor(container: string, workdir: string) {
  return (command: string, input?: string, timeoutMs = 180_000) => new Promise<{ code: number; out: string }>((resolve) => {
    // Conda environment of the SWE bench images, if any; otherwise harmless.
    const activateEnvironment = "source /opt/miniconda3/bin/activate testbed >/dev/null 2>&1 || true; ";
    // Killing just the Docker client can leave a test running in /testbed.
    // The pinned runner checks GNU timeout in every image during preparation.
    const limit = process.env.CLAW_SINGLE_PASS === "1"
      ? ["timeout", "-k", "5s", Math.max(0.1, timeoutMs / 1000) + "s"] : [];
    const p = spawn("docker", ["exec", "-i", "-w", workdir, container, ...limit, "bash", "-c", activateEnvironment + command], { stdio: ["pipe", "pipe", "pipe"], env: dockerEnvironment() });
    const chunks: Buffer[] = [];
    let byteCount = 0;
    const collect = (b: Buffer) => { if (byteCount < 4_000_000) { chunks.push(b); byteCount += b.length; } };
    p.stdout.on("data", collect);
    p.stderr.on("data", collect);
    const t = setTimeout(() => { p.kill("SIGKILL"); }, timeoutMs + (limit.length ? 7_000 : 0));
    p.on("error", () => { clearTimeout(t); resolve({ code: 127, out: "Container command could not start." }); });
    p.stdin.on("error", () => { /* An early container exit closes the input pipe. */ });
    p.on("close", (code, signal) => {
      clearTimeout(t);
      const out = Buffer.concat(chunks).toString("utf8");
      resolve({ code: signal === "SIGKILL" ? 124 : code ?? 1, out: signal === "SIGKILL" ? `${out}\n[timeout after ${Math.round(timeoutMs / 1000)}s]` : out });
    });
    if (input !== undefined) p.stdin.end(input); else p.stdin.end();
  });
}

export async function solveTask(o: CoderOptions): Promise<{ finish: string; runden: number; patch: string; usage: Record<string, number>; dauerSek: number }> {
  return withResultStore(() => solveIsolatedTask(o));
}

async function solveIsolatedTask(o: CoderOptions) {
  const workdir = o.workdir ?? "/testbed";
  const dispatch = o.ausfuehren ?? dockerExecutor(o.container, workdir);
  const model = o.modell ?? callLukasModel;
  const deadline = Date.now() + (o.timeoutSek ?? 3000) * 1000;
  const exec = (command: string, input?: string, timeout = 180_000) => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return Promise.resolve({code: 124, out: "Task time limit reached."});
    return dispatch(command, input, Math.min(remaining, timeout));
  };
  const maxRounds = o.maxRunden ?? 150;
  mkdirSync(o.out, { recursive: true });
  const transcriptPath = join(o.out, "transcript.jsonl");
  const meter = taskMeter(o.out);
  writeFileSync(transcriptPath, "", { mode: 0o600, flag: "wx" });
  const log = (e: unknown) => appendFileSync(transcriptPath, evidenceString(e) + "\n");

  const resolvePath = (p: unknown) => {
    const s = String(p ?? "").trim() || ".";
    return s.startsWith("/") ? s : `${workdir}/${s.replace(/^\.\//, "")}`;
  };
  let lastEdit = -1;
  let lastCheck = -1;
  let lastTestRun = -1;
  let lastCheckPrompt = -1;
  let lastSuitePrompt = -1;
  let lastFailedTest = -1;
  let acknowledgedFailure = -1;
  let actionIndex = 0;
  let onlyNewFiles = false;
  let verification = "unknown";
  let round = 0;

  async function runTool(name: string, a: Record<string, unknown>): Promise<{ text: string; ok: boolean; ende?: string }> {
    switch (name) {
      case "bash": {
        const seconds = Math.min(900, Math.max(5, Number(a.timeout) || 180));
        const r = await exec(String(a.command ?? ""), undefined, seconds * 1000);
        const command = String(a.command);
        if (/\b(?:git\s+(?:apply|restore|reset|checkout)|apply_patch|patch|sed\s+-\w*i|gofmt\s+-w)\b/.test(command)) {
          lastEdit = actionIndex;
        }
        if (r.code === 0) lastCheck = actionIndex;
        if (TEST_RUNNER.test(command)) {
          if (r.code === 0) lastTestRun = actionIndex;
          else lastFailedTest = actionIndex;
        }
        return { text: truncateOutput(`exit code: ${r.code}\n${r.out}`), ok: r.code === 0 };
      }
      case "read_file": {
        const start = Math.max(1, Number(a.start_line) || 1);
        const endLine = Math.min(start + 399, Number(a.end_line) || start + 399);
        const r = await exec(`f=${q(resolvePath(a.path))}; [ -f "$f" ] || { echo "no such file: $f"; exit 2; }; n=$(wc -l < "$f"); echo "[$f: lines ${start}-${endLine} of $n]"; awk 'NR>=${start} && NR<=${endLine} { printf "%6d\\t%s\\n", NR, $0 }' "$f"`);
        return { text: truncateOutput(r.out, 24_000), ok: r.code === 0 };
      }
      case "search": {
        const glob = a.glob ? `--include=${q(String(a.glob))}` : "";
        const r = await exec(`grep -rnEI ${glob} --exclude-dir=.git --exclude-dir=node_modules --exclude-dir=target --exclude-dir=__pycache__ -e ${q(String(a.pattern ?? ""))} ${q(resolvePath(a.path ?? "."))} | head -200; true`);
        return { text: truncateOutput(r.out.trim() || "no matches", 16_000), ok: true };
      }
      case "list_dir": {
        const depth = Math.min(4, Math.max(1, Number(a.depth) || 2));
        const r = await exec(`find ${q(resolvePath(a.path ?? "."))} -maxdepth ${depth} \\( -name .git -o -name node_modules -o -name __pycache__ -o -name target -o -name '.*' \\) -prune -o -print | head -400`);
        return { text: truncateOutput(r.out, 16_000), ok: r.code === 0 };
      }
      case "str_replace": {
        const p = resolvePath(a.path);
        if (isTestPath(p, workdir)) return { text: `Refused: ${p} is a test file. Do not modify tests; fix the source.`, ok: false };
        const oldText = String(a.old_str ?? "");
        const newText = String(a.new_str ?? "");
        if (!oldText) return { text: "old_str must not be empty.", ok: false };
        const r = await exec(`cat ${q(p)}`);
        if (r.code !== 0) return { text: `cannot read ${p}: ${r.out.slice(0, 300)}`, ok: false };
        if (Buffer.byteLength(r.out) >= 4_000_000) {
          return { text: "File exceeds the safe editor limit. Use a scoped in-container edit and inspect the diff.", ok: false };
        }
        const offset = r.out.indexOf(oldText);
        if (offset < 0) return { text: `old_str not found in ${p}. Re-read the exact lines (whitespace matters).`, ok: false };
        // Start one character later so overlapping matches also block the edit.
        if (r.out.indexOf(oldText, offset + 1) !== -1) {
          return { text: `old_str occurs more than once in ${p}; include more context to make it unique.`, ok: false };
        }
        const updatedText = r.out.slice(0, offset) + newText + r.out.slice(offset + oldText.length);
        const w = await exec(`cat > ${q(p)}`, updatedText);
        if (w.code !== 0) return { text: `write failed: ${w.out.slice(0, 300)}`, ok: false };
        lastEdit = actionIndex;
        // The replacement can be empty or already present elsewhere in the file.
        const line = r.out.slice(0, offset).split("\n").length;
        const lines = updatedText.split("\n");
        const from = Math.max(0, line - 4), to = Math.min(lines.length, line + newText.split("\n").length + 3);
        return { text: `Edited ${p}. Lines ${from + 1}-${to} now:\n${lines.slice(from, to).map((l, i) => `${String(from + i + 1).padStart(6)}\t${l}`).join("\n")}`, ok: true };
      }
      case "create_file": {
        const p = resolvePath(a.path);
        if (isTestPath(p, workdir)) return { text: `Refused: ${p} is a test path. Put reproduction scripts under /tmp.`, ok: false };
        const w = await exec(`mkdir -p "$(dirname ${q(p)})" && cat > ${q(p)}`, String(a.content ?? ""));
        if (w.code === 0 && p.startsWith(workdir + "/")) lastEdit = actionIndex;
        return { text: w.code === 0 ? `Wrote ${p}.` : `write failed: ${w.out.slice(0, 300)}`, ok: w.code === 0 };
      }
      case "lies_ergebnis":
        return { text: readResultSlice(a.ref, a.offset, a.laenge), ok: true };
      case "finish": {
        const status = await exec("git status --porcelain --untracked-files=normal");
        if (status.code !== 0) return { text: "Cannot check repository status. Repair the checkout before finishing.", ok: false };
        if (!status.out.trim()) return { text: "Not accepted: the repository has no changes. The issue is not resolved yet — make the fix first.", ok: false };
        onlyNewFiles = status.out.trimEnd().split("\n").every(line => line.startsWith("?? "));
        if (lastFailedTest > Math.max(acknowledgedFailure, lastTestRun, lastEdit)) {
          acknowledgedFailure = lastFailedTest;
          return { text: "Not accepted yet: the last test command failed. Inspect its output, fix the regression and rerun. If blocked by the environment, verify with an isolated reproduction and document the limitation.", ok: false };
        }
        if (lastEdit >= 0 && lastCheck < lastEdit && lastCheckPrompt !== lastEdit) {
          lastCheckPrompt = lastEdit;
          return { text: "Not accepted yet: you edited code after your last verification run. Run the reproduction and the closest tests once more, then finish.", ok: false };
        }
        if (lastEdit >= 0 && lastTestRun < lastEdit && lastSuitePrompt !== lastEdit) {
          lastSuitePrompt = lastEdit;
          return { text: "Not accepted yet: no existing tests were run after your last edit. Run the closest existing tests and fix any regression. Confirm your reproduction passes.", ok: false };
        }
        verification = lastTestRun > Math.max(lastFailedTest, lastEdit) ? "test_command_passed" : "unverified";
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
  const loop = new AgentLoop();
  let failedRounds = 0;
  let finishReason = "max_turns";
  let roundsWithoutTools = 0;
  // Some models spend the entire output allowance on reasoning. A truncated
  // turn has its own recovery path and does not count as a tool-free reply.
  let outputLimit = Number(process.env.LUKAS_SWE_MAX_OUTPUT ?? 32768);
  let truncatedTurns = 0;
  // Turn off for comparison with the old behavior (LUKAS_SWE_DENKWEG=0).
  const retainReasoning = process.env.LUKAS_SWE_DENKWEG !== "0";
  // A fixed level keeps the reasoning effort comparable across rounds.
  const fixedEffort = parseReasoningEffort(process.env.LUKAS_SWE_REASONING_EFFORT);
  // Each task starts with a fresh window. The legacy value "fest" pins tier zero.
  const context = new ContextController(process.env.LUKAS_SWE_KONTEXT === "fest");
  let windowFull = false;
  // Check elapsed time at 50%, 75% and 90%. The first two reminders only
  // apply if the tracked files are still unchanged.
  const budgetMs = Math.max(1, deadline - start);
  const timeChecks = [
    { anteil: 0.5, nurOhneAenderung: true, text: (m: number) => `[system] Half of your time is used (~${m} min left) and no change is applied yet. Stop exploring: decide on the most likely root cause now and implement the fix within the next few turns, then verify it.` },
    { anteil: 0.75, nurOhneAenderung: true, text: (m: number) => `[system] Only ~${m} min left and still no change applied. Apply your best fix now, even if not fully verified: an unapplied fix counts as no solution.` },
    { anteil: 0.9, nurOhneAenderung: false, text: (m: number) => `[system] ~${m} min left. Make sure your fix is applied, run the most relevant test once, then call finish.` },
  ];
  let nextTimeCheck = 0;
  // Periodically invite the model to reconsider an unproductive hypothesis.
  const reflectionRounds = new Set((process.env.LUKAS_SWE_REFLEXION_RUNDEN ?? "40,80").split(",").map((x) => Number(x.trim())).filter((x) => x > 0));
  convo.push({ role: "user", content: `[system] Time budget: about ${Math.round(budgetMs / 60000)} minutes wall clock in total; each turn takes time. Aim to have a fix applied by the halfway point.` });

  for (round = 0; round < maxRounds; round++) {
    if (Date.now() > deadline) { finishReason = "timeout"; break; }
    const remainingMinutes = Math.round((deadline - Date.now()) / 60000);
    while (nextTimeCheck < timeChecks.length && (Date.now() - start) / budgetMs >= timeChecks[nextTimeCheck].anteil) {
      const checkpoint = timeChecks[nextTimeCheck++];
      const hasChanges = checkpoint.nurOhneAenderung ? (await exec("git diff --stat")).out.trim().length > 0 : false;
      if (!hasChanges) {
        convo.push({ role: "user", content: checkpoint.text(remainingMinutes) });
        log({ runde: round, zeitmarke: checkpoint.anteil, restMin: remainingMinutes });
      }
    }
    if (reflectionRounds.has(round)) {
      convo.push({ role: "user", content: `[system] ${round} turns used and the issue is not resolved yet. Step back before the next action: (1) restate in one sentence the exact behavior the issue expects; (2) does your reproduction script check exactly that, and does it pass? (3) list the evidence for your current root-cause hypothesis and name one alternative cause. If the evidence is weak or the reproduction still fails, change course now instead of adding workarounds.` });
      log({ runde: round, reflexion: round });
    }
    if (round === maxRounds - 5 || (remainingMinutes <= 5 && remainingMinutes > 0 && round % 5 === 0)) {
      convo.push({ role: "user", content: `[system] Little budget left (${maxRounds - round} turns, ~${remainingMinutes} min). Converge: make sure your fix is applied and verified, then call finish.` });
    }
    const route = directRoute("code");
    // Retry transient model errors on the same route. Log every attempt.
    // Access, billing, accounting and deadline failures stop further calls.
    const effort = reasoningEffortForRound(fixedEffort, failedRounds, truncatedTurns);
    let r;
    for (let attempt = 1; ; attempt++) {
      try {
        r = await meter.call(round, attempt, route.provider + ":" + route.model, effort, () => model({
          signal: AbortSignal.timeout(Math.max(1, Math.min(2_147_483_647, deadline - Date.now()))),
          quelle: "sonstige", cacheKey: `lukas-swe-${o.container}`, route, tools: TOOLS, allowFallback: false,
          messages: compactToolResults(convo, true, context.einstellung), maxTokens: outputLimit,
          kontext: context.einstellung,
          ...(effort ? { effort } : {}),
        }));
        break;
      } catch (err) {
        const errorMessage = err instanceof Error ? err.message : String(err);
        const status = /^(?:Lokales Modell |Local model |HTTP )(401|402|403)(?:\D|$)/i.exec(errorMessage)?.[1];
        // Provider errors can contain echoed requests or credentials.
        log({ runde: round, versuch: attempt, fehler: status ? "HTTP " + status : "request_failed", model: `${route.provider}:${route.model}`, requestedEffort: effort ?? null });
        if (status) { finishReason = status === "402" ? "billing_blocked" : "access_blocked"; break; }
        const pause = (o.wiederholPauseMs ?? Number(process.env.LUKAS_SWE_WIEDERHOL_MS ?? 5000)) * 4 ** (attempt - 1);
        if (meter.writeFailed || attempt >= 4 || Date.now() + pause > deadline) break;
        await new Promise((ok) => setTimeout(ok, pause));
      }
    }
    if (!r) { if (finishReason === "max_turns") finishReason = Date.now() >= deadline ? "timeout" : "model_error"; break; }
    loop.verbucht(r.usage);
    if (meter.writeFailed) { finishReason = "evidence_error"; break; }
    windowFull = r.kontextVoll === true;
    log({ runde: round, model: `${r.route.provider}:${r.route.model}`, requestedEffort: effort ?? null, text: r.content, calls: r.toolCalls, usage: r.usage });

    if (r.toolCalls.length === 0 && !r.content && (r.usage?.raus ?? 0) >= outputLimit && truncatedTurns < 4) {
      truncatedTurns++;
      outputLimit = Math.min(65536, outputLimit * 2);
      log({ runde: round, abgeschnitten: truncatedTurns, neueGrenze: outputLimit });
      convo.push({ role: "user", content: "[system] Your previous reply hit the output limit while still reasoning, so nothing was sent. Keep your reasoning short and make one concrete tool call now." });
      continue;
    }
    // Preserve the provider’s continuation state when reasoning is retained.
    const continueReasoning = (m: ChatMessage) => retainReasoning ? withContinuation(m, r) : m;
    if (r.toolCalls.length === 0) {
      convo.push(continueReasoning({ role: "assistant", content: r.content || "" }));
      if (++roundsWithoutTools >= 3) { finishReason = "no_tool_calls"; break; }
      convo.push({ role: "user", content: "[system] Continue autonomously with the tools. When the fix is applied and verified, call finish." });
      continue;
    }
    roundsWithoutTools = 0;
    truncatedTurns = 0;
    convo.push(continueReasoning({
      role: "assistant", content: r.content || null,
      tool_calls: r.toolCalls.map((tc) => ({ id: tc.id, type: "function" as const, function: { name: tc.name, arguments: tc.arguments } })),
    }));
    const hints = loop.hinweise(r.toolCalls);
    let allFailed = true;
    let summary: string | undefined;
    for (const tc of r.toolCalls) {
      actionIndex++;
      let toolResult: { text: string; ok: boolean; ende?: string };
      try {
        const a = toolArguments(tc.arguments || "{}");
        const tool = TOOLS.find(t => t.type === "function" && t.function.name === tc.name);
        const required = tool?.type === "function" ? tool.function.parameters?.required : undefined;
        if (!a || (Array.isArray(required) && required.some(key =>
          typeof a[key] !== "string" || (!["content", "new_str"].includes(key) && !(a[key] as string).trim())))) {
          toolResult = { text: "Invalid or ambiguous tool arguments. Provide all required fields exactly once.", ok: false };
        } else if (tc.name === "finish" && tc !== r.toolCalls.at(-1)) {
          toolResult = { text: "Finish must follow all other actions.", ok: false };
        } else {
          toolResult = await runTool(tc.name, a);
        }
      }
      catch (err) { toolResult = { text: `Error: ${err instanceof Error ? err.message : String(err)}`, ok: false }; }
      if (toolResult.ok) allFailed = false;
      if (toolResult.ende !== undefined) summary = toolResult.ende;
      convo.push({ role: "tool", tool_call_id: tc.id, content: toolResult.text });
      log({ runde: round, tool: tc.name, ok: toolResult.ok, ergebnis: toolResult.text.slice(0, 2000) });
    }
    for (const h of hints) convo.push({ role: "user", content: `[system] ${h.content}` });
    failedRounds = allFailed ? failedRounds + 1 : 0;
    if (summary !== undefined) { finishReason = "stop"; log({ runde: round, finish: summary }); break; }
    for (const signal of roundContextSignals({ runde: round, werkzeuge: r.toolCalls.map((tc) => tc.name), fensterVoll: windowFull, fehlrunden: failedRounds })) {
      if (context.melde(signal, round)) log({ runde: round, kontextStufe: context.einstellung.stufe, signal });
    }
  }

  const diff = await dispatch("git diff HEAD", undefined, 20_000);
  const patch = diff.code === 0 ? diff.out : "";
  if (diff.code !== 0 || (finishReason === "stop" && !patch.trim() && !onlyNewFiles)) finishReason = "patch_error";
  if (meter.writeFailed) finishReason = "evidence_error";
  const usage = meter.totals();
  const result = { verification, reasoningEffort: fixedEffort ?? "adaptive", finish: finishReason, runden: round + (finishReason === "stop" ? 1 : 0), patch, usage, dauerSek: Math.round((Date.now() - start) / 1000), kontext: context.bericht() };
  writeFileSync(join(o.out, "result.json"), evidenceString({ ...result, patch: undefined, patchBytes: Buffer.byteLength(patch) }, 2));
  return result;
}

function argument(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

// CLI entry point for the standalone bundle.
if (process.argv[1] && /lukas-coder\.mjs$/.test(process.argv[1])) {
  // The benchmark supplies a task deadline in place of the interactive chat limits.
  process.env.LUKAS_CONTEXT_MAX_CHARS ??= "400000";
  // Cap the largest tier at four times the base character limit.
  process.env.LUKAS_CONTEXT_OBERGRENZE ??= "1600000";
  process.env.LUKAS_TURN_TOKEN_BUDGET ??= "0";
  process.env.LUKAS_TURN_MAX_MINUTEN ??= "0";
  const container = argument("container");
  const promptFile = argument("prompt-file");
  const out = argument("out");
  if (!container || !promptFile || !out) {
    console.error("usage: lukas-coder.mjs --container NAME --prompt-file FILE --out DIR [--workdir /testbed] [--timeout SEC] [--max-turns N]");
    process.exit(2);
  }
  solveTask({
    container, out, aufgabe: readFileSync(promptFile, "utf8"), workdir: argument("workdir"),
    timeoutSek: Number(argument("timeout")) || undefined, maxRunden: Number(argument("max-turns")) || undefined,
  }).then((e) => {
    console.log(`[LUKAS RESULT] ${JSON.stringify({ finish: e.finish, turns: e.runden, usage: e.usage, duration: e.dauerSek, patchBytes: Buffer.byteLength(e.patch) })}`);
    process.exit(0);
  }).catch(() => { console.error("Coder failed. Review the local task evidence."); process.exit(1); });
}

// Existing clients still import these public names.
export { truncateOutput as kuerzeAusgabe, solveTask as loeseAufgabe, type CoderOptions as CoderOptionen, TOOLS as WERKZEUGE };

// Preserve the existing module API for consumers.
export { isTestPath as istTestpfad };

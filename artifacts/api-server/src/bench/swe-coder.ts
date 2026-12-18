// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { mitFortsetzung } from "@workspace/lukas-core/modell/fortsetzung";
/*
 * LUKAS ALS CODING-AGENT FUER SWE-BENCHMARKS (Claw-SWE-Bench, eigene Aufgaben).
 *
 * Kein zweiter Agent neben Lukas, sondern Lukas' eigene Bausteine:
 *   - Modellwahl, Prompt-Cache, Fallbacks:  callLukasModel / directRoute("code")
 *   - Kuerzen alter Ergebnisse mit Referenz:  verdichteWerkzeugErgebnisse + lies_ergebnis
 *   - Wiederholungs- und Kreiserkennung:      Arbeitsschleife.hinweise
 *   - Denktiefe erst nach Fehlrunden anheben: effort "high" nach zwei Fehlrunden
 *     (oder fest, mit LUKAS_SWE_REASONING_EFFORT, z. B. "xhigh" wie im
 *     Protokoll der Claw-SWE-Bench-Rangliste)
 *   - Kontextfenster waechst mit der Schwierigkeit: KontextRegler (Stufe 0-2),
 *     angehoben durch Nachlesen, volles Fenster, Fehlrunden, lange Arbeit
 *   - Erfolgsbeleg vor "fertig":              finish nur mit Patch und Pruefung nach der letzten Aenderung
 *
 * Neu sind nur die Werkzeuge fuer ein Repository. Sie laufen per `docker exec`
 * im Aufgaben-Container; der Denk-Loop laeuft ausserhalb. Der Container braucht
 * deshalb kein Netz — das Modell spricht nur der Host.
 *
 * Aufruf:
 *   node lukas-coder.mjs --container NAME --prompt-file DATEI --out ORDNER
 *        [--workdir /testbed] [--timeout SEKUNDEN] [--max-turns N]
 */
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import type OpenAI from "openai";
import { callLukasModel, verbrauchsUebersicht } from "../lib/ai/model-client";
import { directRoute } from "../lib/ai/model-router";
import { verdichteWerkzeugErgebnisse } from "../lib/ai/verdichten";
import { liesAusschnitt, mitErgebnisAblage } from "../lib/ai/ergebnis-ablage";
import { Arbeitsschleife } from "../lib/arbeitsschleife";
import { denktiefeFuerRunde, festeDenktiefeAusUmgebung } from "./denktiefe";
import { KontextRegler, kontextSignaleDerRunde } from "@workspace/lukas-core/modell/kontext-stufe";

type Nachricht = OpenAI.Chat.Completions.ChatCompletionMessageParam;
type Werkzeug = OpenAI.Chat.Completions.ChatCompletionTool;

export type CoderOptionen = {
  container: string;
  aufgabe: string;
  out: string;
  workdir?: string;
  timeoutSek?: number;
  maxRunden?: number;
  /** Fuer Tests: Befehle ohne Docker ausfuehren. */
  ausfuehren?: (befehl: string, eingabe?: string, timeoutMs?: number) => Promise<{ code: number; out: string }>;
  /** Fuer Tests: Modell ersetzen. */
  modell?: typeof callLukasModel;
  /** Pause vor dem ersten Wiederholversuch nach einem Modellfehler (Tests: 0). */
  wiederholPauseMs?: number;
};

const AUSGABE_MAX = 12_000;
// Aufruf eines Testlaeufers (Modultests), nicht bloss ein Skript.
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

export const WERKZEUGE: Werkzeug[] = [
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

export function kuerzeAusgabe(text: string, max = AUSGABE_MAX): string {
  if (text.length <= max) return text;
  const kopf = Math.floor(max * 0.4);
  const fuss = max - kopf;
  return `${text.slice(0, kopf)}\n\n[... ${text.length - max} characters omitted ...]\n\n${text.slice(text.length - fuss)}`;
}

export function istTestpfad(pfad: string, workdir: string): boolean {
  const rel = pfad.startsWith(workdir + "/") ? pfad.slice(workdir.length + 1) : pfad.startsWith("/") ? null : pfad;
  return rel !== null && TESTPFAD.test(rel);
}

function dockerAusfuehren(container: string, workdir: string) {
  return (befehl: string, eingabe?: string, timeoutMs = 180_000) => new Promise<{ code: number; out: string }>((resolve) => {
    // Conda-Umgebung der SWE-bench-Bilder, falls vorhanden; sonst harmlos.
    const vorspann = "source /opt/miniconda3/bin/activate testbed >/dev/null 2>&1 || true; ";
    const p = spawn("docker", ["exec", "-i", "-w", workdir, container, "bash", "-c", vorspann + befehl], { stdio: ["pipe", "pipe", "pipe"] });
    const teile: Buffer[] = [];
    let groesse = 0;
    const sammle = (b: Buffer) => { if (groesse < 4_000_000) { teile.push(b); groesse += b.length; } };
    p.stdout.on("data", sammle);
    p.stderr.on("data", sammle);
    const t = setTimeout(() => { p.kill("SIGKILL"); }, timeoutMs);
    p.on("close", (code, signal) => {
      clearTimeout(t);
      const out = Buffer.concat(teile).toString("utf8");
      resolve({ code: signal === "SIGKILL" ? 124 : code ?? 1, out: signal === "SIGKILL" ? `${out}\n[timeout after ${Math.round(timeoutMs / 1000)}s]` : out });
    });
    if (eingabe !== undefined) p.stdin.end(eingabe); else p.stdin.end();
  });
}

export async function loeseAufgabe(o: CoderOptionen): Promise<{ finish: string; runden: number; patch: string; usage: Record<string, number>; dauerSek: number }> {
  return mitErgebnisAblage(() => loeseIsoliert(o));
}

async function loeseIsoliert(o: CoderOptionen) {
  const workdir = o.workdir ?? "/testbed";
  const exec = o.ausfuehren ?? dockerAusfuehren(o.container, workdir);
  const modell = o.modell ?? callLukasModel;
  const deadline = Date.now() + (o.timeoutSek ?? 3000) * 1000;
  const maxRunden = o.maxRunden ?? 150;
  mkdirSync(o.out, { recursive: true });
  const protokoll = join(o.out, "transcript.jsonl");
  writeFileSync(protokoll, "");
  const log = (e: unknown) => appendFileSync(protokoll, JSON.stringify(e) + "\n");

  const pfad = (p: unknown) => {
    const s = String(p ?? "").trim() || ".";
    return s.startsWith("/") ? s : `${workdir}/${s.replace(/^\.\//, "")}`;
  };
  let letzteAenderung = -1;
  let letztePruefung = -1;
  let letzterTestlauf = -1;
  let testTorGenutzt = false;
  let finishVersuche = 0;
  let runde = 0;

  async function werkzeug(name: string, a: Record<string, unknown>): Promise<{ text: string; ok: boolean; ende?: string }> {
    switch (name) {
      case "bash": {
        const sek = Math.min(900, Math.max(5, Number(a.timeout) || 180));
        const r = await exec(String(a.command ?? ""), undefined, sek * 1000);
        letztePruefung = runde;
        if (TESTLAEUFER.test(String(a.command ?? ""))) letzterTestlauf = runde;
        return { text: kuerzeAusgabe(`exit code: ${r.code}\n${r.out}`), ok: r.code === 0 };
      }
      case "read_file": {
        const start = Math.max(1, Number(a.start_line) || 1);
        const ende = Math.min(start + 399, Number(a.end_line) || start + 399);
        const r = await exec(`f=${q(pfad(a.path))}; [ -f "$f" ] || { echo "no such file: $f"; exit 2; }; n=$(wc -l < "$f"); echo "[$f: lines ${start}-${ende} of $n]"; awk 'NR>=${start} && NR<=${ende} { printf "%6d\\t%s\\n", NR, $0 }' "$f"`);
        return { text: kuerzeAusgabe(r.out, 24_000), ok: r.code === 0 };
      }
      case "search": {
        const glob = a.glob ? `--include=${q(String(a.glob))}` : "";
        const r = await exec(`grep -rnEI ${glob} --exclude-dir=.git --exclude-dir=node_modules --exclude-dir=target --exclude-dir=__pycache__ -e ${q(String(a.pattern ?? ""))} ${q(pfad(a.path ?? "."))} | head -200; true`);
        return { text: kuerzeAusgabe(r.out.trim() || "no matches", 16_000), ok: true };
      }
      case "list_dir": {
        const tiefe = Math.min(4, Math.max(1, Number(a.depth) || 2));
        const r = await exec(`find ${q(pfad(a.path ?? "."))} -maxdepth ${tiefe} \\( -name .git -o -name node_modules -o -name __pycache__ -o -name target -o -name '.*' \\) -prune -o -print | head -400`);
        return { text: kuerzeAusgabe(r.out, 16_000), ok: r.code === 0 };
      }
      case "str_replace": {
        const p = pfad(a.path);
        if (istTestpfad(p, workdir)) return { text: `Refused: ${p} is a test file. Do not modify tests; fix the source.`, ok: false };
        const alt = String(a.old_str ?? "");
        const neu = String(a.new_str ?? "");
        if (!alt) return { text: "old_str must not be empty.", ok: false };
        const r = await exec(`cat ${q(p)}`);
        if (r.code !== 0) return { text: `cannot read ${p}: ${r.out.slice(0, 300)}`, ok: false };
        const n = r.out.split(alt).length - 1;
        if (n !== 1) return { text: n === 0 ? `old_str not found in ${p}. Re-read the exact lines (whitespace matters).` : `old_str occurs ${n} times in ${p}; include more context to make it unique.`, ok: false };
        const inhalt = r.out.replace(alt, () => neu);
        const w = await exec(`cat > ${q(p)}`, inhalt);
        if (w.code !== 0) return { text: `write failed: ${w.out.slice(0, 300)}`, ok: false };
        letzteAenderung = runde;
        const zeile = inhalt.slice(0, inhalt.indexOf(neu)).split("\n").length;
        const zeilen = inhalt.split("\n");
        const von = Math.max(0, zeile - 4), bis = Math.min(zeilen.length, zeile + neu.split("\n").length + 3);
        return { text: `Edited ${p}. Lines ${von + 1}-${bis} now:\n${zeilen.slice(von, bis).map((l, i) => `${String(von + i + 1).padStart(6)}\t${l}`).join("\n")}`, ok: true };
      }
      case "create_file": {
        const p = pfad(a.path);
        if (istTestpfad(p, workdir)) return { text: `Refused: ${p} is a test path. Put reproduction scripts under /tmp.`, ok: false };
        const w = await exec(`mkdir -p "$(dirname ${q(p)})" && cat > ${q(p)}`, String(a.content ?? ""));
        if (p.startsWith(workdir + "/")) letzteAenderung = runde;
        return { text: w.code === 0 ? `Wrote ${p}.` : `write failed: ${w.out.slice(0, 300)}`, ok: w.code === 0 };
      }
      case "lies_ergebnis":
        return { text: liesAusschnitt(a.ref, a.offset, a.laenge), ok: true };
      case "finish": {
        finishVersuche++;
        const d = await exec("git status --porcelain --untracked-files=no | head -50; git diff --stat | tail -3");
        if (!d.out.trim() && finishVersuche < 3) return { text: "Not accepted: the repository has no changes. The issue is not resolved yet — make the fix first.", ok: false };
        if (letzteAenderung >= 0 && letztePruefung < letzteAenderung && finishVersuche < 2) {
          return { text: "Not accepted yet: you edited code after your last verification run. Run the reproduction and the closest tests once more, then finish.", ok: false };
        }
        // Einmal: nach der letzten Aenderung keine bestehenden Tests gelaufen.
        if (letzteAenderung >= 0 && letzterTestlauf < letzteAenderung && !testTorGenutzt) {
          testTorGenutzt = true;
          return { text: "Not accepted yet: no existing tests were run after your last edit. Run the existing test file(s) of the module you changed with the project's test runner (e.g. pytest path/to/test_x.py, go test ./pkg/..., cargo test, npm test -- file) and fix any failure caused by your change. Also confirm your reproduction passes. Then finish.", ok: false };
        }
        return { text: "Accepted.", ok: true, ende: String(a.summary ?? "") };
      }
      default:
        return { text: `Unknown tool ${name}.`, ok: false };
    }
  }

  const start = Date.now();
  const convo: Nachricht[] = [
    { role: "system", content: SYSTEM.replace("{WORKDIR}", workdir) },
    { role: "user", content: o.aufgabe },
  ];
  const schleife = new Arbeitsschleife();
  let fehlrunden = 0;
  let ende = "max_turns";
  let ohneWerkzeug = 0;
  /*
   * Ausgabegrenze: Denkmodelle verbrauchen sie mitunter komplett mit
   * Nachdenken und liefern dann weder Text noch Werkzeugaufruf. Das ist kein
   * Aufgeben, sondern ein abgeschnittener Zug. Er zaehlt deshalb nicht als
   * "ohne Werkzeug"; die Grenze wird verdoppelt (bis 65536) und das Modell
   * aufgefordert, knapp zu denken und zu handeln.
   */
  let ausgabeGrenze = Number(process.env.LUKAS_SWE_MAX_OUTPUT ?? 32768);
  let abgeschnitten = 0;
  let kostenUsd = 0;
  // Abschaltbar fuer den Vergleich mit dem alten Verhalten (LUKAS_SWE_DENKWEG=0).
  const denkwegBehalten = process.env.LUKAS_SWE_DENKWEG !== "0";
  // Feste Denktiefe fuer jede Runde statt der Anhebung nach Fehlrunden. Fuer
  // Laeufe nach dem Protokoll der Rangliste, deren Agenten mit "xhigh" liefen.
  const festeDenktiefe = festeDenktiefeAusUmgebung(process.env.LUKAS_SWE_REASONING_EFFORT);
  // Dynamisches Kontextfenster: waechst bei Anzeichen einer schweren Aufgabe,
  // faengt bei der naechsten Aufgabe wieder klein an. LUKAS_SWE_KONTEXT=fest
  // haelt es auf Stufe 0 (Vergleich mit dem alten Verhalten).
  const kontext = new KontextRegler(process.env.LUKAS_SWE_KONTEXT === "fest");
  let fensterVoll = false;
  /*
   * Zeitgefuehl: Ein Denkmodell braucht pro Zug oft eine halbe Minute und
   * mehr. Ohne Hinweis erkundet es bis zum harten Abbruch und gibt nie einen
   * Patch ab. Deshalb kennt es sein Budget von Anfang an, und an festen
   * Marken (50 %, 75 %, 90 % der Zeit) kommt ein Hinweis. Die ersten beiden
   * nur, solange noch keine Aenderung an der Codebasis anliegt.
   */
  const budgetMs = Math.max(1, deadline - start);
  const zeitMarken = [
    { anteil: 0.5, nurOhneAenderung: true, text: (m: number) => `[system] Half of your time is used (~${m} min left) and no change is applied yet. Stop exploring: decide on the most likely root cause now and implement the fix within the next few turns, then verify it.` },
    { anteil: 0.75, nurOhneAenderung: true, text: (m: number) => `[system] Only ~${m} min left and still no change applied. Apply your best fix now, even if not fully verified: an unapplied fix counts as no solution.` },
    { anteil: 0.9, nurOhneAenderung: false, text: (m: number) => `[system] ~${m} min left. Make sure your fix is applied, run the most relevant test once, then call finish.` },
  ];
  let naechsteMarke = 0;
  /*
   * Kurswechsel: Ungeloeste Aufgaben liefen im Median 100+ Runden an einer
   * falschen Annahme entlang. An festen Runden (Standard 40 und 80) einmal
   * innehalten: Erwartung neu formulieren, Belege pruefen, Alternative nennen.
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
     * Ein einzelner Fehler des Anbieters (Ueberlastung, Zeitueberschreitung,
     * abgerissene Verbindung) darf nicht die ganze Aufgabe beenden: bis zu
     * vier Versuche mit wachsender Pause, immer beim selben Modell (kein
     * Wechsel auf einen nicht eingerichteten Ersatz). Jeder Fehler steht im
     * Protokoll.
     */
    const effort = denktiefeFuerRunde(festeDenktiefe, fehlrunden, abgeschnitten);
    let r;
    for (let versuch = 1; ; versuch++) {
      try {
        r = await modell({
          quelle: "sonstige", cacheKey: `lukas-swe-${o.container}`, route, tools: WERKZEUGE, allowFallback: false,
          messages: verdichteWerkzeugErgebnisse(convo, true, kontext.einstellung), maxTokens: ausgabeGrenze,
          kontext: kontext.einstellung,
          ...(effort ? { effort } : {}),
        });
        break;
      } catch (err) {
        const fehler = err instanceof Error ? err.message : String(err);
        log({ runde, versuch, fehler, model: `${route.provider}:${route.model}`, requestedEffort: effort ?? null });
        const pause = (o.wiederholPauseMs ?? Number(process.env.LUKAS_SWE_WIEDERHOL_MS ?? 5000)) * 4 ** (versuch - 1);
        if (versuch >= 4 || Date.now() + pause > deadline) break;
        await new Promise((ok) => setTimeout(ok, pause));
      }
    }
    if (!r) { ende = "model_error"; break; }
    schleife.verbucht(r.usage);
    kostenUsd += r.kostenUsd ?? 0;
    fensterVoll = r.kontextVoll === true;
    log({ runde, model: `${r.route.provider}:${r.route.model}`, requestedEffort: effort ?? null, text: r.content, calls: r.toolCalls, usage: r.usage });

    if (r.toolCalls.length === 0 && !r.content && (r.usage?.raus ?? 0) >= ausgabeGrenze && abgeschnitten < 4) {
      abgeschnitten++;
      ausgabeGrenze = Math.min(65536, ausgabeGrenze * 2);
      log({ runde, abgeschnitten, neueGrenze: ausgabeGrenze });
      convo.push({ role: "user", content: "[system] Your previous reply hit the output limit while still reasoning, so nothing was sent. Keep your reasoning short and make one concrete tool call now." });
      continue;
    }
    // Denkweg zurueck in den Verlauf: das Modell denkt weiter statt neu.
    const fortsetzen = (m: Nachricht) => denkwegBehalten ? mitFortsetzung(m, r) : m;
    if (r.toolCalls.length === 0) {
      convo.push(fortsetzen({ role: "assistant", content: r.content || "" }));
      if (++ohneWerkzeug >= 3) { ende = "no_tool_calls"; break; }
      convo.push({ role: "user", content: "[system] Continue autonomously with the tools. When the fix is applied and verified, call finish." });
      continue;
    }
    ohneWerkzeug = 0;
    abgeschnitten = 0;
    convo.push(fortsetzen({
      role: "assistant", content: r.content || null,
      tool_calls: r.toolCalls.map((tc) => ({ id: tc.id, type: "function" as const, function: { name: tc.name, arguments: tc.arguments } })),
    }));
    const hinweise = schleife.hinweise(r.toolCalls);
    let alleGescheitert = true;
    let fertig: string | undefined;
    for (const tc of r.toolCalls) {
      let a: Record<string, unknown> = {};
      try { a = tc.arguments ? JSON.parse(tc.arguments) : {}; } catch { /* Werkzeug meldet fehlende Felder */ }
      let ergebnis: { text: string; ok: boolean; ende?: string };
      try { ergebnis = await werkzeug(tc.name, a); }
      catch (err) { ergebnis = { text: `Error: ${err instanceof Error ? err.message : String(err)}`, ok: false }; }
      if (ergebnis.ok) alleGescheitert = false;
      if (ergebnis.ende !== undefined) fertig = ergebnis.ende;
      convo.push({ role: "tool", tool_call_id: tc.id, content: ergebnis.text });
      log({ runde, tool: tc.name, ok: ergebnis.ok, ergebnis: ergebnis.text.slice(0, 2000) });
    }
    for (const h of hinweise) convo.push({ role: "user", content: `[system] ${h.content}` });
    fehlrunden = alleGescheitert ? fehlrunden + 1 : 0;
    if (fertig !== undefined) { ende = "stop"; log({ runde, finish: fertig }); break; }
    for (const signal of kontextSignaleDerRunde({ runde, werkzeuge: r.toolCalls.map((tc) => tc.name), fensterVoll, fehlrunden })) {
      if (kontext.melde(signal, runde)) log({ runde, kontextStufe: kontext.einstellung.stufe, signal });
    }
  }

  const patch = (await exec("git diff")).out;
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0 };
  for (const v of verbrauchsUebersicht() as Array<{ rein?: number; raus?: number; ausCache?: number; inCache?: number }>) {
    usage.input += v.rein ?? 0; usage.output += v.raus ?? 0; usage.cacheRead += v.ausCache ?? 0; usage.cacheWrite += v.inCache ?? 0;
  }
  usage.costUsd = Math.round(kostenUsd * 10000) / 10000;
  const ergebnis = { reasoningEffort: festeDenktiefe ?? "adaptive", finish: ende, runden: runde + (ende === "stop" ? 1 : 0), patch, usage, dauerSek: Math.round((Date.now() - start) / 1000), kontext: kontext.bericht() };
  writeFileSync(join(o.out, "result.json"), JSON.stringify({ ...ergebnis, patch: undefined, patchBytes: patch.length }, null, 2));
  return ergebnis;
}

function argument(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

// Direkt gestartet (gebuendelt als lukas-coder.mjs): CLI.
if (process.argv[1] && /lukas-coder\.mjs$/.test(process.argv[1])) {
  // Ein Benchmark-Zug ist ein langer Zug: keine Chat-Grenzen.
  process.env.LUKAS_CONTEXT_MAX_CHARS ??= "400000";
  // Hoechste Kontextstufe: 4 x 400.000 Zeichen, im Rahmen eines 1-Mio.-Token-Modells.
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
  loeseAufgabe({
    container, out, aufgabe: readFileSync(promptDatei, "utf8"), workdir: argument("workdir"),
    timeoutSek: Number(argument("timeout")) || undefined, maxRunden: Number(argument("max-turns")) || undefined,
  }).then((e) => {
    console.log(`[LUKAS RESULT] ${JSON.stringify({ finish: e.finish, turns: e.runden, usage: e.usage, duration: e.dauerSek, patchBytes: e.patch.length })}`);
    process.exit(0);
  }).catch((err) => { console.error(err); process.exit(1); });
}

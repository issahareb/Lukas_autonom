// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import { loopMessages as german } from "../locales/de.ts";
import { loopMessages as english } from "../locales/en.ts";
import { attemptKey } from "./attempt-key.ts";

/*
 * Repetition, progress and resource hints are advisory. A repeated status
 * check can be useful. The hard stops below are separate and do not infer
 * failure from wording or tool counts. Time and tokens are accounted per turn.
 */

/** Absolute limit on tool rounds in one turn. */
export const EMERGENCY_BRAKE = Number(process.env.LUKAS_MAX_TOOL_ROUNDS ?? 200);

// Count both input and output tokens across the turn. These limits guard
// against runaway loops. They are separate from monetary spending limits.
const TOKEN_BUDGET = () =>
  Number(process.env.LUKAS_TURN_TOKEN_BUDGET ?? 300_000);
const MAX_MINUTES = () => Number(process.env.LUKAS_TURN_MAX_MINUTEN ?? 25);

/** Warn after this many identical calls. */
const REPEATS = 3;

/** Number of rounds between progress reminders. */
const PROGRESS_INTERVAL = 25;

export type Hint = { role: "system"; content: string };

/** Tokenize arguments for the similarity check. */
function argumentWords(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      // Keep single digits. A page number can be the only difference between two requests.
      .filter((w) => w.length > 1 || /\d/.test(w)),
  );
}

// A new page number or identifier is evidence of a distinct request,
// even if the remaining arguments match earlier calls.
function distinctive(word: string): boolean {
  return /\d/.test(word) || word.length > 12;
}

/** Require both sufficient word overlap and no distinct numbers or identifiers. */
function similar(a: Set<string>, b: Set<string>): boolean {
  if (a.size === 0 && b.size === 0) return true;
  let intersection = 0;
  for (const w of a) if (b.has(w)) intersection++;
  const jaccard =
    a.size + b.size - intersection > 0
      ? intersection / (a.size + b.size - intersection)
      : 0;
  if (jaccard < 0.4) return false;

  for (const w of a) if (!b.has(w) && distinctive(w)) return false;
  for (const w of b) if (!a.has(w) && distinctive(w)) return false;
  return true;
}

export class AgentLoop {
  private seenCounts = new Map<string, number>();
  private warned = new Set<string>();
  private callsByTool = new Map<string, Set<string>[]>();
  private tokens = 0;
  private budgetWarningSent = false;
  private roundIndex = 0;
  /** @deprecated Use startedAt. */
  readonly begonnen = Date.now();
  // Optional external task duration. Normal interactive sessions are unaffected.
  private readonly duration = Number(process.env.LUKAS_TASK_SECONDS) * 1000;
  private checkpoint = 0;
  private lastContinuation?: string;

  // Dispatch through the old hooks so existing subclasses retain their own
  // budgets, round checks and recording logic when used by agentRounds.
  readonly #messages: typeof german | typeof english;

  constructor(language: "de" | "en" = "de", private readonly meteredProject=false) {
    this.#messages = language === "en" ? english : german;
  }

  get startedAt(): number {
    return this.begonnen;
  }
  get usedTokens(): number {
    return this.verbrauchteTokens;
  }
  get roundCount(): number {
    return this.rundenZahl;
  }

  /** Record input and output tokens once after each model response. */
  recordUsage(
    usage?:
      | { inputTokens: number; outputTokens: number }
      | { rein: number; raus: number },
  ): void {
    this.verbucht(
      usage && !("rein" in usage) && "inputTokens" in usage
        ? { rein: usage.inputTokens, raus: usage.outputTokens }
        : usage,
    );
  }

  /** The higher of the elapsed-time and token fractions. A value of 1 triggers a warning. */
  budgetFraction(): number {
    return this.budgetAnteil();
  }
  canContinue(): boolean {
    return this.darfWeiter();
  }
  stopReason(): string | null {
    return this.abbruchGrund();
  }
  nextRound(): number {
    return this.naechsteRunde();
  }
  hitRoundLimit(): boolean {
    return this.notbremseGriff();
  }

  /** Emit advisory hints only when a threshold is crossed. */
  hints(calls: Array<{ name: string; arguments: string }>): Hint[] {
    return this.hinweise(calls);
  }

  remainingMs(): number {
    if(this.meteredProject) return Infinity;
    return Number.isFinite(this.duration) && this.duration > 0
      ? Math.max(0, this.duration - (Date.now() - this.startedAt))
      : Infinity;
  }

  allowContinuation(text: string): boolean {
    const normalized = text.trim().replace(/\s+/g, " ");
    if (this.lastContinuation === normalized || this.remainingMs() < 15000)
      return false;
    this.lastContinuation = normalized;
    return true;
  }

  /** @deprecated Use recordUsage. */
  verbucht(usage?: { rein: number; raus: number }): void {
    if (!usage) return;
    this.tokens += (usage.rein ?? 0) + (usage.raus ?? 0);
  }

  /** @deprecated Use usedTokens. */
  get verbrauchteTokens(): number {
    return this.tokens;
  }

  /** @deprecated Use budgetFraction. */
  budgetAnteil(): number {
    const perTokens = TOKEN_BUDGET() > 0 ? this.tokens / TOKEN_BUDGET() : 0;
    const perTime =
      MAX_MINUTES() > 0
        ? (Date.now() - this.startedAt) / (MAX_MINUTES() * 60_000)
        : 0;
    return Math.max(perTokens, perTime);
  }

  /** @deprecated Use canContinue. */
  darfWeiter(): boolean {
    if(this.meteredProject) return true;
    return (
      this.remainingMs() > 0 &&
      this.roundIndex < EMERGENCY_BRAKE &&
      this.budgetFraction() < 1.5
    );
  }

  /** @deprecated Use stopReason. */
  abbruchGrund(): string | null {
    if (!this.remainingMs()) return this.#messages.deadline;
    if (!this.meteredProject && this.roundIndex >= EMERGENCY_BRAKE)
      return this.#messages.roundLimit(this.roundIndex);
    if (!this.meteredProject && this.budgetFraction() >= 1.5) {
      const minutes = Math.round((Date.now() - this.startedAt) / 60000);
      return this.#messages.budgetStop(this.tokens, minutes);
    }
    return null;
  }

  /** @deprecated Use nextRound. */
  naechsteRunde(): number {
    return this.roundIndex++;
  }

  /** @deprecated Use roundCount. */
  get rundenZahl(): number {
    return this.roundIndex;
  }

  /** @deprecated Use hints. */
  hinweise(calls: Array<{ name: string; arguments: string }>): Hint[] {
    const out: Hint[] = [];
    this.lastContinuation = undefined; // A tool round may have changed the state.
    const left = this.remainingMs();
    // For longer, externally timed tasks, reserve time to correct a first
    // draft. Keep the two-notice limit and never shorten the actual deadline.
    const first = this.duration >= 180_000 ? 0.65 : 0.5;
    const stage = !Number.isFinite(left)
      ? 0
      : left <= this.duration * 0.15
        ? 2
        : left <= this.duration * first
          ? 1
          : 0;
    if (stage > this.checkpoint && left > 0) {
      this.checkpoint = stage;
      out.push({
        role: "system",
        content: this.#messages.timeLeft(Math.floor(left / 1000), stage === 2),
      });
    }

    const inRound = new Set<string>();
    const novel: typeof calls = [];
    for (const a of calls) {
      const key = attemptKey(a);
      if (inRound.has(key)) continue;
      inRound.add(key);
      if (!this.seenCounts.has(key)) novel.push(a);
      const count = (this.seenCounts.get(key) ?? 0) + 1;
      this.seenCounts.set(key, count);

      if (count >= REPEATS && !this.warned.has(key)) {
        this.warned.add(key);
        out.push({
          role: "system",
          content: this.#messages.repeated,
        });
      }
    }

    // Count distinct but nearly identical calls separately from exact repeats.
    for (const a of novel) {
      const key = "similar:" + a.name;
      if (this.warned.has(key)) continue;
      const amount = argumentWords(a.arguments);
      const before = this.callsByTool.get(a.name) ?? [];
      let near = 0;
      for (const m of before) if (similar(m, amount) && ++near === 3) break;
      before.push(amount);
      this.callsByTool.set(a.name, before);

      if (near >= 3) {
        this.callsByTool.delete(a.name);
        this.warned.add(key);
        out.push({
          role: "system",
          content: this.#messages.similar,
        });
      }
    }

    // The first budget warning still leaves time to finish the turn.
    const share = this.budgetFraction();
    if (!this.meteredProject && share >= 1 && !this.budgetWarningSent) {
      this.budgetWarningSent = true;
      const minutes = Math.round((Date.now() - this.startedAt) / 60000);
      out.push({
        role: "system",
        content: this.#messages.budgetWarning(
          this.tokens,
          minutes,
          this.roundIndex,
        ),
      });
    }

    if (this.roundIndex > 0 && this.roundIndex % PROGRESS_INTERVAL === 0) {
      const minutes = Math.round((Date.now() - this.startedAt) / 60000);
      out.push({
        role: "system",
        content: this.#messages.progress(this.roundIndex, minutes),
      });
    }

    // No repeated system strings even if several tools trip the same rule.
    return [...new Map(out.map((item) => [item.content, item])).values()];
  }

  /** @deprecated Use hitRoundLimit. */
  notbremseGriff(): boolean {
    return !this.meteredProject && this.roundIndex >= EMERGENCY_BRAKE;
  }
}

export { AgentLoop as Arbeitsschleife };

// Preserve the existing module API for consumers.
export { EMERGENCY_BRAKE as NOTBREMSE };
export type { Hint as Hinweis };

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import { modelEscalationMessages as localizedCopy } from "../locales/de.ts";
import { type LukasProvider, type ModelRoute } from "./model-router";
import { frontierModels, routePermitted } from "./frontier";
import { tier, type AutoCatalog } from "./auto-selection";

/*
 * Escalation to the strongest model. The automatic choice never starts with a frontier model (Astra,
 * Fable, Opus, Ultra ...): they cost many times over. The normal model does not manage some tasks
 * though: it fails round after round on the same tools, breaks off unfinished or rotates in circles
 * for a long time. SETTING (dashboard): "fragen", the standard, shows a card in the chat and lets a
 * person decide (frontier-consent.ts in the server). Work without a person at the screen then stays
 * with the normal model. "automatisch" switches without asking. "aus" never switches. A change holds
 * for the rest of this move; the next one starts again with the normal model. It is visible in the
 * workflow. PROVIDER: the provider of the normal model comes first. If it has nothing stronger, the
 * next connected provider takes over. LUKAS_MODEL_PRIVACY and LUKAS_ROUTE_POLICY still decide which
 * providers may receive data; a refused route is never chosen. PROTOCOL: Each change is recorded with
 * time, reason, old and new model (last 100, visible in the dashboard). The same escalation in
 * successive rounds counts once.
 */

let candidates: Partial<Record<LukasProvider, string>> = {};

export const ESCALATION_MODES = ["fragen", "automatisch", "aus"] as const;
export type EscalationMode = (typeof ESCALATION_MODES)[number];
export function isEscalationMode(value: unknown): value is EscalationMode {
  return ESCALATION_MODES.includes(value as EscalationMode);
}
let mode: EscalationMode = "fragen";
export function setEscalationMode(value: unknown): void {
  mode = isEscalationMode(value) ? value : "fragen";
}
export function escalationMode(): EscalationMode { return mode; }

export type ModelSwitch = { zeit: string; von: string; nach: string; grund: string; anbieterGewechselt: boolean };
const LOG_MAX = 100;
const SAME_WINDOW_MS = 10 * 60_000;
let log: ModelSwitch[] = [];
let observer: ((w: ModelSwitch) => void) | null = null;

/** Last model change, latest first. */
export function modelSwitchLog(): readonly ModelSwitch[] {
  return [...log].reverse();
}
/** Additional report to the outside (e.g. to the server log). */
export function atModelSwitch(f: ((w: ModelSwitch) => void) | null): void {
  observer = f;
}
export function emptyModelSwitchLog(): void {
  log = [];
}

/** Record a change, whether Lukas switched on its own or a person allowed it. */
export function logModelSwitch(sourceValue: ModelRoute, after: ModelRoute, reasonValue: string, nowValue = Date.now()): void {
  const v = `${sourceValue.provider}:${sourceValue.model}`, z = `${after.provider}:${after.model}`;
  const last = log[log.length - 1];
  if (last && last.von === v && last.nach === z && nowValue - Date.parse(last.zeit) < SAME_WINDOW_MS) return;
  const w: ModelSwitch = { zeit: new Date(nowValue).toISOString(), von: v, nach: z, grund: reasonValue, anbieterGewechselt: sourceValue.provider !== after.provider };
  log.push(w);
  if (log.length > LOG_MAX) log = log.slice(-LOG_MAX);
  try { observer?.(w); } catch { /* Melden darf die Antwort nie aufhalten */ }
}

/** The strongest model per connected provider. */
export function premiumCandidates(catalog: AutoCatalog): Partial<Record<LukasProvider, string>> {
  const out: Partial<Record<LukasProvider, string>> = {};
  for (const provider of catalog) {
    const strongest = frontierModels([provider])[0];
    if (strongest) out[provider.id] = strongest.spec;
  }
  return out;
}

export function setPremiumCandidates(k: Partial<Record<LukasProvider, string>>): void {
  candidates = Object.freeze({ ...k });
}
export function premiumCandidatesNow(): Partial<Record<LukasProvider, string>> {
  return candidates;
}

export type Difficulty = {
  /** The task itself already needs the top level (task-demand.ts). */
  schwer?: boolean;
  /** Rounds in a row in which tools failed. */
  fehlrunden?: number;
  /** How often the server had to "work on" */
  weiterHinweise?: number;
  /** Current round of this move. */
  runde?: number;
};

export const ESCALATION_FROM_FAILED_ROUNDS = 2;
export const ESCALATION_FROM_ROUND = 25;

/**
 * A browser round may wait on the operator or the site. Count only errors the
 * model can fix (invalid arguments or an ambiguous first target) and consecutive unfinished replies.
 * No amount of page text or successful clicks is evidence for premium.
 */
export class BrowserProgress {
  private failures = 0;
  private unfinished = 0;
  private blocked = false;

  get waitingForInput(): boolean { return this.blocked; }

  tools(total: number, invalid: number, blocked: boolean): void {
    this.failures = total > 0 && invalid === total ? this.failures + 1 : 0;
    this.unfinished = 0;
    this.blocked = blocked && invalid !== total;
  }

  continued(): void {
    this.failures = 0;
    if (!this.blocked) this.unfinished++;
  }

  difficulty(): Difficulty {
    return { fehlrunden: this.failures, weiterHinweise: this.unfinished >= 2 ? this.unfinished : 0 };
  }
}

export type EscalationCause = "schwer" | "fehlrunden" | "unfertig" | "lang";
/**
 * First the larger normal model, then the question for a frontier one. A task that looked small and
 * gets stuck was estimated too low: the large model of the provider takes over for the rest of the
 * turn and starts with a clean slate. Only if that one gets stuck too, a frontier model comes up.
 */
export class ModelSteps {
  private raised?: Required<Pick<Difficulty, "fehlrunden" | "weiterHinweise" | "runde">>;

  next(routeFor: (stuck: boolean) => ModelRoute, now: Difficulty): { route: ModelRoute; difficulty: Difficulty; raised: boolean } {
    const seen = { fehlrunden: now.fehlrunden ?? 0, weiterHinweise: now.weiterHinweise ?? 0, runde: now.runde ?? 0 };
    if (this.raised) {
      // A round that worked resets the count of failures.
      this.raised.fehlrunden = Math.min(this.raised.fehlrunden, seen.fehlrunden);
      this.raised.weiterHinweise = Math.min(this.raised.weiterHinweise, seen.weiterHinweise);
      return {
        route: routeFor(true), raised: false,
        difficulty: { schwer: now.schwer, fehlrunden: seen.fehlrunden - this.raised.fehlrunden, weiterHinweise: seen.weiterHinweise - this.raised.weiterHinweise, runde: seen.runde - this.raised.runde },
      };
    }
    const route = routeFor(false);
    if (escalationCause({ ...now, schwer: false })) {
      const larger = routeFor(true);
      if (larger.provider !== route.provider || larger.model !== route.model) {
        this.raised = seen;
        logModelSwitch(route, larger, escalationReason({ ...now, schwer: false }) ?? "");
        return { route: larger, difficulty: { schwer: now.schwer }, raised: true };
      }
    }
    return { route, difficulty: now, raised: false };
  }
}

/** What makes this task hard, or null while it is not (yet). */
export function escalationCause(s: Difficulty): EscalationCause | null {
  if ((s.fehlrunden ?? 0) >= ESCALATION_FROM_FAILED_ROUNDS) return "fehlrunden";
  if ((s.weiterHinweise ?? 0) >= 1) return "unfertig";
  if ((s.runde ?? 0) >= ESCALATION_FROM_ROUND) return "lang";
  return s.schwer ? "schwer" : null;
}
/** The same in words, for the history. */
export function escalationReason(s: Difficulty): string | null {
  switch (escalationCause(s)) {
    case "fehlrunden": return `${s.fehlrunden} Runden in Folge gescheitert`;
    case "unfertig": return localizedCopy.escalationReasonAnswerWasUnfinished;
    case "lang": return localizedCopy.escalationReasonAlreadyRoundsWithoutCompletion(`${s.runde}`);
    case "schwer": return localizedCopy.escalationReasonDemandingTask;
    default: return null;
  }
}

/**
 * Strongest permitted route for a hard-looking task. The own provider comes first (same tool format,
 * same cache), then the other connected ones. null: Lukas may not switch on its own, no reason, already premium or nothing stronger.
 */
export function escalatedRoute(route: ModelRoute, s: Difficulty, category = "sonstige"): ModelRoute | null {
  if (mode !== "automatisch") return null;
  const reasonValue = escalationReason(s);
  if (!reasonValue) return null;
  const now = tier(route.model);
  if (now === "premium") return null;
  const specs = [candidates[route.provider], ...Object.entries(candidates).filter(([id]) => id !== route.provider).map(([, spec]) => spec)];
  for (const spec of specs) {
    if (!spec) continue;
    const i = spec.indexOf(":");
    const provider = spec.slice(0, i) as LukasProvider;
    const model = spec.slice(i + 1);
    if (provider === route.provider && model === route.model) continue;
    // Another provider only for a real step up, never sideways.
    if (provider !== route.provider && now === "gross" && tier(model) !== "premium") continue;
    const newValue: ModelRoute = { provider, model, profile: route.profile, reason: `Eskalation (${reasonValue})` };
    if (!routePermitted(newValue, category)) continue;
    logModelSwitch(route, newValue, reasonValue);
    return newValue;
  }
  return null;
}

// Preserve the existing module API for consumers.
export type { ModelSwitch as ModellWechsel };
export { modelSwitchLog as modellWechselProtokoll };
export { atModelSwitch as beiModellWechsel };
export { emptyModelSwitchLog as leereModellWechselProtokoll };
export { premiumCandidates as premiumKandidaten };
export { setPremiumCandidates as setzePremiumKandidaten };
export { premiumCandidatesNow as premiumKandidatenJetzt };
export type { Difficulty as Schwierigkeit };
export { ESCALATION_FROM_FAILED_ROUNDS as ESKALATION_AB_FEHLRUNDEN };
export { ESCALATION_FROM_ROUND as ESKALATION_AB_RUNDE };
export { escalationReason as eskalationsGrund };
export { escalatedRoute as eskalierteRoute };

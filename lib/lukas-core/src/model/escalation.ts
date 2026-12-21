// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { modelEscalationMessages as localizedCopy } from "../locales/de.ts";
import type { LukasProvider, ModelRoute } from "./model-router";
import { tier, version, type AutoCatalog } from "./auto-selection";

/*
 * Escalation to premium models — only if the operator allows it. The automatic choice never takes a
 * premium model (Astra, Fable, Ultra, Deep Think ...): which cost many times over. However, the
 * normal model does not manage some tasks – it fails round after round on the same tools, breaks off
 * unfinished or rotates in circles for a long time. If you want to, the dashboard unlocks then Lukas
 * switches to the strongest model of a connected provider by itself. Standard: off. Changed only for
 * the rest of this move; the next one starts again with the normal model. The change is visible in
 * the workflow. PROVIDER RESISTS: By default, the escalation remains with the provider of the normal
 * model. Data is thus never sent to a provider that the operator has not chosen for this task (data
 * protection, order processing). If this provider does not have a stronger model, it will not
 * change. The operator must allow the change to another connected provider. PROTOCOL: Each change is
 * recorded with time, reason, old and new model (last 100, visible in the dashboard). The same
 * escalation in successive rounds counts once.
 */

let allowed = false;
let providerSwitchAllowed = false;
let candidates: Partial<Record<LukasProvider, string>> = {};

export function setEscalationAllowed(value: unknown): void {
  allowed = value === true;
}
export function escalationAllowed(): boolean {
  return allowed;
}
export function setProviderSwitchAllowed(value: unknown): void {
  providerSwitchAllowed = value === true;
}
export function providerSwitchIsAllowed(): boolean {
  return providerSwitchAllowed;
}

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

function logForAgent(sourceValue: ModelRoute, after: ModelRoute, reasonValue: string, nowValue = Date.now()): void {
  const v = `${sourceValue.provider}:${sourceValue.model}`, z = `${after.provider}:${after.model}`;
  const last = log[log.length - 1];
  if (last && last.von === v && last.nach === z && nowValue - Date.parse(last.zeit) < SAME_WINDOW_MS) return;
  const w: ModelSwitch = { zeit: new Date(nowValue).toISOString(), von: v, nach: z, grund: reasonValue, anbieterGewechselt: sourceValue.provider !== after.provider };
  log.push(w);
  if (log.length > LOG_MAX) log = log.slice(-LOG_MAX);
  try { observer?.(w); } catch { /* Melden darf die Antwort nie aufhalten */ }
}

const NOT_CHAT = /(embed|tts|whisper|transcribe|audio|realtime|dall-e|image|imagen|moderation|search|deep-research|live|computer-use|robotics|guard|rerank|ocr|instruct|aqa|veo|lyria)/i;
const UNSTABLE = /(preview|exp|experimental|beta|alpha)/i;

function latest(ids: string[]): string | undefined {
  const comparison = (a: string, b: string) => {
    const va = version(a), vb = version(b);
    for (let i = 0; i < Math.max(va.length, vb.length); i++) {
      const d = (vb[i] ?? 0) - (va[i] ?? 0);
      if (d) return d;
    }
    return a.length - b.length;
  };
  const stable = ids.filter((m) => !UNSTABLE.test(m));
  return (stable.length ? stable : ids).sort(comparison)[0];
}

/** The strongest model per connected provider: Premium, otherwise the latest big one. */
export function premiumCandidates(catalog: AutoCatalog): Partial<Record<LukasProvider, string>> {
  const out: Partial<Record<LukasProvider, string>> = {};
  for (const a of catalog) {
    if (!a.verbunden) continue;
    const ids = a.modelle.map((m) => m.id).filter((m) => m && !NOT_CHAT.test(m.split("/").pop()!));
    const premium = latest(ids.filter((m) => tier(m) === "premium"));
    const gross = latest(ids.filter((m) => tier(m) === "gross"));
    const choice = premium ?? gross;
    if (choice) out[a.id] = `${a.id}:${choice}`;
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
  /** Rounds in a row in which tools failed. */
  fehlrunden?: number;
  /** How often the server had to "work on" */
  weiterHinweise?: number;
  /** Current round of this move. */
  runde?: number;
};

export const ESCALATION_FROM_FAILED_ROUNDS = 2;
export const ESCALATION_FROM_ROUND = 25;

/** Why escalate – or zero, if the task is not (yet) difficult. */
export function escalationReason(s: Difficulty): string | null {
  if ((s.fehlrunden ?? 0) >= ESCALATION_FROM_FAILED_ROUNDS) return `${s.fehlrunden} Runden in Folge gescheitert`;
  if ((s.weiterHinweise ?? 0) >= 1) return localizedCopy.escalationReasonAnswerWasUnfinished;
  if ((s.runde ?? 0) >= ESCALATION_FROM_ROUND) return localizedCopy.escalationReasonAlreadyRoundsWithoutCompletion(`${s.runde}`);
  return null;
}

/**
 * Premium route for a hard-looking task. Same provider (same tool format, same cache, no new data
 * recommender); another connected only if the operator has allowed the change of provider. null: not
 * allowed, no reason, no candidate or already premium.
 */
export function escalatedRoute(route: ModelRoute, s: Difficulty): ModelRoute | null {
  if (!allowed) return null;
  const reasonValue = escalationReason(s);
  if (!reasonValue) return null;
  if (tier(route.model) === "premium") return null;
  const spec = candidates[route.provider] ?? (providerSwitchAllowed ? Object.values(candidates)[0] : undefined);
  if (!spec) return null;
  const i = spec.indexOf(":");
  const provider = spec.slice(0, i) as LukasProvider;
  const model = spec.slice(i + 1);
  if (provider === route.provider && model === route.model) return null;
  if (provider !== route.provider && !providerSwitchAllowed) return null;
  const newValue: ModelRoute = { provider, model, profile: route.profile, reason: `Eskalation (${reasonValue})` };
  logForAgent(route, newValue, reasonValue);
  return newValue;
}

// Preserve the existing module API for consumers.
export { setEscalationAllowed as setzeEskalationErlaubt };
export { escalationAllowed as eskalationErlaubt };
export { setProviderSwitchAllowed as setzeAnbieterWechselErlaubt };
export { providerSwitchIsAllowed as anbieterWechselIstErlaubt };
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

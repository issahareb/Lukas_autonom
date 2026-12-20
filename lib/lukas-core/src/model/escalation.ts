// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { LukasProvider, ModelRoute } from "./model-router";
import { stufe, version, type AutoKatalog } from "./auto-selection";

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

let erlaubt = false;
let anbieterWechselErlaubt = false;
let kandidaten: Partial<Record<LukasProvider, string>> = {};

export function setzeEskalationErlaubt(wert: unknown): void {
  erlaubt = wert === true;
}
export function eskalationErlaubt(): boolean {
  return erlaubt;
}
export function setzeAnbieterWechselErlaubt(wert: unknown): void {
  anbieterWechselErlaubt = wert === true;
}
export function anbieterWechselIstErlaubt(): boolean {
  return anbieterWechselErlaubt;
}

export type ModellWechsel = { zeit: string; von: string; nach: string; grund: string; anbieterGewechselt: boolean };
const PROTOKOLL_MAX = 100;
const GLEICH_FENSTER_MS = 10 * 60_000;
let protokoll: ModellWechsel[] = [];
let beobachter: ((w: ModellWechsel) => void) | null = null;

/** Last model change, latest first. */
export function modellWechselProtokoll(): readonly ModellWechsel[] {
  return [...protokoll].reverse();
}
/** Additional report to the outside (e.g. to the server log). */
export function beiModellWechsel(f: ((w: ModellWechsel) => void) | null): void {
  beobachter = f;
}
export function leereModellWechselProtokoll(): void {
  protokoll = [];
}

function protokolliere(von: ModelRoute, nach: ModelRoute, grund: string, jetzt = Date.now()): void {
  const v = `${von.provider}:${von.model}`, z = `${nach.provider}:${nach.model}`;
  const letzter = protokoll[protokoll.length - 1];
  if (letzter && letzter.von === v && letzter.nach === z && jetzt - Date.parse(letzter.zeit) < GLEICH_FENSTER_MS) return;
  const w: ModellWechsel = { zeit: new Date(jetzt).toISOString(), von: v, nach: z, grund, anbieterGewechselt: von.provider !== nach.provider };
  protokoll.push(w);
  if (protokoll.length > PROTOKOLL_MAX) protokoll = protokoll.slice(-PROTOKOLL_MAX);
  try { beobachter?.(w); } catch { /* Melden darf die Antwort nie aufhalten */ }
}

const NICHT_CHAT = /(embed|tts|whisper|transcribe|audio|realtime|dall-e|image|imagen|moderation|search|deep-research|live|computer-use|robotics|guard|rerank|ocr|instruct|aqa|veo|lyria)/i;
const UNSTABIL = /(preview|exp|experimental|beta|alpha)/i;

function neuestes(ids: string[]): string | undefined {
  const vergleich = (a: string, b: string) => {
    const va = version(a), vb = version(b);
    for (let i = 0; i < Math.max(va.length, vb.length); i++) {
      const d = (vb[i] ?? 0) - (va[i] ?? 0);
      if (d) return d;
    }
    return a.length - b.length;
  };
  const stabil = ids.filter((m) => !UNSTABIL.test(m));
  return (stabil.length ? stabil : ids).sort(vergleich)[0];
}

/** The strongest model per connected provider: Premium, otherwise the latest big one. */
export function premiumKandidaten(katalog: AutoKatalog): Partial<Record<LukasProvider, string>> {
  const out: Partial<Record<LukasProvider, string>> = {};
  for (const a of katalog) {
    if (!a.verbunden) continue;
    const ids = a.modelle.map((m) => m.id).filter((m) => m && !NICHT_CHAT.test(m.split("/").pop()!));
    const premium = neuestes(ids.filter((m) => stufe(m) === "premium"));
    const gross = neuestes(ids.filter((m) => stufe(m) === "gross"));
    const wahl = premium ?? gross;
    if (wahl) out[a.id] = `${a.id}:${wahl}`;
  }
  return out;
}

export function setzePremiumKandidaten(k: Partial<Record<LukasProvider, string>>): void {
  kandidaten = Object.freeze({ ...k });
}
export function premiumKandidatenJetzt(): Partial<Record<LukasProvider, string>> {
  return kandidaten;
}

export type Schwierigkeit = {
  /** Rounds in a row in which tools failed. */
  fehlrunden?: number;
  /** How often the server had to "work on" */
  weiterHinweise?: number;
  /** Current round of this move. */
  runde?: number;
};

export const ESKALATION_AB_FEHLRUNDEN = 2;
export const ESKALATION_AB_RUNDE = 25;

/** Why escalate – or zero, if the task is not (yet) difficult. */
export function eskalationsGrund(s: Schwierigkeit): string | null {
  if ((s.fehlrunden ?? 0) >= ESKALATION_AB_FEHLRUNDEN) return `${s.fehlrunden} Runden in Folge gescheitert`;
  if ((s.weiterHinweise ?? 0) >= 1) return "Antwort blieb unfertig";
  if ((s.runde ?? 0) >= ESKALATION_AB_RUNDE) return `schon ${s.runde} Runden ohne Abschluss`;
  return null;
}

/**
 * Premium route for a hard-looking task. Same provider (same tool format, same cache, no new data
 * recommender); another connected only if the operator has allowed the change of provider. null: not
 * allowed, no reason, no candidate or already premium.
 */
export function eskalierteRoute(route: ModelRoute, s: Schwierigkeit): ModelRoute | null {
  if (!erlaubt) return null;
  const grund = eskalationsGrund(s);
  if (!grund) return null;
  if (stufe(route.model) === "premium") return null;
  const spec = kandidaten[route.provider] ?? (anbieterWechselErlaubt ? Object.values(kandidaten)[0] : undefined);
  if (!spec) return null;
  const i = spec.indexOf(":");
  const provider = spec.slice(0, i) as LukasProvider;
  const model = spec.slice(i + 1);
  if (provider === route.provider && model === route.model) return null;
  if (provider !== route.provider && !anbieterWechselErlaubt) return null;
  const neu: ModelRoute = { provider, model, profile: route.profile, reason: `Eskalation (${grund})` };
  protokolliere(route, neu, grund);
  return neu;
}

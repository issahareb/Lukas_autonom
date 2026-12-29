// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
/*
 * Automatic model selection from the live catalogue. Fixed model names in the code become obsolete
 * with each new model generation. Instead, Lukas asks the connected provider which models are
 * available and decides by task according to rules: almost -> latest small model (mini, nano, haiku,
 * flash, luna ...) general, vision -> latest medium model (sonnet, terra, standard model ...)
 * reasoning, code, long_ctx -> latest large model (pro, sol ...). Frontier models (astra, fable, opus,
 * ultra, deep-think ...) are never the starting choice: a person allows them on the card in the chat
 * (frontier.ts) or picks them in the dashboard. Preview and
 * experimental models only come to the train if there is nothing stable in the stage; dated snap-in
 * jaws lose to new aliases. The result is in memory and only applies if neither variable nor
 * dashboard set anything (priority see model choice.ts).If the catalog fails, the last choice or the
 * default remains in the code.
 */
import type { ModelProfile } from "./model-router";

export type AutoProvider = "openai" | "anthropic" | "google" | "local";
export type AutoCatalog = Array<{ id: AutoProvider; verbunden: boolean; modelle: Array<{ id: string }> }>;
export type AutoChoice = Partial<Record<ModelProfile, string>>;

type Tier = "klein" | "mittel" | "gross" | "premium";

// Order in which a connected provider comes to train.
const ORDER: AutoProvider[] = ["openai", "anthropic", "google", "local"];

const NOT_CHAT =
  /(embed|tts|whisper|transcribe|audio|realtime|dall-e|image|imagen|moderation|search|davinci|babbage|live|computer-use|robotics|guard|rerank|ocr|codex|instruct|aqa|veo|lyria)/i;
const PREMIUM = /(astra|fable|mythos|\bopus\b|\bcarbon\b|ultra|deep-?think|deep-research|-max\b|o\d+-pro|gpt-[\d.]+-pro)/i;
const SMALL = /(nano|(?<!ge)mini|haiku|flash|lite|luna|small|tiny)/i;
const GROSS = /(\bpro\b|-pro\b|\bsol\b|-sol\b|large|o\d\b|o\d-)/i;
const UNSTABLE = /(preview|exp|experimental|beta|alpha|latest)/i;
const DATED = /(\d{4}-\d{2}-\d{2}|\d{8}|-\d{4}$|-\d{3,4}-)/;

function shortName(id: string): string {
  // OpenRouter & Co.: "anthropic/claude-sonnet-4.6" -> "claude-sonnet-4.6"
  return id.split("/").pop()!.toLowerCase();
}

export function tier(id: string): Tier {
  const n = shortName(id);
  if (PREMIUM.test(n)) return "premium";
  if (SMALL.test(n)) return "klein";
  if (GROSS.test(n)) return "gross";
  return "mittel";
}

/** Version number from the name: "gpt-6.3-luna" -> [6,3], "claude-opus-4-6" ->[4,6]. */
export function version(id: string): number[] {
  const withoutDatum = shortName(id).replace(/\d{4}-?\d{2}-?\d{2}/g, "");
  const m = /\d+(?:[.-]\d{1,2}(?!\d))*/.exec(withoutDatum);
  if (!m) return [0];
  return m[0].split(/[.-]/).map((x) => Number(x)).filter((x) => Number.isFinite(x)).slice(0, 3);
}

function compareVersion(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/** Positive if a is better (newer, more stable) than b. */
function better(a: string, b: string): number {
  const v = compareVersion(version(a), version(b));
  if (v) return v;
  const stable = (id: string) => (UNSTABLE.test(shortName(id)) ? 0 : 2) + (DATED.test(shortName(id)) ? 0 : 1);
  const s = stable(a) - stable(b);
  if (s) return s;
  return b.length - a.length; // Kuerzer alias before long variant
}

/** Text models that can hold a conversation. */
export function isChatModel(id: string): boolean { return !NOT_CHAT.test(shortName(id)); }

export function latest(ids: string[]): string | undefined {
  // Preview/experimental models only if there is nothing stable in the stage.
  const stable = ids.filter((id) => !UNSTABLE.test(shortName(id)));
  return [...(stable.length ? stable : ids)].sort((a, b) => better(b, a))[0];
}

const GOAL: Record<ModelProfile, Tier[]> = {
  fast: ["klein", "mittel", "gross"],
  general: ["mittel", "gross", "klein"],
  vision: ["mittel", "gross", "klein"],
  reasoning: ["gross", "mittel", "klein"],
  code: ["gross", "mittel", "klein"],
  long_context: ["gross", "mittel", "klein"],
};

/** If one model of the first connected provider with model list is selected for each task. */
export function automaticChoice(catalog: AutoCatalog, preferred?: AutoProvider): AutoChoice {
  const order = preferred ? [preferred, ...ORDER.filter((a) => a !== preferred)] : ORDER;
  for (const id of order) {
    const a = catalog.find((k) => k.id === id);
    if (!a?.verbunden) continue;
    const candidates = a.modelle.map((m) => m.id).filter((m) => m && !NOT_CHAT.test(shortName(m)));
    if (!candidates.length) continue;
    const perTier = new Map<Tier, string[]>();
    for (const m of candidates) {
      const s = tier(m);
      perTier.set(s, [...(perTier.get(s) ?? []), m]);
    }
    const choice: AutoChoice = {};
    for (const [profile, stages] of Object.entries(GOAL) as Array<[ModelProfile, Tier[]]>) {
      for (const s of stages) {
        const m = latest(perTier.get(s) ?? []);
        if (m) { choice[profile] = `${id}:${m}`; break; }
      }
    }
    if (Object.keys(choice).length) return choice;
  }
  return {};
}

let current: AutoChoice = {};
export function setAutoChoice(choice: AutoChoice): void {
  current = Object.freeze({ ...choice }) as AutoChoice;
}
export function autoChoiceNow(): AutoChoice {
  return current;
}

// Preserve the existing module API for consumers.
export type { AutoProvider as AutoAnbieter };
export type { AutoCatalog as AutoKatalog };
export type { AutoChoice as AutoWahl };
export { tier as stufe };
export { automaticChoice as automatischeWahl };
export { setAutoChoice as setzeAutoWahl };
export { autoChoiceNow as autoWahlJetzt };

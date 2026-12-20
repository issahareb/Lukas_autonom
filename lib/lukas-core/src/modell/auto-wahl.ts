// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Automatic model selection from the live catalogue. Fixed model names in the code become obsolete
 * with each new model generation. Instead, Lukas asks the connected provider which models are
 * available and decides by task according to rules: almost -> latest small model (mini, nano, haiku,
 * flash, luna ...) general, vision -> latest medium model (sonnet, terra, standard model ...)
 * reasoning, code, long_ctx -> latest top model (opus, pro, sol ...) Premium levels (astra, fable,
 * ultra, deep-think ...) If you want it, you can choose it in the dashboard. Preview and
 * experimental models only come to the train if there is nothing stable in the stage; dated snap-in
 * jaws lose to new aliases. The result is in memory and only applies if neither variable nor
 * dashboard set anything (priority see model choice.ts).If the catalog fails, the last choice or the
 * default remains in the code.
 */
import type { ModelProfile } from "./model-router";

export type AutoAnbieter = "openai" | "anthropic" | "google" | "local";
export type AutoKatalog = Array<{ id: AutoAnbieter; verbunden: boolean; modelle: Array<{ id: string }> }>;
export type AutoWahl = Partial<Record<ModelProfile, string>>;

type Stufe = "klein" | "mittel" | "gross" | "premium";

// Order in which a connected provider comes to train.
const REIHENFOLGE: AutoAnbieter[] = ["openai", "anthropic", "google", "local"];

const NICHT_CHAT =
  /(embed|tts|whisper|transcribe|audio|realtime|dall-e|image|imagen|moderation|search|davinci|babbage|live|computer-use|robotics|guard|rerank|ocr|codex|instruct|aqa|veo|lyria)/i;
const PREMIUM = /(astra|fable|ultra|deep-?think|deep-research|-max\b|o\d+-pro|gpt-[\d.]+-pro)/i;
const KLEIN = /(nano|(?<!ge)mini|haiku|flash|lite|luna|small|tiny)/i;
const GROSS = /(opus|\bpro\b|-pro\b|\bsol\b|-sol\b|large|o\d\b|o\d-)/i;
const UNSTABIL = /(preview|exp|experimental|beta|alpha|latest)/i;
const DATIERT = /(\d{4}-\d{2}-\d{2}|\d{8}|-\d{4}$|-\d{3,4}-)/;

function kurzname(id: string): string {
  // OpenRouter & Co.: "anthropic/claude-sonnet-4.6" -> "claude-sonnet-4.6"
  return id.split("/").pop()!.toLowerCase();
}

export function stufe(id: string): Stufe {
  const n = kurzname(id);
  if (PREMIUM.test(n)) return "premium";
  if (KLEIN.test(n)) return "klein";
  if (GROSS.test(n)) return "gross";
  return "mittel";
}

/** Version number from the name: "gpt-6.3-luna" -> [6,3], "claude-opus-4-6" ->[4,6]. */
export function version(id: string): number[] {
  const ohneDatum = kurzname(id).replace(/\d{4}-?\d{2}-?\d{2}/g, "");
  const m = /\d+(?:[.-]\d{1,2}(?!\d))*/.exec(ohneDatum);
  if (!m) return [0];
  return m[0].split(/[.-]/).map((x) => Number(x)).filter((x) => Number.isFinite(x)).slice(0, 3);
}

function vergleicheVersion(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/** Positive if a is better (newer, more stable) than b. */
function besser(a: string, b: string): number {
  const v = vergleicheVersion(version(a), version(b));
  if (v) return v;
  const stabil = (id: string) => (UNSTABIL.test(kurzname(id)) ? 0 : 2) + (DATIERT.test(kurzname(id)) ? 0 : 1);
  const s = stabil(a) - stabil(b);
  if (s) return s;
  return b.length - a.length; // Kuerzer alias before long variant
}

function neuestes(ids: string[]): string | undefined {
  // Preview/experimental models only if there is nothing stable in the stage.
  const stabil = ids.filter((id) => !UNSTABIL.test(kurzname(id)));
  return [...(stabil.length ? stabil : ids)].sort((a, b) => besser(b, a))[0];
}

const ZIEL: Record<ModelProfile, Stufe[]> = {
  fast: ["klein", "mittel", "gross"],
  general: ["mittel", "gross", "klein"],
  vision: ["mittel", "gross", "klein"],
  reasoning: ["gross", "mittel", "klein"],
  code: ["gross", "mittel", "klein"],
  long_context: ["gross", "mittel", "klein"],
};

/** If one model of the first connected provider with model list is selected for each task. */
export function automatischeWahl(katalog: AutoKatalog, bevorzugt?: AutoAnbieter): AutoWahl {
  const reihenfolge = bevorzugt ? [bevorzugt, ...REIHENFOLGE.filter((a) => a !== bevorzugt)] : REIHENFOLGE;
  for (const id of reihenfolge) {
    const a = katalog.find((k) => k.id === id);
    if (!a?.verbunden) continue;
    const kandidaten = a.modelle.map((m) => m.id).filter((m) => m && !NICHT_CHAT.test(kurzname(m)));
    if (!kandidaten.length) continue;
    const jeStufe = new Map<Stufe, string[]>();
    for (const m of kandidaten) {
      const s = stufe(m);
      jeStufe.set(s, [...(jeStufe.get(s) ?? []), m]);
    }
    const wahl: AutoWahl = {};
    for (const [profil, stufen] of Object.entries(ZIEL) as Array<[ModelProfile, Stufe[]]>) {
      for (const s of stufen) {
        const m = neuestes(jeStufe.get(s) ?? []);
        if (m) { wahl[profil] = `${id}:${m}`; break; }
      }
    }
    if (Object.keys(wahl).length) return wahl;
  }
  return {};
}

let aktuell: AutoWahl = {};
export function setzeAutoWahl(wahl: AutoWahl): void {
  aktuell = Object.freeze({ ...wahl }) as AutoWahl;
}
export function autoWahlJetzt(): AutoWahl {
  return aktuell;
}

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Automatische Modellwahl aus dem Live-Katalog.
 *
 * Fest eingetragene Modellnamen im Code veralten mit jeder neuen
 * Modellgeneration. Stattdessen fragt Lukas den verbundenen Anbieter, welche
 * Modelle es gibt, und waehlt je Aufgabe nach Regeln:
 *
 *   fast                       -> neuestes kleines Modell (mini, nano, haiku, flash, luna …)
 *   general, vision            -> neuestes mittleres Modell (sonnet, terra, Standardmodell …)
 *   reasoning, code, long_ctx  -> neuestes Spitzenmodell (opus, pro, sol …)
 *
 * Premium-Stufen (astra, fable, ultra, deep-think …) waehlt die Automatik nie,
 * weil sie ein Vielfaches kosten; wer sie will, waehlt sie im Dashboard.
 * Vorschau- und Experimentalmodelle kommen nur zum Zug, wenn es in der Stufe
 * nichts Stabiles gibt; datierte Schnappschuesse verlieren gegen gleich neue
 * Aliase.
 *
 * Das Ergebnis liegt im Arbeitsspeicher und gilt nur, wenn weder Variable noch
 * Dashboard etwas festlegen (Vorrang siehe modellwahl.ts). Faellt der Katalog
 * aus, bleibt die letzte Wahl bzw. der Standard im Code.
 */
import type { ModelProfile } from "./model-router";

export type AutoAnbieter = "openai" | "anthropic" | "google" | "local";
export type AutoKatalog = Array<{ id: AutoAnbieter; verbunden: boolean; modelle: Array<{ id: string }> }>;
export type AutoWahl = Partial<Record<ModelProfile, string>>;

type Stufe = "klein" | "mittel" | "gross" | "premium";

// Reihenfolge, in der ein verbundener Anbieter zum Zug kommt.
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

/** Versionsnummer aus dem Namen: "gpt-6.3-luna" -> [6,3], "claude-opus-4-6" -> [4,6]. */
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

/** Positiv, wenn a besser (neuer, stabiler) ist als b. */
function besser(a: string, b: string): number {
  const v = vergleicheVersion(version(a), version(b));
  if (v) return v;
  const stabil = (id: string) => (UNSTABIL.test(kurzname(id)) ? 0 : 2) + (DATIERT.test(kurzname(id)) ? 0 : 1);
  const s = stabil(a) - stabil(b);
  if (s) return s;
  return b.length - a.length; // kuerzerer Alias vor langer Variante
}

function neuestes(ids: string[]): string | undefined {
  // Vorschau-/Experimentalmodelle nur, wenn es in der Stufe nichts Stabiles gibt.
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

/** Waehlt je Aufgabe ein Modell des ersten verbundenen Anbieters mit Modellliste. */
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

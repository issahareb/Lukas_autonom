// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { LukasProvider, ModelRoute } from "./model-router";
import { stufe, version, type AutoKatalog } from "./auto-wahl";

/*
 * Eskalation auf Premium-Modelle — nur, wenn der Betreiber es erlaubt.
 *
 * Die automatische Wahl nimmt nie ein Premium-Modell (Astra, Fable, Ultra,
 * Deep Think …): die kosten ein Vielfaches. Manche Aufgaben schafft das
 * normale Modell aber nicht — es scheitert Runde um Runde an denselben
 * Werkzeugen, bricht unfertig ab oder dreht sich lange im Kreis. Wer das
 * moechte, schaltet im Dashboard frei, dass Lukas dann von selbst auf das
 * staerkste Modell eines verbundenen Anbieters wechselt. Standard: aus.
 *
 * Gewechselt wird nur fuer den Rest DIESES Zuges; der naechste beginnt wieder
 * beim normalen Modell. Der Wechsel ist im Arbeitsverlauf sichtbar.
 *
 * ANBIETER BLEIBT: Standardmaessig bleibt die Eskalation beim Anbieter des
 * normalen Modells. Daten gehen damit nie an einen Anbieter, den der Betreiber
 * fuer diese Aufgabe nicht gewaehlt hat (Datenschutz, Auftragsverarbeitung).
 * Hat dieser Anbieter kein staerkeres Modell, wird nicht gewechselt. Den
 * Wechsel zu einem anderen verbundenen Anbieter muss der Betreiber eigens
 * erlauben.
 *
 * PROTOKOLL: Jeder Wechsel wird mit Zeit, Grund, altem und neuem Modell
 * festgehalten (letzte 100, im Dashboard sichtbar). Dieselbe Eskalation in
 * aufeinanderfolgenden Runden zaehlt einmal.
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

/** Letzte Modellwechsel, neueste zuerst. */
export function modellWechselProtokoll(): readonly ModellWechsel[] {
  return [...protokoll].reverse();
}
/** Zusaetzlich nach aussen melden (z. B. ins Server-Log). */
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

/** Staerkstes Modell je verbundenem Anbieter: Premium, sonst das neueste grosse. */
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
  /** Runden in Folge, in denen Werkzeuge scheiterten. */
  fehlrunden?: number;
  /** Wie oft der Server schon "arbeite weiter" nachschieben musste. */
  weiterHinweise?: number;
  /** Aktuelle Runde dieses Zuges. */
  runde?: number;
};

export const ESKALATION_AB_FEHLRUNDEN = 2;
export const ESKALATION_AB_RUNDE = 25;

/** Warum eskaliert wird — oder null, wenn die Aufgabe (noch) nicht schwer wirkt. */
export function eskalationsGrund(s: Schwierigkeit): string | null {
  if ((s.fehlrunden ?? 0) >= ESKALATION_AB_FEHLRUNDEN) return `${s.fehlrunden} Runden in Folge gescheitert`;
  if ((s.weiterHinweise ?? 0) >= 1) return "Antwort blieb unfertig";
  if ((s.runde ?? 0) >= ESKALATION_AB_RUNDE) return `schon ${s.runde} Runden ohne Abschluss`;
  return null;
}

/**
 * Premium-Route fuer eine schwer wirkende Aufgabe. Gleicher Anbieter (gleiches
 * Werkzeugformat, gleicher Cache, kein neuer Datenempfaenger); ein anderer
 * verbundener nur, wenn der Betreiber den Anbieterwechsel erlaubt hat.
 * null: nicht erlaubt, kein Grund, kein Kandidat oder schon Premium.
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

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Operational settings from the dashboard: heartbeat and premium escalation. HEART-BLAG — how often
 * Lukas looks on his own to see if there is something to do. In addition, it automatically wakes up
 * earlier when something moves (new response, target or approval change, several new errors —
 * autonomie-anlagen.ts), and at the times of its continuous submissions (schedule.ts). RUHETAKT —
 * how long he waits without any reason at all, until he still works. Never more kuerzer than the
 * heartbeat (otherwise ineffective, see autonomie-anschluss.ts). "Only on occasion" = 0. PREMIUM —
 * is Lukas allowed to switch to expensive models for heavy tasks? Standard off
 * (lib/lukas-core/src/modell/eskalation.ts).Supplier change — may this escalation go to another
 * connected provider if your own has no stronger model? Priority as in the model selection: a set
 * environment variable wins at the hoster (LUKAS_AUTONOMY_INTERVAL_MIN,
 * LUKAS_AutONOMY-MIN_PAUSE_MIN); the dashboard shows this.
 */
import { setzeEskalationErlaubt, setzeAnbieterWechselErlaubt, premiumKandidatenJetzt, modellWechselProtokoll } from "../../../../lib/lukas-core/src/modell/eskalation";

export type Betrieb = {
  /** Minutes between two heartbeats; 0 = heartbeat off. */
  herzschlagMin: number;
  /** At most, as many minutes without an occasion; 0 = only on occasion. */
  ruhetaktMin: number;
  premiumErlaubt: boolean;
  /** Escalation may change providers (standard: no). */
  anbieterWechselErlaubt: boolean;
};

export const HERZSCHLAG_STANDARD = 270;
export const HERZSCHLAG_MIN = 10;
export const HERZSCHLAG_MAX = 24 * 60;
export const RUHETAKT_MAX = 7 * 24 * 60;

const STANDARD: Betrieb = { herzschlagMin: HERZSCHLAG_STANDARD, ruhetaktMin: HERZSCHLAG_STANDARD, premiumErlaubt: false, anbieterWechselErlaubt: false };

function ganz(wert: unknown): number | undefined {
  const n = typeof wert === "string" && wert.trim() ? Number(wert) : wert;
  return typeof n === "number" && Number.isFinite(n) ? Math.round(n) : undefined;
}

/** Unknown things fade away, numbers are placed in the allowed range. */
export function bereinigeBetrieb(roh: unknown, basis: Betrieb = STANDARD): Betrieb {
  const r = roh && typeof roh === "object" && !Array.isArray(roh) ? (roh as Record<string, unknown>) : {};
  let herz = ganz(r.herzschlagMin) ?? basis.herzschlagMin;
  if (herz !== 0) herz = Math.min(HERZSCHLAG_MAX, Math.max(HERZSCHLAG_MIN, herz));
  let ruhe = ganz(r.ruhetaktMin) ?? basis.ruhetaktMin;
  if (ruhe !== 0) ruhe = Math.min(RUHETAKT_MAX, Math.max(herz || HERZSCHLAG_MIN, ruhe));
  const premium = typeof r.premiumErlaubt === "boolean" ? r.premiumErlaubt : basis.premiumErlaubt;
  const wechsel = typeof r.anbieterWechselErlaubt === "boolean" ? r.anbieterWechselErlaubt : basis.anbieterWechselErlaubt;
  return { herzschlagMin: herz, ruhetaktMin: ruhe, premiumErlaubt: premium, anbieterWechselErlaubt: wechsel };
}

let aktuell: Betrieb = STANDARD;
const beobachter = new Set<() => void>();

export function setzeBetrieb(roh: unknown): void {
  const vorher = aktuell;
  aktuell = Object.freeze(bereinigeBetrieb(roh, STANDARD));
  setzeEskalationErlaubt(aktuell.premiumErlaubt);
  setzeAnbieterWechselErlaubt(aktuell.anbieterWechselErlaubt);
  if (vorher.herzschlagMin !== aktuell.herzschlagMin || vorher.ruhetaktMin !== aktuell.ruhetaktMin) {
    for (const f of beobachter) f();
  }
}
export function betriebJetzt(): Betrieb {
  return aktuell;
}
/** Called when heartbeat or rest time changes (autonomy.ts reschedules). */
export function beiTaktAenderung(f: () => void): () => void {
  beobachter.add(f);
  return () => beobachter.delete(f);
}

function envMin(name: string): number | undefined {
  const v = process.env[name]?.trim();
  if (!v) return undefined;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

/** Heartbeat in minutes, which is just valid, and where it comes from. 0 = from. */
export function herzschlag(): { minuten: number; quelle: "variable" | "dashboard" } {
  const env = envMin("LUKAS_AUTONOMY_INTERVAL_MIN");
  return env !== undefined ? { minuten: env, quelle: "variable" } : { minuten: aktuell.herzschlagMin, quelle: "dashboard" };
}
/** Rest in minutes, which is just valid. 0 = only on occasion. */
export function ruhetakt(): { minuten: number; quelle: "variable" | "dashboard" } {
  const env = envMin("LUKAS_AUTONOMY_MIN_PAUSE_MIN");
  // As before: 0 or nonsense in the variable counts as "not set".
  return env !== undefined && env > 0 ? { minuten: env, quelle: "variable" } : { minuten: aktuell.ruhetaktMin, quelle: "dashboard" };
}

/** For the dashboard: Setting what applies and what premium model it would be. */
/*
 * When does the heart sleep next? Only autonomy.ts knows that — but it shouldn't import the route
 * (the brain, tools and phone into every building API building block).
 */
type HerzschlagStand = { naechster: string | null; letzter: string | null };
let standQuelle: () => HerzschlagStand = () => ({ naechster: null, letzter: null });
export function meldeHerzschlagQuelle(f: () => HerzschlagStand): void { standQuelle = f; }

export function betriebUebersicht() {
  const stand = standQuelle();
  return {
    betrieb: aktuell,
    herzschlag: herzschlag(),
    ruhetakt: ruhetakt(),
    premiumKandidaten: premiumKandidatenJetzt(),
    modellWechsel: modellWechselProtokoll().slice(0, 20),
    naechsterHerzschlag: stand.naechster,
    letzterLauf: stand.letzter,
  };
}

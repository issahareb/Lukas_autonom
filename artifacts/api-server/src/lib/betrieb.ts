// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Betriebseinstellungen aus dem Dashboard: Herzschlag und Premium-Eskalation.
 *
 * HERZSCHLAG — wie oft Lukas von sich aus nachsieht, ob es etwas zu tun gibt.
 * Daneben wacht er automatisch frueher auf, wenn sich etwas bewegt (neue
 * Antwort, Ziel- oder Freigabeaenderung, mehrere neue Fehler —
 * autonomie-anlass.ts), und zu den Zeiten seiner Dauerauftraege (zeitplan.ts).
 *
 * RUHETAKT — wie lange er ohne jeden Anlass hoechstens wartet, bis er
 * trotzdem weiterarbeitet. Nie kuerzer als der Herzschlag (sonst wirkungslos,
 * siehe autonomie-anlass.ts). "Nur bei Anlass" = 0.
 *
 * PREMIUM — darf Lukas bei schweren Aufgaben auf teure Modelle wechseln?
 * Standard aus (lib/lukas-core/src/modell/eskalation.ts).
 *
 * ANBIETERWECHSEL — darf diese Eskalation zu einem ANDEREN verbundenen
 * Anbieter gehen, wenn der eigene kein staerkeres Modell hat? Standard aus:
 * Daten bleiben beim gewaehlten Anbieter.
 *
 * Vorrang wie bei der Modellwahl: eine gesetzte Umgebungsvariable beim Hoster
 * (LUKAS_AUTONOMY_INTERVAL_MIN, LUKAS_AUTONOMY_MIN_PAUSE_MIN) gewinnt; das
 * Dashboard zeigt das an.
 *
 * Ohne Datenbankzugriff (rein, fuer die Pruefskripte); gespeichert wird in
 * profil.ts (speichereBetrieb).
 */
import { setzeEskalationErlaubt, setzeAnbieterWechselErlaubt, premiumKandidatenJetzt, modellWechselProtokoll } from "../../../../lib/lukas-core/src/modell/eskalation";

export type Betrieb = {
  /** Minuten zwischen zwei Herzschlaegen; 0 = Herzschlag aus. */
  herzschlagMin: number;
  /** Hoechstens so viele Minuten ohne Anlass; 0 = nur bei Anlass. */
  ruhetaktMin: number;
  premiumErlaubt: boolean;
  /** Eskalation darf den Anbieter wechseln (Standard: nein). */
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

/** Unbekanntes faellt weg, Zahlen werden in den erlaubten Bereich gelegt. */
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
/** Wird aufgerufen, wenn sich Herzschlag oder Ruhetakt aendern (autonomy.ts plant neu). */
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

/** Herzschlag in Minuten, der gerade gilt, und woher er kommt. 0 = aus. */
export function herzschlag(): { minuten: number; quelle: "variable" | "dashboard" } {
  const env = envMin("LUKAS_AUTONOMY_INTERVAL_MIN");
  return env !== undefined ? { minuten: env, quelle: "variable" } : { minuten: aktuell.herzschlagMin, quelle: "dashboard" };
}
/** Ruhetakt in Minuten, der gerade gilt. 0 = nur bei Anlass. */
export function ruhetakt(): { minuten: number; quelle: "variable" | "dashboard" } {
  const env = envMin("LUKAS_AUTONOMY_MIN_PAUSE_MIN");
  // Wie bisher: 0 oder Unsinn in der Variable zaehlt als "nicht gesetzt".
  return env !== undefined && env > 0 ? { minuten: env, quelle: "variable" } : { minuten: aktuell.ruhetaktMin, quelle: "dashboard" };
}

/** Fuer das Dashboard: Einstellung, was gilt, und welches Premium-Modell es waere. */
/*
 * Wann schlaegt das Herz als naechstes? Das weiss nur autonomy.ts — die Route
 * soll es aber nicht importieren (das zoege Gehirn, Werkzeuge und Telefon in
 * jedes Buendel der Einrichtungs-API). Deshalb meldet autonomy.ts hier eine
 * Abfragefunktion an.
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

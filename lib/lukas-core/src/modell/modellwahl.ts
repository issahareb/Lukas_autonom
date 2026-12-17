// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Modellwahl aus dem Dashboard.
 *
 * Wer Lukas betreibt, entscheidet selbst, welche KI er nutzt: OpenAI,
 * Anthropic, Google, OpenRouter oder ein eigener Endpunkt. Die API-Schluessel
 * liegen als Umgebungsvariablen beim Hoster (Railway, VPS); welches Modell
 * welche Aufgabe uebernimmt, waehlt der Betreiber im Dashboard.
 *
 * Diese Datei haelt die Wahl nur im Arbeitsspeicher. Gespeichert wird sie in
 * der Datenbank (lukas_profil.modellwahl); der API-Server laedt sie beim Start
 * und nach jeder Aenderung hierher. So bleibt der Router synchron und ohne
 * Datenbankzugriff.
 *
 * Vorrang (hoechster zuerst):
 *   1. Umgebungsvariable des Profils (LUKAS_MODEL_<PROFIL>) — fuer Hoster, die
 *      das bewusst fest verdrahten wollen.
 *   2. Dashboard: Modell fuer genau diese Aufgabe.
 *   3. Dashboard: Hauptmodell.
 *   4. Umgebungsvariable LUKAS_CORE_MODEL (alter Weg).
 *   5. Automatisch: neuestes passendes Modell aus dem Live-Katalog des
 *      verbundenen Anbieters (auto-wahl.ts).
 *   6. Standard im Code (nur solange kein Katalog geladen ist).
 */

export const WAHL_PLAETZE = ["haupt", "fast", "general", "reasoning", "code", "vision", "long_context", "voice"] as const;
export type WahlPlatz = (typeof WAHL_PLAETZE)[number];
export type ModellWahl = Partial<Record<WahlPlatz, string>>;

const SPEC = /^(openai|anthropic|google|local):[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,199}$/;

/** Prueft eine Modellangabe "anbieter:modell-id". Leer bedeutet "nicht gewaehlt". */
export function istModellSpec(spec: unknown): spec is string {
  return typeof spec === "string" && SPEC.test(spec.trim());
}

/** Nur bekannte Plaetze mit gueltiger Angabe; alles andere faellt still weg. */
export function bereinigeModellWahl(roh: unknown): ModellWahl {
  const wahl: ModellWahl = {};
  if (!roh || typeof roh !== "object" || Array.isArray(roh)) return wahl;
  for (const platz of WAHL_PLAETZE) {
    const wert = (roh as Record<string, unknown>)[platz];
    if (istModellSpec(wert)) wahl[platz] = wert.trim();
  }
  return wahl;
}

let aktuell: ModellWahl = {};

export function setzeModellWahl(wahl: unknown): void {
  aktuell = Object.freeze(bereinigeModellWahl(wahl)) as ModellWahl;
}

export function modellWahlJetzt(): ModellWahl {
  return aktuell;
}

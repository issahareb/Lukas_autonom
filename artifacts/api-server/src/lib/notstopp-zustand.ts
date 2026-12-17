// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Not-Stopp und Startsperre, ohne Datenbankabhaengigkeit.
 *
 * Getrennt von lib/notstopp.ts, damit jede Stelle, die nur FRAGEN muss
 * (Werkzeug-Gate, Hintergrundarbeiter, Rueckrufe), ohne Datenbank laeuft und
 * in Tests isoliert gebaut werden kann. Geschrieben wird der Not-Stopp nur von
 * lib/notstopp.ts, das ihn aus der Datenbank laedt und dort festhaelt.
 */
let notstopp: { aktiv: boolean; grund: string } = { aktiv: false, grund: "" };
let startsperre: string | null = null;

export function notstoppAktiv(): boolean { return notstopp.aktiv; }
export function notstoppGrund(): string { return notstopp.grund; }
export function setzeNotstoppZustand(aktiv: boolean, grund = ""): void { notstopp = { aktiv, grund: aktiv ? grund : "" }; }

/** Eine Startpruefung ist gescheitert: selbst gestartete Arbeit bleibt aus, Chat und Telefon laufen weiter. */
export function sperreSelbststart(grund: string): void { startsperre = grund; }
export function startsperreGrund(): string | null { return startsperre; }

/** Darf Lukas gerade von sich aus etwas anfangen? */
export function selbststartGesperrt(): boolean { return notstopp.aktiv || startsperre !== null; }

export function notstoppMeldung(werkzeug: string): string {
  return `NOT-STOPP AKTIV: "${werkzeug}" wurde nicht ausgefuehrt. {{BETREIBER}} hat alle Aktionen mit Wirkung angehalten` +
    (notstopp.grund ? ` (Grund: ${notstopp.grund.slice(0, 200)})` : "") +
    ". Lesen geht weiter. Sag ehrlich, dass die Aktion nicht passiert ist, und versuche keinen Umweg.";
}

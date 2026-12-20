// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Emergency stop and start-up lock, without database dependency. Separate from lib/emergency-stop.ts so
 * that any location that only needs to QUESTION (tool gate, background workers, recalls) runs
 * without database and can be built in isolation in tests. The emergency stop is only written by
 * lib/emergency-stop.ts, which loads it from the database and holds it there.
 */
let notstopp: { aktiv: boolean; grund: string } = { aktiv: false, grund: "" };
let startsperre: string | null = null;

export function notstoppAktiv(): boolean { return notstopp.aktiv; }
export function notstoppGrund(): string { return notstopp.grund; }
export function setzeNotstoppZustand(aktiv: boolean, grund = ""): void { notstopp = { aktiv, grund: aktiv ? grund : "" }; }

/** A start test has failed: self-started work is missing, chat and telephone continue to run. */
export function sperreSelbststart(grund: string): void { startsperre = grund; }
export function startsperreGrund(): string | null { return startsperre; }

/** Can Luke start something on his own? */
export function selbststartGesperrt(): boolean { return notstopp.aktiv || startsperre !== null; }

export function notstoppMeldung(werkzeug: string): string {
  return `NOT-STOPP AKTIV: "${werkzeug}" wurde nicht ausgefuehrt. {{BETREIBER}} hat alle Aktionen mit Wirkung angehalten` +
    (notstopp.grund ? ` (Grund: ${notstopp.grund.slice(0, 200)})` : "") +
    ". Lesen geht weiter. Sag ehrlich, dass die Aktion nicht passiert ist, und versuche keinen Umweg.";
}

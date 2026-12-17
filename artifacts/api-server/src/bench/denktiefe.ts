// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Feste Denktiefe fuer Benchmark-Laeufe nach fremdem Protokoll.
 *
 * Lukas hebt die Denktiefe sonst erst nach Fehlrunden an. Die Agenten der
 * Claw-SWE-Bench-Rangliste liefen dagegen jede Runde mit "xhigh". Wer Lukas
 * genau so vergleichen will, setzt LUKAS_SWE_REASONING_EFFORT.
 */
export const DENKTIEFEN = ["low", "medium", "high", "xhigh"] as const;
export type Denktiefe = (typeof DENKTIEFEN)[number];

/** Leer heisst: adaptiv. Ein unbekannter Wert ist ein Bedienfehler und bricht laut ab. */
export function festeDenktiefeAusUmgebung(wert: string | undefined): Denktiefe | undefined {
  const w = wert?.trim().toLowerCase();
  if (!w) return undefined;
  if ((DENKTIEFEN as readonly string[]).includes(w)) return w as Denktiefe;
  throw new Error(`LUKAS_SWE_REASONING_EFFORT="${wert}" unbekannt (erlaubt: ${DENKTIEFEN.join(", ")})`);
}

/** Feste Stufe, sonst "high" ab zwei Fehlrunden (nicht nach abgeschnittenen Zuegen). */
export function denktiefeFuerRunde(fest: Denktiefe | undefined, fehlrunden: number, abgeschnitten: number): Denktiefe | undefined {
  if (fest) return fest;
  return fehlrunden >= 2 && abgeschnitten === 0 ? "high" : undefined;
}

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The Claw-SWE-Bench-ranking agents used to run each round with "xhigh". If you want to compare
 * Lukas exactly, you can use LUKAS_SWE_REASONING_EFFORT.
 */
export const DENKTIEFEN = ["low", "medium", "high", "xhigh"] as const;
export type Denktiefe = (typeof DENKTIEFEN)[number];

/** Empty means adaptive. An unknown value is an operating error and breaks off loudly. */
export function festeDenktiefeAusUmgebung(wert: string | undefined): Denktiefe | undefined {
  const w = wert?.trim().toLowerCase();
  if (!w) return undefined;
  if ((DENKTIEFEN as readonly string[]).includes(w)) return w as Denktiefe;
  throw new Error(`LUKAS_SWE_REASONING_EFFORT="${wert}" unbekannt (erlaubt: ${DENKTIEFEN.join(", ")})`);
}

/** Fixed level, otherwise "high" from two wrong rounds (not after cut-off trains). */
export function denktiefeFuerRunde(fest: Denktiefe | undefined, fehlrunden: number, abgeschnitten: number): Denktiefe | undefined {
  if (fest) return fest;
  return fehlrunden >= 2 && abgeschnitten === 0 ? "high" : undefined;
}

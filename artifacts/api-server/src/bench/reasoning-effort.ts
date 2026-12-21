// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The Claw-SWE-Bench-ranking agents used to run each round with "xhigh". If you want to compare
 * Lukas exactly, you can use LUKAS_SWE_REASONING_EFFORT.
 */
export const REASONING_EFFORTS = ["low", "medium", "high", "xhigh"] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

/** Empty means adaptive. An unknown value is an operating error and breaks off loudly. */
export function parseReasoningEffort(wert: string | undefined): ReasoningEffort | undefined {
  const w = wert?.trim().toLowerCase();
  if (!w) return undefined;
  if ((REASONING_EFFORTS as readonly string[]).includes(w)) return w as ReasoningEffort;
  throw new Error(`LUKAS_SWE_REASONING_EFFORT="${wert}" unbekannt (erlaubt: ${REASONING_EFFORTS.join(", ")})`);
}

/** Fixed level, otherwise "high" from two wrong rounds (not after cut-off trains). */
export function reasoningEffortForRound(fest: ReasoningEffort | undefined, fehlrunden: number, abgeschnitten: number): ReasoningEffort | undefined {
  if (fest) return fest;
  return fehlrunden >= 2 && abgeschnitten === 0 ? "high" : undefined;
}

// Preserve the existing module API for consumers.
export { parseReasoningEffort as festeDenktiefeAusUmgebung };
export { reasoningEffortForRound as denktiefeFuerRunde };
export { REASONING_EFFORTS as DENKTIEFEN };
export type { ReasoningEffort as Denktiefe };

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Published Claw-SWE-Bench runs used xhigh. Pin that level explicitly for comparisons.
export const REASONING_EFFORTS = ["low", "medium", "high", "xhigh"] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

/** Blank values enable adaptive effort. Reject invalid levels before the first request. */
export function parseReasoningEffort(value: string | undefined): ReasoningEffort | undefined {
  const normalized = value?.trim().toLowerCase();
  if (!normalized) return undefined;
  if ((REASONING_EFFORTS as readonly string[]).includes(normalized)) return normalized as ReasoningEffort;
  throw new Error(`LUKAS_SWE_REASONING_EFFORT="${value}" is unknown. Allowed values are ${REASONING_EFFORTS.join(", ")}`);
}

/** A fixed level always wins. Otherwise escalate after two failed rounds without truncation. */
export function reasoningEffortForRound(fixedEffort: ReasoningEffort | undefined, failedRounds: number, truncatedTurns: number): ReasoningEffort | undefined {
  if (fixedEffort) return fixedEffort;
  return failedRounds >= 2 && truncatedTurns === 0 ? "high" : undefined;
}

// Preserve the existing module API for consumers.
export { parseReasoningEffort as festeDenktiefeAusUmgebung };
export { reasoningEffortForRound as denktiefeFuerRunde };
export { REASONING_EFFORTS as DENKTIEFEN };
export type { ReasoningEffort as Denktiefe };

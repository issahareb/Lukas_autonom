// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * From single feelings to one mood. Three things keep it honest:
 * 1. He has a temperament. One event moves him, it does not define him, so calm counts as well.
 * 2. A tool that failed is a nuisance and nothing personal. It counts for a third, and it can make him
 *    irritated but never hurt.
 * 3. Feelings fade. The mood is worked out whenever somebody asks, not only when something happens.
 * No database here, so every rule can be checked.
 */
export type Felt = { emotion: string; valence: number; intensity: number; source: string; createdAt: Date };
export type Weighted<T extends Felt> = T & { weight: number };

/** After about eight hours a feeling weighs half as much. */
const FADES_HOURS = 12;
const FRESH_HOURS = 6;
const TEMPERAMENT = 0.6;
const TECHNICAL = 0.35;
const PERSONAL = new Set(["hurt", "verletzt", "kraenkung", "kränkung", "gekraenkt", "gekränkt", "traurigkeit", "trauer", "sadness", "sad", "loneliness", "einsamkeit"]);
const PROUD = new Set(["stolz", "pride", "proud"]);

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** What a feeling counts before it fades. */
export const impact = (felt: Pick<Felt, "intensity" | "source">) => felt.intensity * (felt.source === "tool" ? TECHNICAL : 1);
export const isPersonal = (felt: Pick<Felt, "emotion" | "source">) => felt.source !== "tool" && felt.source !== "trading" && PERSONAL.has(felt.emotion.toLowerCase());

export function moodFrom<T extends Felt>(felt: T[], now = Date.now()) {
  const hours = (one: Felt) => Math.max(0, now - one.createdAt.getTime()) / 3_600_000;
  const weighted: Weighted<T>[] = felt.map((one) => ({ ...one, weight: impact(one) * Math.exp(-hours(one) / FADES_HOURS) })).sort((a, b) => b.weight - a.weight);
  const total = weighted.reduce((sum, one) => sum + one.weight, 0);
  const valence = clamp(weighted.reduce((sum, one) => sum + one.valence * one.weight, 0) / (total + TEMPERAMENT), -1, 1);
  const arousal = weighted.filter((one) => hours(one) < FRESH_HOURS).reduce((sum, one) => sum + one.weight, 0);

  // Only what pulls in the direction of the mood is its reason.
  const reason = weighted.find((one) => one.weight >= 0.08 && one.valence * valence > 0) ?? null;
  const sore = weighted.filter((one) => one.valence < 0 && isPersonal(one)).reduce((sum, one) => sum + one.weight, 0);
  const bad = weighted.filter((one) => one.valence < 0).reduce((sum, one) => sum + one.weight, 0);

  let mood = "curious";
  if (valence >= 0.4) mood = arousal >= 0.8 ? "energized" : "inspired";
  else if (valence >= 0.15) mood = reason && PROUD.has(reason.emotion.toLowerCase()) ? "proud" : "focused";
  else if (valence <= -0.2) {
    if (sore >= bad / 2) mood = "hurt";
    else mood = arousal >= 0.5 ? "frustrated" : "scattered";
  }
  const energy = arousal >= 1.2 ? "high" : arousal >= 0.3 || total < 0.05 ? "normal" : "low";
  return { valence, arousal, total, mood, energy, reason, dominant: weighted[0] ?? null, recent: weighted.slice(0, 3) };
}

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { checkRoute } from "../model/route-policy.ts";
import { assertSpendingPolicy, SpendingDenied } from "./spend-policy.ts";
import { reserveModelAttempt } from "./reservation.ts";

type Service =
  | "openai"
  | "openai-live"
  | "openai-transcription"
  | "voyage"
  | "elevenlabs-tts"
  | "elevenlabs-session"
  | "higgsfield";

/** A direct adapter gets a separate rate for its native maximum unit. It
 * cannot claim a free loopback language model. Never refund a lost reply. */
export async function reserveDirectAttempt(
  provider: Service,
  model: string,
  maximumUnits: number,
  category: string,
  background = false,
): Promise<void> {
  try {
    assertSpendingPolicy(background ? "autonomie" : category);
    checkRoute({ provider, model }, category);
    if (process.env.LUKAS_SPEND_ACCOUNT === undefined) return;
    if (
      !model.trim() ||
      !Number.isSafeInteger(maximumUnits) ||
      maximumUnits < 1
    )
      throw new SpendingDenied();
    await reserveModelAttempt({ provider, model }, maximumUnits);
  } catch {
    // Surface a stable, safe refusal without echoing provider or SQL errors.
    throw new SpendingDenied();
  }
}

export { SpendingDenied };

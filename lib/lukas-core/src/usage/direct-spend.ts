// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import { personalPlan } from "../model/plan-scope";
import { checkRoute } from "../model/route-policy.ts";
import { assertSpendingPolicy, SpendingDenied, usesWorkBudget } from "./spend-policy.ts";
import { reserveModelAttempt } from "./reservation.ts";
import { reserveEmbedding, type EmbeddingCharge } from "./work-budget.ts";

type Service =
  | "openai"
  | "openai-live"
  | "openai-transcription"
  | "voyage"
  | "elevenlabs-tts"
  | "elevenlabs-session"
  | "higgsfield";

/** A direct adapter gets a separate rate for its native maximum unit. It
 * cannot claim a free loopback language model. Never refund a lost reply.
 * In background work, embeddings can also pay from the monthly work budget.
 * Speech, media and other services there still need a provisioned account. */
export async function reserveDirectAttempt(
  provider: Service,
  model: string,
  maximumUnits: number,
  category: string,
  background = false,
  embedding?: { inputTokens: number; held: (charge: EmbeddingCharge) => void },
): Promise<void> {
  // A plan grant is never permission to buy a separate media/embedding call.
  if (personalPlan()) throw new SpendingDenied();
  try {
    const source = background ? "autonomie" : category;
    const fromWorkBudget = provider === "voyage" && embedding !== undefined && usesWorkBudget(source);
    assertSpendingPolicy(source, undefined, fromWorkBudget);
    checkRoute({ provider, model }, category);
    if (fromWorkBudget) {
      const charge = await reserveEmbedding(model, embedding.inputTokens);
      if (!charge) throw new SpendingDenied();
      embedding.held(charge);
      return;
    }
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

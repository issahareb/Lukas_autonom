// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { LukasModelResult } from "./model-client";

// Neither JSON histories nor logs nor any other provider should receive these opaque blocks.
const continuations = new WeakMap<object, { model: string; base: string; details: unknown[] }>();

export function recordContinuation(result: LukasModelResult, base: string): LukasModelResult {
  if (base && result.route.provider === "local" && result.reasoningDetails?.length) {
    Object.defineProperty(result, "reasoningDetails", { enumerable: false });
    continuations.set(result, { model: result.route.model, base, details: result.reasoningDetails });
  }
  return result;
}

export function withContinuation<T extends object>(message: T, result: LukasModelResult): T {
  const block = continuations.get(result);
  if (block) continuations.set(message, block);
  return message;
}

export function localMessage<T extends object>(message: T, model: string, base: string) {
  const block = continuations.get(message);
  if (!block || block.model !== model || block.base !== base) return message;
  return { ...message, reasoning_details: block.details };
}

// Preserve the existing module API for consumers.
export { recordContinuation as merkeFortsetzung };
export { withContinuation as mitFortsetzung };
export { localMessage as lokaleNachricht };

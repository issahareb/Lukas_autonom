// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { LukasModelResult } from "./model-client";

// Nur im laufenden Zug verfügbar. Weder JSON-Verläufe noch Logs oder ein
// anderer Anbieter sollen diese undurchsichtigen Blöcke erhalten.
const fortsetzungen = new WeakMap<object, { model: string; base: string; details: unknown[] }>();

export function merkeFortsetzung(result: LukasModelResult, base: string): LukasModelResult {
  if (base && result.route.provider === "local" && result.reasoningDetails?.length) {
    Object.defineProperty(result, "reasoningDetails", { enumerable: false });
    fortsetzungen.set(result, { model: result.route.model, base, details: result.reasoningDetails });
  }
  return result;
}

export function mitFortsetzung<T extends object>(nachricht: T, result: LukasModelResult): T {
  const block = fortsetzungen.get(result);
  if (block) fortsetzungen.set(nachricht, block);
  return nachricht;
}

export function lokaleNachricht<T extends object>(nachricht: T, model: string, base: string) {
  const block = fortsetzungen.get(nachricht);
  if (!block || block.model !== model || block.base !== base) return nachricht;
  return { ...nachricht, reasoning_details: block.details };
}

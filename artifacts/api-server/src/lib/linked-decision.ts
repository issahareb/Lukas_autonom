// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

import { collectLinkedEvidence, decisionSystem, parseDecision, type Order } from "@workspace/lukas-core/agent/linked-decision";
import { runLukasTurn } from "./lukas-brain";

/** Opt-in read-only workflow for known linked records. No write permission,
 * private prompt, secondary model or semantic success claim. */
export async function runLinkedDecision(order: Order, allowFormatRetry = false) {
  const { prompt, ids, output } = await collectLinkedEvidence(order);
  for (let attempt = 0; attempt < (allowFormatRetry ? 2 : 1); ++attempt) {
    order.signal.throwIfAborted();
    const text = attempt ? prompt + "\nErstelle die Antwort erneut. Prüfe JSON-Typ, Feldnamen und beide Quellen-IDs."
      : prompt;
    const answer = await runLukasTurn({
      userText: text,
      history: [{ role: "user", content: text }],
      systemPromptOverride: decisionSystem,
      profil: "general",
      tools: [],
      scopedExecutor: async () => { throw Error("No execution permitted"); },
      signal: order.signal,
    });
    order.signal.throwIfAborted();
    const result = parseDecision(answer, output, ids);
    if (result) return result;
  }
  throw Error("Decision does not match the requested format or sources");
}

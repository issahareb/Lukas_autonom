// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { LukasModelResult } from "../modell/model-client";
import { mitFortsetzung } from "../modell/fortsetzung";
import type { Arbeitsschleife } from "./arbeitsschleife";

// The product provides the model route and only runs its own released tools, and between two rounds
// the generator remains stopped.
export async function* agentenRunden(
  schleife: Arbeitsschleife,
  aufruf: (runde: number) => Promise<LukasModelResult>,
  signal?: AbortSignal,
  grenze = Infinity,
) {
  while (schleife.darfWeiter() && schleife.rundenZahl < grenze) {
    signal?.throwIfAborted();
    const i = schleife.naechsteRunde();
    const result = await aufruf(i);
    signal?.throwIfAborted();
    schleife.verbucht(result.usage);
    const assistant = result.toolCalls.length ? mitFortsetzung({
      role: "assistant" as const,
      content: result.content || null,
      tool_calls: result.toolCalls.map(t => ({
        id: t.id, type: "function" as const,
        function: { name: t.name, arguments: t.arguments },
      })),
    }, result) : undefined;
    yield { i, result, assistant, hinweise: assistant ? schleife.hinweise(result.toolCalls) : [] };
    if (!assistant) return;
  }
}

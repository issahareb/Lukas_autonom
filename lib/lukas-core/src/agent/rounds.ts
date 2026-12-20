// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { LukasModelResult } from "../model/model-client";
import { mitFortsetzung as withContinuation } from "../model/continuation";
import type { Arbeitsschleife as AgentLoop } from "./agent-loop";

// The product provides the model route and only runs its own released tools, and between two rounds
// the generator remains stopped.
async function* agentsRounds(
  loop: AgentLoop,
  call: (round: number) => Promise<LukasModelResult>,
  signal?: AbortSignal,
  limit = Infinity,
) {
  while (loop.darfWeiter() && loop.rundenZahl < limit) {
    signal?.throwIfAborted();
    const i = loop.naechsteRunde();
    const result = await call(i);
    signal?.throwIfAborted();
    loop.verbucht(result.usage);
    const assistant = result.toolCalls.length ? withContinuation({
      role: "assistant" as const,
      content: result.content || null,
      tool_calls: result.toolCalls.map(t => ({
        id: t.id, type: "function" as const,
        function: { name: t.name, arguments: t.arguments },
      })),
    }, result) : undefined;
    yield { i, result, assistant, hinweise: assistant ? loop.hinweise(result.toolCalls) : [] };
    if (!assistant) return;
  }
}

// Preserve the existing module API for consumers.
export { agentsRounds as agentenRunden };

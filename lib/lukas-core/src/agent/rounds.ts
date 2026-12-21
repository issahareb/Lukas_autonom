// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { LukasModelResult } from "../model/model-client";
import { withContinuation } from "../model/continuation.ts";
import type { AgentLoop } from "./agent-loop";

// The caller selects the model and executes authorized tools. The generator
// pauses after every model response until the caller requests the next one.
export async function* agentRounds(
  loop: AgentLoop,
  call: (round: number) => Promise<LukasModelResult>,
  signal?: AbortSignal,
  limit = Infinity,
) {
  while (loop.canContinue() && loop.roundCount < limit) {
    signal?.throwIfAborted();
    const i = loop.nextRound();
    const result = await call(i);
    signal?.throwIfAborted();
    loop.recordUsage(result.usage);
    const assistant = result.toolCalls.length
      ? withContinuation(
          {
            role: "assistant" as const,
            content: result.content || null,
            tool_calls: result.toolCalls.map((t) => ({
              id: t.id,
              type: "function" as const,
              function: { name: t.name, arguments: t.arguments },
            })),
          },
          result,
        )
      : undefined;
    yield {
      i,
      result,
      assistant,
      hinweise: assistant ? loop.hints(result.toolCalls) : [],
    };
    if (!assistant) return;
  }
}

// Preserve the existing module API for consumers.
export { agentRounds as agentenRunden };

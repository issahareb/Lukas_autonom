// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { ToolStep } from "@/components/tool-steps";
export const expressions = ["neutral", "happy", "sad", "angry", "frustrated", "surprised", "curious", "sleepy", "wink"] as const;
/** Lukas can choose from the list himself. "delighted" is his answer to praise. */
export type Expression = typeof expressions[number] | "delighted";
export function expressionFromSteps(steps: ToolStep[], fallback: Expression = "neutral"): Expression {
  let current = fallback;
  for (const step of steps) {
    if (!step.ok || !["set_expression", "mcp_call"].includes(step.tool)) continue;
    try {
      const result = JSON.parse(step.result);
      if (result.ok === true && result.surface === "lukas-web-chat" && expressions.includes(result.expression)) current = result.expression;
    } catch { /* Other tool outputs are not expression commands. */ }
  }
  return current;
}

/** His face for the mood on the server. */
export const moodFace = (mood?: string): Expression => mood === "hurt" ? "sad" : mood === "frustrated" ? "frustrated" : "happy";

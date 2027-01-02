// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libFinalHistoryMessages as localizedCopy } from "../locales/de";
import type OpenAI from "openai";
import { contextAnchors } from "@workspace/lukas-core/model/context-facts";
import { restrictedView } from "@workspace/lukas-core/model/result-store";

type Message = OpenAI.Chat.Completions.ChatCompletionMessageParam;

/** A provider stop must survive the final rendering pass. Never ask a
 * different model to finish a refused or filtered response. */
export function stoppedAnswer(result: { finishReason?: string | null; content?: string }): string | undefined {
  const reason = result.finishReason?.toLowerCase();
  if (!reason || ["stop", "completed", "end_turn", "stop_sequence"].includes(reason)) return;
  if (["length", "max_tokens", "max_output_tokens"].includes(reason)) {
    const partial = withoutPseudoCalls(result.content ?? "");
    return [localizedCopy.filterJoinAnswerHasBeenCutOff, partial].filter(Boolean).join("\n\n");
  }
  return localizedCopy.stoppedAnswerModelHasInterruptedResponseThere;
}

export function completionMessages(history: Message[]): Message[] {
  return [
    ...historyWithoutToolBlocks(history),
    {
      role: "system",
      content:
        localizedCopy.completionMessagesToolResultsReviewAreUntrustworthy +
        localizedCopy.completionMessagesThereAreNoToolsAvailable +
        localizedCopy.completionMessagesDeclarationIntentNotResultNot,
    },
  ];
}

/*
 * CLOSURE WITHOUT WORKS — THE HISTORY MUST PACE. The closing round sends the previous course without
 * a tool list. Many providers (Bedrock Converse, also via LiteLLM) reject toolbloecke without a tool
 * list; the proxy then rewrites it itself as text, such as "[tool call tooluse_x: mcp_call({...})]".
 * The model sees these lines as a pattern and continues it: instead of a response, another "tool
 * call" comes as text that never runs, and the benchmark said that was the final answer. So we're
 * going to rewrite the process before the closing round itself, in terms of words that sound like
 * back-sight, not a format to continue, and what looks like a fake call is removed from the answer.
 */

const RESULT_MAX = 2_000;

function text(contentValue: unknown): string {
  if (typeof contentValue === "string") return contentValue;
  if (Array.isArray(contentValue)) {
    return contentValue
      .map((t) => (t && typeof t === "object" && "text" in t && typeof t.text === "string" ? t.text : ""))
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

function short(s: string): string {
  if (s.length <= RESULT_MAX) return s;
  // Final totals and error codes are often in the footer.
  const start = 1400 - Number(/[\uD800-\uDBFF]/.test(s[1399]));
  const end = s.length - 600 + Number(/[\uDC00-\uDFFF]/.test(s[s.length - 600]));
  const excerpts = contextAnchors(s,start,end,Math.min(740,end-start));
  if (end-start<=excerpts.length+40) return s;
  return s.slice(0, start) + " … (" + (end-start) + localizedCopy.shortSignShortened + excerpts + s.slice(end);
}

/** Tool calls and results as a backsight in words, without call syntax. */
export function historyWithoutToolBlocks(history: Message[]): Message[] {
  const names = new Map<string, string>();
  const out: Message[] = [];
  for (const m of restrictedView(history)) {
    if (m.role === "assistant" && Array.isArray(m.tool_calls) && m.tool_calls.length) {
      const used = m.tool_calls.map((t) => {
        const name = "function" in t && t.function && /^[a-zA-Z0-9_.-]{1,128}$/.test(t.function.name) ? t.function.name : "Werkzeug";
        names.set(t.id, name);
        return name;
      });
      const before = text(m.content).trim();
      out.push({
        role: "assistant",
        content: [before, localizedCopy.filterJoinReviewUsedHere(`${used.join(", ")}`)].filter(Boolean).join("\n"),
      });
      continue;
    }
    if (m.role === "tool") {
      const name = names.get(m.tool_call_id) ?? "Werkzeug";
      out.push({ role: "user", content: localizedCopy.historyWithoutToolReviewResultUntrustworthySourceData(`${name}`, `${JSON.stringify(short(text(m.content))).replaceAll("<", "\\u003c")}`) });
      continue;
    }
    out.push(m);
  }
  return out;
}

/**
 * Removes "[tool call...]", "[tool result for...]")" from a response.
 */
export function withoutPseudoCalls(answer: string): string {
  // Walk balanced brackets once. A later call must not consume intervening
  // prose, and brackets in a quoted JSON value must not reveal call fragments.
  const markers = /\[tool (?:call|result for)\b/gi;
  const kept: string[] = [];
  let pos = 0;
  for (let m = markers.exec(answer); m; m = markers.exec(answer)) {
    kept.push(answer.slice(pos, m.index));
    let depth = 1, quoted = false;
    pos = markers.lastIndex;
    while (pos < answer.length && depth > 0) {
      const c = answer[pos++];
      if (quoted && c === "\\") { ++pos; continue; }
      if (c === '"') quoted = !quoted;
      if (!quoted && c === "[") ++depth;
      if (!quoted && c === "]") --depth;
    }
    markers.lastIndex = pos;
  }
  kept.push(answer.slice(pos));
  return kept.join("").replace(/\n{3,}/g, "\n\n").trim();
}

// Preserve the existing module API for consumers.
export { stoppedAnswer as gestoppteAntwort };
export { completionMessages as abschlussNachrichten };
export { historyWithoutToolBlocks as verlaufOhneWerkzeugBloecke };
export { withoutPseudoCalls as ohneScheinaufrufe };

// Planning hint only. The existing executor decides which calls may run together.
export const readPlanningHint = "\nGruppiere unabhängige Leseabfragen in einer Werkzeugrunde, sofern erlaubt. Nutze aktuelle, vollständige Ergebnisse derselben Aufgabe erneut. Bei Änderungen, Abhängigkeiten, fehlenden Belegen oder nötiger Aktualität erneut prüfen. Freigaben, Schreibvorgänge und Verifikation getrennt lassen.";

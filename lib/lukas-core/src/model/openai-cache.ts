// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
/*
 * Cache boundaries for the OpenAI Responses API, GPT-5.6 and later.
 *
 * Since GPT-5.6 a cache write costs 1.25 times the input price and a read a tenth or less. Left
 * alone, the API stores exactly one entry per request: at the end of the latest message. That entry
 * is only found again when the next request repeats everything up to that point. Two common cases
 * never do, so they paid for writes that nobody read:
 *
 * 1. Chat. The changing part of the system prompt (mood, memories, budget) sits right in front of
 *    the latest question and is replaced on the next message. Every stored entry contained it.
 * 2. Calls without tools. Nothing follows them, or their only message is replaced by a longer one
 *    (the note of a running phone call).
 *
 * Therefore the request names the places that do repeat: the end of the stable instructions and the
 * earlier questions of the conversation.
 */
import type { WritePlan } from "./cache-write-policy.ts";
type Item = { role?: string; content?: unknown; [key: string]: unknown };
export type CacheMode = "implicit" | "explicit";

const BREAKPOINT = { mode: "explicit" } as const;
const MARKABLE = new Set(["input_text", "input_image", "input_file"]);

/** Explicit boundaries and the cache mode exist since GPT-5.6; older models know only the automatic. */
export function supportsCacheBoundaries(model: string): boolean {
  const version = /^gpt-(\d+)(?:\.(\d+))?(?![\d.])/.exec(model);
  if (!version) return false;
  const major = Number(version[1]), minor = Number(version[2] ?? 0);
  return major > 5 || (major === 5 && minor >= 6);
}

function marked(item: Item): Item {
  if (typeof item.content === "string") {
    if (!item.content) return item;
    return { ...item, content: [{ type: "input_text", text: item.content, prompt_cache_breakpoint: BREAKPOINT }] };
  }
  if (!Array.isArray(item.content)) return item;
  const last = item.content.at(-1) as { type?: string } | undefined;
  if (!last || !MARKABLE.has(String(last.type))) return item;
  return { ...item, content: [...item.content.slice(0, -1), { ...last, prompt_cache_breakpoint: BREAKPOINT }] };
}

/** A text that only grows at its end: every finished line is a place the next request repeats. */
function markedLines(item: Item): Item {
  const lines = typeof item.content === "string" ? item.content.split(/(?<=\n)/) : [];
  if (lines.length < 2) return item;
  return { ...item, content: lines.map((text, index) => ({ type: "input_text", text,
    ...(index < lines.length - 1 ? { prompt_cache_breakpoint: BREAKPOINT } : {}) })) };
}

/**
 * Marks what the next request will repeat. The latest question is stable once its tool loop has started. With tools, the automatic boundary at the end stays on, because the next
 * round of the same turn continues exactly there. Without tools it would only cost money.
 *
 * The API writes at most four entries per request, the latest ones, but looks at all marks when it
 * reads. With the automatic boundary it also looks at earlier questions by itself, so two marks are
 * enough there and the one after the instructions is always among those written.
 */
export function withCacheBoundaries(input: Item[], hasTools: boolean, growingText = false, terminal = false, plan:WritePlan = "automatic"): { input: Item[]; mode: CacheMode } {
  // A tool-free final synthesis quotes tool results as user messages. Those are
  // transient evidence, never reusable conversation boundaries. Keep the stable header.
  if (terminal && !hasTools && !growingText) {
    return { mode: "explicit", input: input.map((item, i) =>
      i === 0 && (item.role === "developer" || item.role === "system") ? marked(item) : item) };
  }
  // Keep the tool-bearing layout identical during a pause. Never substitute
  // the tool-free history policy (which can mark 20 stale questions).
  const pause = hasTools && !growingText && plan!=="automatic";
  if (pause && plan==="none") return {mode:"explicit",input};
  const mode: CacheMode = hasTools && !pause ? "implicit" : "explicit";
  const questions = input.flatMap((item, index) => item.role === "user" ? [index] : []);
  const places = new Set(questions.slice(0, -1).slice(hasTools ? -2 : -20));
  if (input[0]?.role === "system" || input[0]?.role === "developer") places.add(0);
  // Protect the current question once a real tool exchange exists. This gives
  // a reusable prefix even if an earlier result is compacted in a later round.
  const current = questions.at(-1);
  if (hasTools && current !== undefined && input.slice(current + 1).some(item => item.type === "function_call_output")) {
    places.delete(questions.at(-3) ?? -1);
    places.add(current);
  }
  const growing = growingText ? questions.at(-1) : undefined;
  return { input: input.map((item, index) => index === growing ? markedLines(item) : places.has(index) ? marked(item) : item), mode };
}

/** The same request without the newer fields, for a gateway that does not know them. */
export function withoutCacheBoundaries<T extends { input?: unknown; prompt_cache_options?: unknown }>(request: T): T {
  const { prompt_cache_options: _options, ...rest } = request;
  if (!Array.isArray(rest.input)) return rest as T;
  return { ...rest, input: rest.input.map((item: Item) => Array.isArray(item?.content)
    ? { ...item, content: item.content.map(({ prompt_cache_breakpoint: _mark, ...block }: Record<string, unknown>) => block) }
    : item) } as unknown as T;
}

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
/*
 * Keeps the beginning of the OpenAI requests of one turn identical, and says why it was not.
 *
 * Tools stand in front of everything else. One tool found on the way, added to that list, made the
 * provider read the instructions and the whole history anew at the full price. Such a tool is
 * therefore appended to the history, right behind the result it was found with, and stays there.
 * https://developers.openai.com/api/docs/guides/keep-prefix-unchanged (read 2026-12-30)
 *
 * What was sent is remembered for one turn only, in the storage of the running job. The comparison
 * keeps checksums, never text.
 */
import { createHash } from "node:crypto";
import { jobStorage } from "./result-store";

type Item = { type?: string; role?: string; call_id?: string; [key: string]: unknown };
type Tool = { name: string; [key: string]: unknown };
type Shape = { model: string; effort?: string; tools: string; items: string[] };

const front = jobStorage(() => new Map<string, { first: Set<string>; later: { after: string; names: string[] }[] }>());
const last = jobStorage(() => ({ shape: undefined as Shape | undefined }));

/** Splits the tools into those at the front and those appended where they were found. */
export function withLaterTools(space: string, tools: Tool[], input: Item[]): { tools: Tool[]; input: Item[] } {
  const known = front();
  if (!known || !tools.length) return { tools, input };
  const names = new Set(tools.map((tool) => tool.name));
  const state = known.get(space);
  const place = input.filter((item) => item.type === "function_call_output").at(-1)?.call_id;
  if (!state) { known.set(space, { first: names, later: [] }); return { tools, input }; }
  const seen = new Set([...state.first, ...state.later.flatMap((group) => group.names)]);
  const fresh = [...names].filter((name) => !seen.has(name));
  if (fresh.length) {
    if (place) state.later.push({ after: place, names: fresh }); else fresh.forEach((name) => state.first.add(name));
  }
  const appended = new Set<string>(), out: Item[] = [];
  for (const item of input) {
    out.push(item);
    if (item.type !== "function_call_output") continue;
    const found = state.later.filter((group) => group.after === item.call_id).flatMap((group) => group.names);
    // A tool that is no longer offered must not come back here.
    const added = tools.filter((tool) => found.includes(tool.name) && !appended.has(tool.name));
    if (!added.length) continue;
    added.forEach((tool) => appended.add(tool.name));
    out.push({ type: "additional_tools", role: "developer", tools: added });
  }
  // Whatever lost its place in the history, because that part dropped out, returns to the front.
  return { tools: tools.filter((tool) => !appended.has(tool.name)), input: out };
}

/** The same request with every tool at the front, for a gateway that does not know the newer item. */
export function withoutLaterTools<T extends { input?: unknown; tools?: unknown }>(request: T): T {
  if (!Array.isArray(request.input)) return request;
  const later = request.input.filter((item: Item) => item?.type === "additional_tools");
  if (!later.length) return request;
  return { ...request, tools: [...(request.tools as Tool[] ?? []), ...later.flatMap((item: Item) => item.tools as Tool[])],
    input: request.input.filter((item: Item) => item?.type !== "additional_tools") };
}

const sum = (value: unknown) => createHash("sha256").update(JSON.stringify(value ?? null)).digest("base64").slice(0, 12);
/** A mark for the cache is not part of the text. */
const plain = (item: Item) => Array.isArray(item.content)
  ? { ...item, content: item.content.map(({ prompt_cache_breakpoint: _mark, ...block }: Record<string, unknown>) => block) } : item;

export type PrefixChange = "first" | "model" | "effort" | "tools" | "instructions" | "history" | "none";
/** What changed in front of the new part since the previous request of this turn. */
export function prefixChange(request: { model: string; reasoning?: { effort?: string }; tools?: unknown; input: Item[] }): PrefixChange | undefined {
  const memory = last();
  if (!memory) return undefined;
  const now: Shape = { model: request.model, effort: request.reasoning?.effort, tools: sum(request.tools), items: request.input.map((item) => sum(plain(item))) };
  const before = memory.shape;
  memory.shape = now;
  if (!before) return "first";
  if (before.model !== now.model) return "model";
  if (before.effort !== now.effort) return "effort";
  if (before.tools !== now.tools) return "tools";
  if (before.items[0] !== now.items[0]) return "instructions";
  return before.items.some((item, index) => item !== now.items[index]) ? "history" : "none";
}

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
/*
 * Keeps the beginning of the OpenAI requests of one turn identical, and says why it was not.
 *
 * Tools stand in front of everything else. One tool found on the way, added to that list, made the
 * provider read the instructions and the whole history anew at the full price. Such a tool is
 * therefore appended to the history, right behind the result it was found with, and stays there.
 * https://developers.openai.com/api/docs/guides/keep-prefix-unchanged (read 2026-12-31)
 *
 * The same item keeps the beginning identical between conversations: only the tools every
 * conversation has stand in front, those of the task follow behind the instructions. Otherwise each
 * new set of tools paid for the long instructions again. A changed depth of thought is appended in
 * the same way, because the level at the top is part of what the cache compares.
 *
 * What was sent is remembered for one turn only, in the storage of the running job. The comparison
 * keeps checksums, never text.
 */
import { createHash } from "node:crypto";
import { jobStorage } from "./result-store";

type Item = { type?: string; role?: string; call_id?: string; [key: string]: unknown };
type Tool = { name: string; [key: string]: unknown };
type Shape = { model: string; effort?: string; tools: string; items: string[] };

/** The place directly behind the instructions. */
const START = "";
const front = jobStorage(() => new Map<string, { first: Set<string>; later: { after: string; names: string[] }[] }>());
const levels = jobStorage(() => new Map<string, { first: string; now: string; later: { after: string; effort: string }[] }>());
const last = jobStorage(() => ({ shape: undefined as Shape | undefined }));

const instructions = (item?: Item) => item?.role === "system" || item?.role === "developer";

/**
 * Splits the tools into those at the front and those appended where they were found. `shared` names
 * the tools every conversation of this channel has, in their fixed order.
 */
export function withLaterTools(space: string, tools: Tool[], input: Item[], shared: readonly string[] = []): { tools: Tool[]; input: Item[] } {
  const known = front();
  if (!known || !tools.length) return { tools, input };
  const common = shared.flatMap((name) => tools.filter((tool) => tool.name === name));
  if (common.length) tools = [...common, ...tools.filter((tool) => !shared.includes(tool.name))];
  const names = new Set(tools.map((tool) => tool.name));
  if (names.size!==tools.length) return {tools,input}; // Do not collapse ambiguous declarations.
  const state = known.get(space);
  const place = input.filter((item) => item.type === "function_call_output").at(-1)?.call_id;
  if (!state) {
    const special = [...names].filter((name) => !shared.includes(name));
    if (!common.length || !special.length || !instructions(input[0])) { known.set(space, { first: names, later: [] }); return { tools, input }; }
    known.set(space, { first: new Set(common.map((tool) => tool.name)), later: [{ after: START, names: special }] });
  }
  const { first, later } = known.get(space)!;
  const seen = new Set([...first, ...later.flatMap((group) => group.names)]);
  const fresh = [...names].filter((name) => !seen.has(name));
  if (fresh.length) {
    if (place) later.push({ after: place, names: fresh }); else fresh.forEach((name) => first.add(name));
  }
  // Async discovery can return the same tools in a different order. Reuse
  // only the first-seen ordering, always with the currently allowed schemas.
  const live=new Map(tools.map(tool=>[tool.name,tool] as const));
  const order=new Set([...first,...later.flatMap(group=>group.names)]);
  tools=Array.from(order, name=>live.get(name)).filter((t):t is Tool=>t!==undefined);
  const appended = new Set<string>(), out: Item[] = [];
  for (const [index, item] of input.entries()) {
    out.push(item);
    const here = index === 0 && instructions(item) ? START : item.type === "function_call_output" ? item.call_id : undefined;
    if (here === undefined) continue;
    const found = later.filter((group) => group.after === here).flatMap((group) => group.names);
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

/**
 * Keeps the depth of thought at the top as it was in the first request of the turn. A later change
 * stands behind the result that caused it.
 */
export function withLaterEffort(space: string, effort: string, input: Item[]): { effort: string; input: Item[] } {
  const known = levels();
  if (!known) return { effort, input };
  const state = known.get(space);
  if (!state) { known.set(space, { first: effort, now: effort, later: [] }); return { effort, input }; }
  const place = input.filter((item) => item.type === "function_call_output").at(-1)?.call_id;
  // Without a place in the history the change can only go to the top.
  if (state.now !== effort && !place) { known.set(space, { first: effort, now: effort, later: [] }); return { effort, input }; }
  if (state.now !== effort) { state.later.push({ after: place!, effort }); state.now = effort; }
  const change = (one: { effort: string }): Item => ({ type: "configuration_update", reasoning: { effort: one.effort } });
  const out = input.flatMap((item) => item.type === "function_call_output"
    ? [item, ...state.later.filter((one) => one.after === item.call_id).map(change)] : [item]);
  // The part of the history with the latest change has dropped out: the level itself must not.
  const latest = out.filter((item) => item.type === "configuration_update").at(-1) as { reasoning?: { effort: string } } | undefined;
  if ((latest?.reasoning?.effort ?? state.first) !== effort) out.push(change({ effort }));
  return { effort: state.first, input: out };
}

/** The same request with the level at the top, for a gateway that does not know the newer item. */
export function withoutLaterEffort<T extends { input?: unknown; reasoning?: unknown }>(request: T): T {
  if (!Array.isArray(request.input)) return request;
  const changes = request.input.filter((item: Item) => item?.type === "configuration_update");
  if (!changes.length) return request;
  return { ...request, reasoning: { ...request.reasoning as object, effort: (changes.at(-1) as { reasoning: { effort: string } }).reasoning.effort },
    input: request.input.filter((item: Item) => item?.type !== "configuration_update") };
}

const sum = (value: unknown) => createHash("sha256").update(JSON.stringify(value ?? null)).digest("base64").slice(0, 12);
/** A mark for the cache is not part of the text. */
const plain = (item: Item) => typeof item.content==="string" && item.content && item.role!=="assistant"
  ? {...item,content:[{type:"input_text",text:item.content}]} : Array.isArray(item.content)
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

// SPDX-License-Identifier: AGPL-3.0-only
import type OpenAI from "openai";
import { needsResultReader } from "./ai/verdichten";

type Tool = OpenAI.Chat.Completions.ChatCompletionTool;
type Message = OpenAI.Chat.Completions.ChatCompletionMessageParam;
type Load = (task: undefined, names: string[]) => Promise<Tool[]>;

/** Only for the application's default private toolset. A scoped executor
 * supplies a closed list and must never acquire a local tool from here. */
export async function ensureResultReader(
  tools: Tool[], blocked: ReadonlySet<string>, messages: readonly Message[],
  load: Load, depth?: Parameters<typeof needsResultReader>[1],
): Promise<Tool[]> {
  const name = "lies_ergebnis";
  const has = (id: string) => tools.some(t => t.type === "function" && t.function.name === id);
  if (blocked.has(name) || has(name) || !has("mcp_call") || !needsResultReader(messages, depth)) return tools;

  // Discovery by an exact name retains the policy note without loading a
  // second set of schemas. Only append this particular built-in reader.
  const reader = (await load(undefined, [name])).find(t => t.type === "function" && t.function.name === name);
  return reader && !blocked.has(name) ? [...tools, reader] : tools;
}

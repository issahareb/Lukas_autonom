// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The last step before the model: use placeholders. Prompts, tool descriptions and tool results
 * write the operator as {{BETREIBER}} (see api-server/src/lib/operator.ts). Most places put the name
 * in, and that filter is the web underneath it, and what gets here never goes to a provider with an
 * open bracket, no matter what module the text came from. The app logs a function on startup.
 */
type Filter = (text: string) => string;

let filter: Filter | null = null;

export function setPromptFilter(f: Filter | null): void {
  filter = f;
}

export function filterText(text: string): string {
  return filter && text.includes("{{") ? filter(text) : text;
}

function filterContent(content: unknown): unknown {
  if (typeof content === "string") return filterText(content);
  if (Array.isArray(content)) {
    let updated: unknown[] | undefined;
    content.forEach((part, index) => {
      if (!part || typeof part !== "object" || typeof part.text !== "string") return;
      const text = filterText(part.text);
      if (text === part.text) return;
      (updated ??= content.slice())[index] = { ...part, text };
    });
    return updated ?? content;
  }
  return content;
}

/** Messages and tool definitions in one go, unchanged when nothing is done. */
export function filterCall<M extends { content?: unknown }, T>(messages: M[], tools?: T[]): { messages: M[]; tools?: T[] } {
  if (!filter) return { messages, tools };
  // Per-model continuation data is attached to the original object via a
  // WeakMap. Keep identity on no-ops, never transfer it across actual edits.
  let updated: M[] | undefined;
  messages.forEach((message, index) => {
    if (!message || !("content" in message)) return;
    const content = filterContent(message.content);
    if (content === message.content) return;
    (updated ??= messages.slice())[index] = { ...message, content };
  });
  let toolsValue = tools;
  if (tools?.length) {
    const raw = JSON.stringify(tools);
    if (raw.includes("{{")) toolsValue = JSON.parse(filterText(raw)) as T[];
  }
  return { messages: updated ?? messages, tools: toolsValue };
}

// Preserve the existing module API for consumers.
export { setPromptFilter as setzePromptFilter };
export { filterText as filtereText };
export { filterCall as filtereAufruf };

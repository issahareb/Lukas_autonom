// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Der letzte Schritt vor dem Modell: Platzhalter einsetzen.
 *
 * Prompts, Werkzeugbeschreibungen und Werkzeugergebnisse schreiben den
 * Betreiber als {{BETREIBER}} (siehe api-server/src/lib/betreiber.ts). Die
 * meisten Stellen setzen den Namen selbst ein; dieser Filter ist das Netz
 * darunter. Was hier ankommt, geht nie mit einer offenen Klammer an einen
 * Anbieter, ganz gleich, aus welchem Modul der Text kam.
 *
 * Der Kern kennt das Profil nicht. Die App meldet beim Start eine Funktion an.
 */
type Filter = (text: string) => string;

let filter: Filter | null = null;

export function setzePromptFilter(f: Filter | null): void {
  filter = f;
}

export function filtereText(text: string): string {
  return filter && text.includes("{{") ? filter(text) : text;
}

function filtereInhalt(content: unknown): unknown {
  if (typeof content === "string") return filtereText(content);
  if (Array.isArray(content)) {
    let updated: unknown[] | undefined;
    content.forEach((part, index) => {
      if (!part || typeof part !== "object" || typeof part.text !== "string") return;
      const text = filtereText(part.text);
      if (text === part.text) return;
      (updated ??= content.slice())[index] = { ...part, text };
    });
    return updated ?? content;
  }
  return content;
}

/** Nachrichten und Werkzeugdefinitionen in einem Durchgang. Unveraendert, wenn nichts zu tun ist. */
export function filtereAufruf<M extends { content?: unknown }, T>(messages: M[], tools?: T[]): { messages: M[]; tools?: T[] } {
  if (!filter) return { messages, tools };
  // Per-model continuation data is attached to the original object via a
  // WeakMap. Keep identity on no-ops, never transfer it across actual edits.
  let updated: M[] | undefined;
  messages.forEach((message, index) => {
    if (!message || !("content" in message)) return;
    const content = filtereInhalt(message.content);
    if (content === message.content) return;
    (updated ??= messages.slice())[index] = { ...message, content };
  });
  let werkzeuge = tools;
  if (tools?.length) {
    const roh = JSON.stringify(tools);
    if (roh.includes("{{")) werkzeuge = JSON.parse(filtereText(roh)) as T[];
  }
  return { messages: updated ?? messages, tools: werkzeuge };
}

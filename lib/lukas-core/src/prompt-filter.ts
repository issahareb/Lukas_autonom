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
    return content.map((teil) =>
      teil && typeof teil === "object" && typeof (teil as { text?: unknown }).text === "string"
        ? { ...(teil as object), text: filtereText((teil as { text: string }).text) }
        : teil,
    );
  }
  return content;
}

/** Nachrichten und Werkzeugdefinitionen in einem Durchgang. Unveraendert, wenn nichts zu tun ist. */
export function filtereAufruf<M extends { content?: unknown }, T>(messages: M[], tools?: T[]): { messages: M[]; tools?: T[] } {
  if (!filter) return { messages, tools };
  const neu = messages.map((m) => (m && "content" in m ? { ...m, content: filtereInhalt(m.content) } : m)) as M[];
  let werkzeuge = tools;
  if (tools?.length) {
    const roh = JSON.stringify(tools);
    if (roh.includes("{{")) werkzeuge = JSON.parse(filtereText(roh)) as T[];
  }
  return { messages: neu, tools: werkzeuge };
}

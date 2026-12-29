// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

/** One readable line for labels: no control characters, no Markdown marks, cut at a word. */
export function plainLine(text: unknown, max = 60): string {
  if (typeof text !== "string") return "";
  const line = text.slice(0, 2_000).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").replace(/[*_`#>„“”"]+/g, "").replace(/\s+/g, " ").trim();
  const signs = Array.from(line);
  if (signs.length <= max) return line;
  const cut = signs.slice(0, max - 1).join("");
  const word = cut.lastIndexOf(" ");
  return (word > max / 2 ? cut.slice(0, word) : cut).replace(/[\s,;:.–-]+$/u, "") + "…";
}

// The dashboard names a new conversation after the time ("Chat 14:05", "Chat 02:05 PM").
const automatic = /^Chat \d{1,2}[:.]\d{2}(?:\s?[AP]M)?$/iu;

// A message of files alone. The dashboard shows the files instead of this text.
const filesOnly = /^\((?:Datei angehängt|File attached)\)$/;

/** The first message says more than the time. A name that somebody chose stays. */
export function conversationTitle(title: string, firstMessage?: string | null): string {
  if (!automatic.test(title)) return title;
  const text = firstMessage?.trim() ?? "";
  if (filesOnly.test(text)) return title;
  return plainLine(text.startsWith("/") ? text.split(/\s/, 1)[0] : text) || title;
}

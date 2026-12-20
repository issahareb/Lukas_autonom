// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Server sent events read line by line — but only when a line is really full. That sounds like petty
 * stuff and was the reason why Lukas did not respond sporadically. The chat gets the finished answer
 * as ONE big data: package. A large packet doesn't arrive in a network bite. If you take each bite
 * apart and immediately chase each line through JSON.parse, you lose the last cut-off line — and
 * with it, the whole answer. Short answers fit into a bite and arrived, for a long time.
 */

export type SseSchnitt = {
  /** Lines that are guaranteed to be complete. */
  zeilen: string[];
  /** Started line waiting for the next bite. */
  rest: string;
};

export function takeCompleteLines(puffer: string): SseSchnitt {
  const grenze = puffer.lastIndexOf("\n");
  if (grenze < 0) return { zeilen: [], rest: puffer };
  return {
    zeilen: puffer.slice(0, grenze).split("\n"),
    rest: puffer.slice(grenze + 1),
  };
}

/** The payload of a data: line. Everything else (including ":" signs of life) falls out. */
export function parseSseData(zeile: string): Record<string, unknown> | null {
  if (!zeile.startsWith("data: ")) return null;
  try {
    const wert = JSON.parse(zeile.slice(6));
    return wert && typeof wert === "object" ? (wert as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Lukas checks every sentence before it leaves the server, so an answer arrives in whole sentences,
 * with pauses in between. This turns them into an even flow. The iPhone app does the same in
 * apps/ios/LukasKit/Sources/LukasKit/TextFlow.swift.
 */
export type Flow = { position: number; speed: number };
export const still: Flow = { position: 0, speed: 0 };

/** One step toward `length` characters. `complete`: nothing more will come, so the rest does not have to last. */
export function advance(flow: Flow, length: number, seconds: number, complete: boolean): Flow {
  // Back from another tab: no hectic catching up.
  const time = Math.min(Math.max(seconds, 0), 0.25), left = length - flow.position;
  if (left <= 0) {
    const speed = flow.speed * Math.max(0, 1 - time / 0.15);
    return { position: length, speed: speed < 4 ? 0 : speed };
  }
  const wanted = complete ? Math.max(320, left / 0.3) : Math.max(45, left / 1.1);
  const speed = flow.speed + (wanted - flow.speed) * Math.min(1, time / (complete ? 0.08 : 0.22));
  return { position: Math.min(length, flow.position + speed * time), speed };
}
/** The characters that have just appeared and are still fading in. */
export const fresh = (flow: Flow) => Math.floor(Math.min(26, flow.speed * 0.3));

/** A cut never goes through an emoji. */
export function beginning(text: string, position: number): string {
  let end = Math.floor(position);
  // The second half of a character, a joined one, or a variation sign belongs to what is before it.
  while (end < text.length && (/[\uDC00-\uDFFF\u200D\uFE0F]/.test(text[end]!) || (end > 0 && text[end - 1] === "\u200D"))) end++;
  return text.slice(0, end);
}

/** A text that is still being written, without the signs that only make sense once they are complete. */
export function tidied(text: string): string {
  const lines = text.split("\n");
  if (lines.filter(line => /^\s*(```|~~~)/.test(line)).length % 2) return text;
  let bars = 0;
  while (bars < lines.length && /^\s*\|/.test(lines[lines.length - 1 - bars]!)) bars++;
  if (bars) return (bars < 3 ? lines.slice(0, -bars) : lines).join("\n");
  let last = lines.pop()!;
  if (/^\s*([-+*#>`_]+|\d{1,3}[.)])\s*(\[.?\]?)?\s*$/.test(last)) return lines.join("\n");
  last = last.replace(/!?\[([^\]\[]*)(\]|\]\([^)\s]*)?$/, "$1");
  for (const mark of ["`", "**"]) {
    if (last.split(mark).length % 2) continue;
    if (last.endsWith(mark)) last = last.slice(0, -mark.length);
    else if (mark === "**" && last.endsWith("*")) last += "*";
    else last = last.trimEnd() + mark;
  }
  return [...lines, last.replace(/ \*$/, "")].join("\n");
}

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
type Best = Readonly<{ status: "accepted"; text: string; score: number }>;
const incomplete = Object.freeze({ status: "incomplete" as const });
const normalized = (s: string) =>
  s.normalize("NFC").trim().replace(/\s+/gu, " ");

/** The caller supplies independent validators. A proposal cannot score
 * itself. A tie, invalid response or provider failure leaves the best intact.
 * This module schedules no work and confers no permission to call tools. */
export function createAnswerReview(
  problems: (text: string) => readonly string[],
  score: (text: string) => number,
) {
  const seen = new Set<string>();
  let best: Best | undefined;
  let previous: Set<string> | undefined;
  let attempts = 0,
    waiting = false,
    progress = false,
    stopped = false;
  function observe(text: string) {
    if (stopped || (previous && !waiting)) return;
    waiting = false;
    const candidate = text.trim(),
      key = candidate.normalize("NFC");
    if (!key || seen.has(key)) {
      stopped = true;
      return;
    }
    seen.add(key);
    const missing = new Set(problems(candidate));
    progress =
      !!previous &&
      missing.size < previous.size &&
      [...missing].every((item) => previous!.has(item));
    previous = missing;
    if (missing.size) return;
    const points = score(candidate);
    if (!Number.isFinite(points) || points < 0 || points > 1) {
      stopped = true;
      return;
    }
    if (!best || points > best.score) {
      best = Object.freeze({
        status: "accepted",
        text: candidate,
        score: points,
      });
      progress = true;
    }
  }
  function takeAttempt(authorized: boolean) {
    if (
      !previous ||
      waiting ||
      stopped ||
      !authorized ||
      attempts >= 2 ||
      best?.score === 1 ||
      (attempts > 0 && !progress)
    )
      return false;
    attempts++;
    waiting = true;
    return true;
  }
  return Object.freeze({
    observe,
    takeAttempt,
    result: () => best ?? incomplete,
  });
}

// Voice polish may improve formatting or remove a repeated sentence.
// Preserve clause order, numbers, units, uncertainty, citations and code.
// Do not use lexical overlap as a substitute for proof of equivalence.
function polishShape(raw: string) {
  const clean = raw
    .trim()
    .replace(/^(?:Gerne|Sehr gerne|Natürlich|Sure|Certainly)![ \n]+/u, "");
  const blocks = clean.split(/(?<=[.!?])\s+/u);
  const kept: string[] = [];
  let penalty = 0;
  for (const block of blocks) {
    const text = normalized(block);
    if (text === kept.at(-1) && text.length >= 12 && /\s/u.test(text)) {
      penalty++;
      continue;
    }
    kept.push(text);
  }
  const compact = kept.join(" ");
  const clutter = raw.match(/(?:[^\S\n]{2,}|\n{3,})/gu)?.length ?? 0;
  // A short heading can also be separated from a single status line.
  // Never count a time, URL or bare identifier as a heading.
  const labelled = /^[\p{L}][\p{L} -]{1,39}: [^\n]{6,}$/u.test(clean);
  const grouped = (kept.length > 1 || labelled) && !clean.includes("\n");
  return {
    compact,
    quality:
      1 /
      (1 + penalty + clutter + Number(grouped) + Number(raw.trim() !== clean)),
  };
}
const protectedLayout = (draft: string) =>
  /[<>{}\x60]|\n[ \t]+|\|.*\||(?:^|\n)(?:[*#]|[-+]\s|\d+\.\s)/u.test(draft);
export function canPolish(draft: string) {
  return (
    draft.length <= 64000 &&
    !protectedLayout(draft) &&
    polishShape(draft).quality < 1
  );
}
export function keepFaithfulRewrite(draft: string, polish: string): string {
  const original = draft.trim();
  if (
    !original ||
    !canPolish(draft) ||
    polish.length > 64000 ||
    protectedLayout(polish)
  )
    return original;
  const shape = polishShape(original);
  const review = createAnswerReview(
    (text) => (polishShape(text).compact === shape.compact ? [] : ["content"]),
    (text) => polishShape(text).quality,
  );
  review.observe(original);
  if (review.takeAttempt(true)) review.observe(polish);
  const result = review.result();
  return result.status === "accepted" ? result.text : original;
}

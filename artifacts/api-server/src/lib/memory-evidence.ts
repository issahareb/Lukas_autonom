// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

import { workReferences, hasWorkReference } from "@workspace/lukas-core/agent/work-references";
import { auftragsSpeicher as jobStorage } from "./ai/result-store";

// A just-inserted user request is not an independent source. Match both
// representations written by the chat, without deleting their history.
const currentInput = jobStorage(() => ({ id: 0, copy: "" }));
export function markCurrentInput(id: number, speaker: string, text: string) {
  const local = currentInput();
  if (!local) return;
  local.id = id;
  local.copy = (speaker + ": " + text.trim()).slice(0, 4000);
}
export function isCurrentInput(id: number): boolean {
  return currentInput()?.id === id;
}
export function isCurrentCopy(category: string, content: string): boolean {
  return category === "conversation" && currentInput()?.copy === content;
}

// Keep entity constraints separate from semantic ranking. The suffix of a
// reference and the spelling of a surname can identify a different customer.
// This narrows a retrieval result, and does not replace access checks.
const tokens = (s: string): string[] =>
  s
    .normalize("NFC")
    .replaceAll("'", "’")
    .toLocaleLowerCase("de")
    .match(/[\p{L}\p{N}]+(?:[-_’][\p{L}\p{N}]+)*/gu) ?? [];

export function identityConstraint(question: string) {
  const q = question.normalize("NFC").replaceAll("'", "’");
  // A hyphenated product name without digits or an ordinary date is not a
  // record number. Match whole tokens, including prefixes and suffixes.
  const work = workReferences(q);
  const refs = new Set(
    tokens(q).filter((t) => !/^(?:pr|issue)-\d+$/i.test(t) &&
      /^[a-z]{2,12}[-_]\d{3,}(?:[-_][a-z0-9]+)*$/u.test(t),
    ),
  );
  const people: string[] = [];
  for (const match of q.matchAll(
    /(?:^|[^\p{L}\p{N}])(?:[Hh]errn?|[Ff]rau|(?:Mr|Mrs|Ms)\.?)\s+(?:(?:Dr|Prof)\.\s+)*(\p{Lu}[\p{L}’-]{1,})(?=$|[^\p{L}’-])/gu,
  )) {
    // Multiple capitalised words can denote a full name. Avoid interpreting
    // a first name as a unique surname in a more complicated query.
    const rest = q.slice(match.index! + match[0].length);
    if (!/^\s+\p{Lu}/u.test(rest))
      people.push(match[1]!.toLocaleLowerCase("de").replace(/’s$/u, ""));
  }
  if (!refs.size && !people.length && !work.length) return () => true;
  return (text: string) => {
    const seen = new Set(tokens(text));
    return (
      hasWorkReference(work, text) &&
      (!refs.size || [...refs].some((key) => seen.has(key))) &&
      (!people.length || people.some((name) => seen.has(name) || seen.has(name + "’s")))
    );
  };
}

// A list made entirely of a few repeated keywords should never gain a
// relevance bonus just by repeating those terms. Keep it as a fallback.
export function memoryWeight(
  content: string,
  days: number,
  fullEvidence: boolean,
) {
  const words = tokens(content);
  const counts = new Map<string, number>();
  for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1);
  const sparse =
    words.length >= 6 &&
    counts.size <= 4 &&
    [...counts.values()].every((n) => n >= 2);
  const recency = Math.exp(-Math.max(0, days) / 30);
  const age = Math.max(fullEvidence ? 0.68 : 0.3, recency);
  return age * (sparse ? 0.1 : 1);
}

// A small, deliberately bounded German inflection rule for compound nouns.
// Strong verbs alternate vowels in the present tense. Global umlaut removal
// would also merge people's names and weak verbs with unrelated nouns.
const strong = new Set([
  "blas", "brat", "fall", "fang", "fahr", "grab", "halt", "lauf",
  "schlaf", "schlag", "stoß", "trag", "wachs", "wasch",
]);

/** Return an extra search term only in ranking, never in the quoted source.
 * An explicitly named subject must already match as an independent token. */
export function actionInCompound(question: string) {
  const match = /^(?:[Ww]o(?:mit|hin)?|[Ww]ie)\s+([a-zäöüß]{4,}t)\s+(\p{Lu}[\p{L}’-]{2,})(?=$|[\s?,.!])/u.exec(question.normalize("NFC").trim());
  if (!match) return;
  const verb = match[1]!;
  const stem = verb.slice(0, -1).replace("ä", "a").replace("ö", "o");
  if (!strong.has(stem)) return;
  const subject = match[2]!.toLocaleLowerCase("de");
  return (source: string) => {
    const parts = tokens(source);
    return parts.includes(subject) && !parts.includes(verb) &&
      parts.some(t => t !== subject && t.startsWith(stem) && t.length >= stem.length + 3)
      ? verb : undefined;
  };
}

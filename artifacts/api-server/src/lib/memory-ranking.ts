// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// These signals are limited to reranking. Never interpolate derived text
// into an excerpt, promote provenance or widen entity constraints.
const terms = (s: string) =>
  s
    .normalize("NFC")
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? [];

/** A short "how do we <verb> <object>?" question can be answered by a
 * single German nominal compound. Match both halves on the same word.
 * Umlaut variants are only valid inside that complete compound. */
export function nominalProcess(question: string) {
  const match =
    /^(?:wie|wo|womit|wodurch)\s+([a-zäöüß]{3,30}(?:en|ern|eln))\s+wir\s+(?:(?:die|einen?|unsere)\s+)?(\p{Lu}\p{L}{3,47})\s*[?.!]?$/iu.exec(
      question.normalize("NFC").trim(),
    );
  if (!match) return;
  const verb = match[1]!.toLowerCase().replace(/e?n$/u, "");
  const noun = match[2]!.toLowerCase();
  if (verb.length < 4) return;
  const forms = new Set([noun, noun.replace(/(?:e|en|er|n|s)$/u, "")]);
  for (const form of [...forms]) {
    if (form.length < 4) continue;
    forms.add(form.replace("ä", "a").replace("ö", "o").replace("ü", "u"));
  }
  const compounds = new Set<string>();
  for (const form of forms) {
    if (form.length < 4) continue;
    for (const connector of ["", "s", "en"])
      compounds.add(form + connector + verb + "ung");
  }
  return (source: string) => terms(source).some((word) => compounds.has(word));
}

/** The topic must be an exact tag and a separate query term must appear
 * in the actual body. A tag alone never establishes an identity or fact. */
export function hasTaggedSubject(
  queryTerms: readonly string[],
  tags: unknown,
  body: string,
) {
  if (
    queryTerms.length < 2 ||
    queryTerms.length > 4 ||
    !Array.isArray(tags) ||
    !tags.length
  )
    return false;
  const labels = new Set<string>(
    tags
      .slice(0, 20)
      .flatMap((tag) =>
        typeof tag === "string" &&
        /^[\p{L}]{4,50}$/u.test(tag) &&
        !/^(?:chat|dashboard|user|assistant|import|external|system|personal)$/iu.test(
          tag,
        )
          ? [tag.normalize("NFC").toLowerCase()]
          : [],
      ),
  );
  if (!queryTerms.some((t) => labels.has(t))) return false;
  const words = new Set(terms(body));
  const other = queryTerms.filter((t) => !labels.has(t));
  return (
    !!other.length &&
    other.some((t) => t.length >= 4) &&
    other.every((t) => words.has(t))
  );
}

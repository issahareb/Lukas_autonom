// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libFactCheckMessages as localizedCopy } from "../locales/de";
// The website can replace an unsupported sentence before publication.
// A phone transcript is already audible and can only be flagged.
// A matching unit and value cannot validate the complete business claim.

/** Include amounts and dates even when the unit is only implied. */
const REQUIRED =
  /€|\beur\b|euro|\$|usd|chf|£|preis|price|kost|cost|rabatt|discount|nachlass|%|prozent|percent|frist|lieferzeit|innerhalb|within|bis zum|bis spätestens|garantie|guarantee|\btagen?\b|\bdays?\b|\bwochen?\b|\bweeks?\b|\bmonat(e|en)?\b|\bmonths?\b|\bstunden?\b|\bhours?\b|\buhr\b|\d{1,2}\.\d{1,2}\./i;

const NUMBER = /\d+(?:[.,\u00a0\u202f ]\d{3})*(?:[.,]\d+)?/g;

/** "1.500" = "1500" = "1,500" = "1 500"; "49,90" = "49.9"; "10.00" = "10". */
export function normNumber(raw: string): string {
  let s = raw.replace(/[\u00a0\u202f ]/g, "");
  s = s.replace(/[.,](?=\d{3}(?!\d))/g, "");
  s = s.replace(",", ".");
  if (s.includes(".")) s = s.replace(/\.?0+$/, "");
  return s;
}

export function numbersIn(text: string): string[] {
  return [...text.matchAll(NUMBER)].map((m) => normNumber(m[0])).filter(Boolean);
}

export function knownNumbers(...sources: string[]): Set<string> {
  return new Set(sources.flatMap(numbersIn));
}

// Compare explicit quantities, not just digit sequences. Bind the unit to
// each occurrence so a price and a shipping time in one line stay distinct.
// Deliberately keep business days separate from calendar days.
const units: ReadonlyArray<[string, RegExp]> = [
  ["EUR", /^(?:€|eur(?:os?)?\b)/i],
  ["USD", /^(?:us\$|\$|usd\b|(?:us[ -]?)?dollars?\b)/i],
  ["GBP", /^(?:£|gbp\b|pounds?\b|pfund\b)/i],
  ["CHF", /^(?:chf\b|(?:schweizer )?franken\b|swiss francs?\b)/i],
  ["percent", /^(?:%|percent\b|per cent\b|prozent\b)/i],
  ["second", /^(?:sekunden?|seconds?|sec)\b/i],
  ["minute", /^(?:minuten?|minutes?|min)\b/i],
  ["hour", /^(?:stunden?|hours?|hrs?|std)\b/i],
  ["business-day", /^(?:werktag(?:e|en)?|arbeitstag(?:e|en)?|(?:working|business)[ -]days?)\b/i],
  ["day", /^(?:tag(?:e|en)?|days?)\b/i],
  ["week", /^(?:wochen?|weeks?)\b/i],
  ["month", /^(?:monat(?:e|en)?|months?)\b/i],
  ["year", /^(?:jahr(?:e|en)?|years?)\b/i],
];

const moneyUnits = new Set(["EUR", "USD", "GBP", "CHF"]);
const PRICE_BEFORE = /\b(?:price|costs?|preis|kosten?|kostet|budget)(?:\s+(?:of|is|are|von|beträgt|liegt bei))?\s*[:=]?\s*$/i;

function quantity(text: string, match: RegExpExecArray) {
  const following = text.slice(match.index + match[0].length, match.index + match[0].length + 36).trimStart();
  const suffix = units.find(([, pattern]) => pattern.test(following.replace(/^[-‐‑](?=\p{L})/u, "")))?.[0];
  const leading = text.slice(Math.max(0, match.index - 48), match.index);
  // A dash between two amounts is a range, not a negative sign.
  const before = leading.replace(/(?<!\d)[−-]\s*$/, "");
  const marker = /(?:\b(?:eur|usd|gbp|chf)|us\$|[€$£])\s*$/i.exec(before);
  const markerStart = marker && !/\d\s*$/.test(before.slice(0, marker.index)) ? marker.index : undefined;
  const prefix = markerStart === undefined ? undefined
    : units.find(([, pattern]) => pattern.test(before.slice(markerStart)))?.[0];
  const negative = before !== leading ||
    (markerStart !== undefined && /(?<!\d)[−-]\s*$/.test(before.slice(0, markerStart)));
  const number = (negative ? "-" : "") + normNumber(match[0]);
  const unit = prefix && suffix && prefix !== suffix ? "conflicting"
    : suffix ?? prefix ?? (PRICE_BEFORE.test(before) ? "unspecified-price" : undefined);
  return { number, unit };
}

function quantities(text: string) {
  return [...text.matchAll(NUMBER)].map(match => quantity(text, match));
}

function approvedFigures(sources: readonly string[]) {
  const values = new Set<string>();
  const measured = new Set<string>();
  for (const source of sources) {
    for (const { number, unit } of quantities(source)) {
      if (unit === "conflicting") continue;
      values.add(number);
      if (unit) measured.add(unit + "/" + number);
      if (unit && moneyUnits.has(unit)) measured.add("unspecified-price/" + number);
    }
  }
  return { values, measured };
}

type Figures = ReturnType<typeof approvedFigures>;

// Allow a request or a budget to be repeated as such. A number from a
// visitor is not a price list, even if they repeat it on several turns.
// These are deliberately narrow English and German wording cues.
function quotesRequest(sentence: string): boolean {
  if (/\b(?:our|we|guarantee\w*|promise\w*|fixed price|your price|agreed|confirmed|wir|unser\w*|festpreis|garantier\w*|bestätig\w*|geht das|zugesagt)\b/i.test(sentence)) return false;
  return /\b(?:(?:your|visitor|customer|requested) (?:budget|request|deadline|target)|you (?:mentioned|asked|requested|said)|i (?:can |will )?check|(?:dein|euer|ihr)(?:e|en|em)? (?:budget|wunsch\w*|anfrage)|(?:du hast|sie haben).{0,80}(?:genannt|angefragt|erwähnt)|prüfe ich|passt ein budget)\b/i.test(sentence);
}

function hasFigure(known: Figures, number: string, unit: string | undefined) {
  return unit ? known.measured.has(unit + "/" + number) : known.values.has(number);
}

/** A bare Set preserves the public helper for callers with number-only
 * knowledge. Both web and telephone use the evidence with units. */
export function checkSentence(
  sentence: string,
  known: Set<string> | Figures,
  visitor?: Figures,
): string[] | null {
  const figures = quantities(sentence);
  if (!REQUIRED.test(sentence) && !figures.some(figure => figure.unit)) return null;
  const missing = new Set<string>();
  const quoted = visitor && quotesRequest(sentence) ? visitor : undefined;
  for (const { number, unit } of figures) {
    const found = known instanceof Set ? known.has(number)
      : hasFigure(known, number, unit) || (quoted && hasFigure(quoted, number, unit));
    if (!found) missing.add(number);
  }
  return missing.size ? [...missing] : null;
}

// Keep digits with their decimal separators and dates such as "24. Dezember".
const LIMIT = /[.!?…]+["'»«)\]]*\s+|\n+/g;
const PRICE_END = /(?:\b(?:eur|usd|gbp|chf)|[€$£])\s*[−-]?\s*[\d.,\u00a0\u202f ]+$/i;

export class SentenceBuffer {
  private rest = "";
  /** Take a piece of text and return the strings that are now complete. */
  push(piece: string): string[] {
    this.rest += piece;
    const sentences: string[] = [];
    let start = 0;
    for (const m of this.rest.matchAll(LIMIT)) {
      // In "Your budget is €710. We offer ..." the second sentence has
      // independent evidence. A plain ordinal may still belong to a date.
      if (m[0][0] === "." && /\d/.test(this.rest[m.index - 1] ?? "") &&
          !PRICE_END.test(this.rest.slice(Math.max(start, m.index - 48), m.index))) continue;
      const end = m.index + m[0].length;
      sentences.push(this.rest.slice(start, end));
      start = end;
    }
    this.rest = this.rest.slice(start);
    return sentences;
  }
  ende(): string[] {
    const r = this.rest;
    this.rest = "";
    return r ? [r] : [];
  }
}

export function replacementSentence(sentence: string, language?: "en" | "de"): string {
  const trailingSpace = sentence.match(/\s*$/)?.[0] ?? "";
  if (language === "en" || /\b(the|and|you|price|costs?|days?|within)\b/i.test(sentence)) {
    return "I can't confirm that exact figure here — it's best clarified personally." + (trailingSpace || " ");
  }
  return localizedCopy.ersatzSentenceCanNotGiveExactValue + (trailingSpace || " ");
}

export type FactCheckFinding = { satz: string; fehlend: string[] };

/** Buffer and check an entire sentence before emitting its first fragment. */
export function factsFilter(
  sources: readonly string[],
  atFund: (f: FactCheckFinding) => void,
  language?: "en" | "de",
  visitorTurns: readonly string[] = [],
) {
  const known = approvedFigures(sources);
  const visitor = approvedFigures(visitorTurns);
  const buffer = new SentenceBuffer();
  const check = (sentences: string[]) => sentences.map((s) => {
    const missing = checkSentence(s, known, visitor);
    if (!missing) return s;
    atFund({ satz: s.trim(), fehlend: missing });
    return replacementSentence(s, language);
  }).join("");
  return {
    push: (piece: string) => check(buffer.push(piece)),
    ende: () => check(buffer.ende()),
    // Validate a complete, independent field without touching the streamed answer.
    accepts(text: string): boolean {
      const field = new SentenceBuffer();
      return check([...field.push(text), ...field.ende()]) === text;
    },
  };
}

/** Observe spoken replies after the fact. Flush pending assistant speech
 * before accepting any new caller evidence. Transcript fragments within
 * one caller turn can be adjacent digits. Separate turns never are. */
export function factsObserver(sources: string[], atFund: (f: FactCheckFinding) => void) {
  const approved = approvedFigures(sources);
  const buffer = new SentenceBuffer();
  let said = "";
  let speaking = false;
  let previous: ReturnType<typeof approvedFigures> | undefined;
  const check = (sentences: string[]) => {
    if (!sentences.length) return;
    previous ??= approvedFigures(said.split("\n"));
    for (const sentence of sentences) {
      const missing = checkSentence(sentence, approved, previous);
      if (missing) atFund({ satz: sentence.trim(), fehlend: missing });
    }
  };
  return {
    observe(role: "user" | "assistant", text: string) {
      if (role === "user") {
        if (speaking) {
          check(buffer.ende());
          said += "\n";
          speaking = false;
        }
        said = (said + text).slice(-20_000);
        previous = undefined;
        return;
      }
      speaking = true;
      check(buffer.push(text));
    },
    ende: () => check(buffer.ende()),
  };
}

// Preserve the existing module API for consumers.
export { SentenceBuffer as Satzpuffer };
export { normNumber as normZahl };
export { numbersIn as zahlenIn };
export { knownNumbers as bekannteZahlen };
export { checkSentence as pruefeSatz };
export { replacementSentence as ersatzSatz };
export { factsFilter as faktenFilter };
export { factsObserver as faktenBeobachter };

export type { FactCheckFinding as Fund };

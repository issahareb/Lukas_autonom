// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libFactCheckMessages as localizedCopy } from "../locales/de";
/*
 * FACT TEST — Paying customers only when they're standing somewhere, website chat and phone talk to
 * strangers without permission per message, and so far, it just had the "not to invent anything."
 * But a statement is not a test: a confident model still gives a plausible price, delivery time or
 * discount that never existed. But he can check whether a number that carries a promise has a source
 * at all. This is exactly what happens here, sentence by sentence: - A sentence that has a number
 * AND a price, percentage or time reference ("costs", "€", "%", "within", "days", ...). - Every
 * number in it must be in the released knowledge (system prompt with company knowledge) or in the
 * words of the opposite party. - Otherwise, the sentence does NOT go out in the chat; in its place
 * an honest substitute sentence. He has already spoken on the phone, where he is marked for the
 * daily report. Consciously strict: even a properly charged sum ("3 x 500 € = 1,500 €") fails if
 * 1,500 is nowhere.
 */

/** Number with reference to price, percentage, deadline or deadline. */
const REQUIRED =
  /€|\beur\b|euro|\$|usd|chf|£|preis|price|kost|cost|rabatt|discount|nachlass|%|prozent|percent|frist|lieferzeit|innerhalb|within|bis zum|bis spätestens|garantie|guarantee|\btagen?\b|\bdays?\b|\bwochen?\b|\bweeks?\b|\bmonat(e|en)?\b|\bmonths?\b|\bstunden?\b|\bhours?\b|\buhr\b|\d{1,2}\.\d{1,2}\./i;

const NUMBER = /\d+(?:[.,\u00a0\u202f ]\d{3})*(?:[.,]\d+)?/g;

/** "1.500" = "1500" = "1,500" = "1 500"; "49,90" = "49.9"; "10.00" = "10". */
function normNumber(raw: string): string {
  let s = raw.replace(/[\u00a0\u202f ]/g, "");
  s = s.replace(/[.,](?=\d{3}(?!\d))/g, "");
  s = s.replace(",", ".");
  if (s.includes(".")) s = s.replace(/\.?0+$/, "");
  return s;
}

function numbersIn(text: string): string[] {
  return [...text.matchAll(NUMBER)].map((m) => normNumber(m[0])).filter(Boolean);
}

function knownNumbers(...sources: string[]): Set<string> {
  return new Set(sources.flatMap(numbersIn));
}

/** zero = harmless; otherwise the numbers without source. */
function checkSentence(sentence: string, known: Set<string>): string[] | null {
  if (!REQUIRED.test(sentence)) return null;
  const missing = [...new Set(numbersIn(sentence).filter((z) => !known.has(z)))];
  return missing.length ? missing : null;
}

/*
 * A point after a digit is not a limit ("1,500", "on December 24"), otherwise the number would be
 * separated from its reference and neither of the two parts would be subject to verification.
 */
const LIMIT = /(?<!\d)[.!?…]+["'»«)\]]*\s+|\n+/g;

export class Satzpuffer {
  private rest = "";
  /** Take a piece of text and return the strings that are now complete. */
  push(piece: string): string[] {
    this.rest += piece;
    const sentences: string[] = [];
    let start = 0;
    for (const m of this.rest.matchAll(LIMIT)) {
      const end = m.index! + m[0].length;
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

function ersatzSentence(sentence: string, language?: "en" | "de"): string {
  const leer = sentence.match(/\s*$/)?.[0] ?? "";
  if (language === "en" || /\b(the|and|you|price|costs?|days?|within)\b/i.test(sentence)) {
    return "I can't confirm that exact figure here — it's best clarified personally." + (leer || " ");
  }
  return localizedCopy.ersatzSentenceCanNotGiveExactValue + (leer || " ");
}

export type Fund = { satz: string; fehlend: string[] };

/*
 * Filter for a streamed channel. push() returns what is allowed out; a set is not output until it is
 * complete and checked.
 */
function factsFilter(sources: string[], atFund: (f: Fund) => void, language?: "en" | "de") {
  const known = knownNumbers(...sources);
  const puffer = new Satzpuffer();
  const check = (sentences: string[]) => sentences.map((s) => {
    const missing = checkSentence(s, known);
    if (!missing) return s;
    atFund({ satz: s.trim(), fehlend: missing });
    return ersatzSentence(s, language);
  }).join("");
  return {
    push: (piece: string) => check(puffer.push(piece)),
    ende: () => check(puffer.ende()),
  };
}

/*
 * Speaking canal observer (phone): no more replacement, just marking, and the caller's words will be
 * the source once they've fallen.
 */
function factsObserver(sources: string[], atFund: (f: Fund) => void) {
  const known = knownNumbers(...sources);
  const puffer = new Satzpuffer();
  // Entire text of the caller: a number can arrive distributed over two transcript pieces.
  let said = "";
  const check = (sentences: string[]) => {
    if (!sentences.length) return;
    const alsoSaid = new Set([...known, ...numbersIn(said)]);
    for (const s of sentences) {
      const missing = checkSentence(s, alsoSaid);
      if (missing) atFund({ satz: s.trim(), fehlend: missing });
    }
  };
  return {
    observe(role: "user" | "assistant", text: string) {
      if (role === "user") { said = (said + text).slice(-20_000); return; }
      check(puffer.push(text));
    },
    ende: () => check(puffer.ende()),
  };
}

// Preserve the existing module API for consumers.
export { normNumber as normZahl };
export { numbersIn as zahlenIn };
export { knownNumbers as bekannteZahlen };
export { checkSentence as pruefeSatz };
export { ersatzSentence as ersatzSatz };
export { factsFilter as faktenFilter };
export { factsObserver as faktenBeobachter };

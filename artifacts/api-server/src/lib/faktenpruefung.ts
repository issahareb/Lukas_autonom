// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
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
const PFLICHT =
  /€|\beur\b|euro|\$|usd|chf|£|preis|price|kost|cost|rabatt|discount|nachlass|%|prozent|percent|frist|lieferzeit|innerhalb|within|bis zum|bis spätestens|garantie|guarantee|\btagen?\b|\bdays?\b|\bwochen?\b|\bweeks?\b|\bmonat(e|en)?\b|\bmonths?\b|\bstunden?\b|\bhours?\b|\buhr\b|\d{1,2}\.\d{1,2}\./i;

const ZAHL = /\d+(?:[.,\u00a0\u202f ]\d{3})*(?:[.,]\d+)?/g;

/** "1.500" = "1500" = "1,500" = "1 500"; "49,90" = "49.9"; "10.00" = "10". */
export function normZahl(roh: string): string {
  let s = roh.replace(/[\u00a0\u202f ]/g, "");
  s = s.replace(/[.,](?=\d{3}(?!\d))/g, "");
  s = s.replace(",", ".");
  if (s.includes(".")) s = s.replace(/\.?0+$/, "");
  return s;
}

export function zahlenIn(text: string): string[] {
  return [...text.matchAll(ZAHL)].map((m) => normZahl(m[0])).filter(Boolean);
}

export function bekannteZahlen(...quellen: string[]): Set<string> {
  return new Set(quellen.flatMap(zahlenIn));
}

/** zero = harmless; otherwise the numbers without source. */
export function pruefeSatz(satz: string, bekannt: Set<string>): string[] | null {
  if (!PFLICHT.test(satz)) return null;
  const fehlend = [...new Set(zahlenIn(satz).filter((z) => !bekannt.has(z)))];
  return fehlend.length ? fehlend : null;
}

/*
 * A point after a digit is not a limit ("1,500", "on December 24"), otherwise the number would be
 * separated from its reference and neither of the two parts would be subject to verification.
 */
const GRENZE = /(?<!\d)[.!?…]+["'»«)\]]*\s+|\n+/g;

export class Satzpuffer {
  private rest = "";
  /** Take a piece of text and return the strings that are now complete. */
  push(stueck: string): string[] {
    this.rest += stueck;
    const saetze: string[] = [];
    let start = 0;
    for (const m of this.rest.matchAll(GRENZE)) {
      const ende = m.index! + m[0].length;
      saetze.push(this.rest.slice(start, ende));
      start = ende;
    }
    this.rest = this.rest.slice(start);
    return saetze;
  }
  ende(): string[] {
    const r = this.rest;
    this.rest = "";
    return r ? [r] : [];
  }
}

export function ersatzSatz(satz: string): string {
  const leer = satz.match(/\s*$/)?.[0] ?? "";
  if (/\b(the|and|you|price|costs?|days?|within)\b/i.test(satz)) {
    return "I can't confirm that exact figure here — it's best clarified personally." + (leer || " ");
  }
  return "Den genauen Wert kann ich dir hier nicht verbindlich nennen – das klären wir am besten persönlich." + (leer || " ");
}

export type Fund = { satz: string; fehlend: string[] };

/*
 * Filter for a streamed channel. push() returns what is allowed out; a set is not output until it is
 * complete and checked.
 */
export function faktenFilter(quellen: string[], beiFund: (f: Fund) => void) {
  const bekannt = bekannteZahlen(...quellen);
  const puffer = new Satzpuffer();
  const pruefe = (saetze: string[]) => saetze.map((s) => {
    const fehlend = pruefeSatz(s, bekannt);
    if (!fehlend) return s;
    beiFund({ satz: s.trim(), fehlend });
    return ersatzSatz(s);
  }).join("");
  return {
    push: (stueck: string) => pruefe(puffer.push(stueck)),
    ende: () => pruefe(puffer.ende()),
  };
}

/*
 * Speaking canal observer (phone): no more replacement, just marking, and the caller's words will be
 * the source once they've fallen.
 */
export function faktenBeobachter(quellen: string[], beiFund: (f: Fund) => void) {
  const bekannt = bekannteZahlen(...quellen);
  const puffer = new Satzpuffer();
  // Entire text of the caller: a number can arrive distributed over two transcript pieces.
  let gesagt = "";
  const pruefe = (saetze: string[]) => {
    if (!saetze.length) return;
    const auchGesagt = new Set([...bekannt, ...zahlenIn(gesagt)]);
    for (const s of saetze) {
      const fehlend = pruefeSatz(s, auchGesagt);
      if (fehlend) beiFund({ satz: s.trim(), fehlend });
    }
  };
  return {
    observe(role: "user" | "assistant", text: string) {
      if (role === "user") { gesagt = (gesagt + text).slice(-20_000); return; }
      pruefe(puffer.push(text));
    },
    ende: () => pruefe(puffer.ende()),
  };
}

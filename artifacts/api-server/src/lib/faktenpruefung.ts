// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * FAKTENPRUEFUNG — Zahlen an Kunden nur, wenn sie irgendwo stehen.
 *
 * Website-Chat und Telefon sprechen ohne Freigabe pro Nachricht mit Fremden.
 * Bisher galt dort nur die Anweisung "nichts dazuerfinden". Eine Anweisung
 * ist aber keine Pruefung: ein selbstsicheres Modell nennt trotzdem einen
 * plausiblen Preis, eine Lieferzeit oder einen Rabatt, den es nie gab.
 *
 * Code kann nicht entscheiden, ob ein Satz stimmt. Er kann aber pruefen, ob
 * eine Zahl, die ein Versprechen traegt, ueberhaupt eine Quelle hat. Genau
 * das passiert hier, Satz fuer Satz:
 *
 *   - Pruefpflichtig ist ein Satz, der eine Zahl UND einen Preis-, Prozent-
 *     oder Fristbezug hat ("kostet", "€", "%", "innerhalb", "Tage", ...).
 *   - Jede Zahl darin muss im freigegebenen Wissen (System-Prompt mit
 *     Firmenwissen) oder in den Worten des Gegenuebers stehen.
 *   - Sonst geht der Satz im Chat NICHT hinaus; an seine Stelle tritt ein
 *     ehrlicher Ersatzsatz. Am Telefon ist er schon gesprochen; dort wird er
 *     fuer den Tagesbericht markiert.
 *
 * Bewusst streng: auch eine richtig GERECHNETE Summe ("3 x 500 € = 1.500 €")
 * faellt durch, wenn 1.500 nirgends steht. Ein Rueckruf kostet weniger als
 * ein falsch zugesagter Preis.
 */

/** Zahl mit Preis-, Prozent-, Termin- oder Fristbezug. */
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

/** null = unbedenklich; sonst die Zahlen ohne Quelle. */
export function pruefeSatz(satz: string, bekannt: Set<string>): string[] | null {
  if (!PFLICHT.test(satz)) return null;
  const fehlend = [...new Set(zahlenIn(satz).filter((z) => !bekannt.has(z)))];
  return fehlend.length ? fehlend : null;
}

/*
 * Satzgrenzen im Strom. Ein Punkt nach einer Ziffer ist keine Grenze
 * ("1.500", "am 24. Dezember"), sonst wuerde die Zahl von ihrem Bezug
 * getrennt und keiner der beiden Teile waere pruefpflichtig.
 */
const GRENZE = /(?<!\d)[.!?…]+["'»«)\]]*\s+|\n+/g;

export class Satzpuffer {
  private rest = "";
  /** Nimmt ein Stueck Text und gibt die Saetze zurueck, die jetzt vollstaendig sind. */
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
 * Filter fuer einen gestreamten Kanal. push() gibt zurueck, was hinaus darf;
 * ein Satz wird erst ausgegeben, wenn er vollstaendig und geprueft ist.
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
 * Beobachter fuer gesprochene Kanaele (Telefon): kein Ersetzen mehr moeglich,
 * nur Markieren. Die Worte des Anrufers zaehlen als Quelle, sobald sie
 * gefallen sind.
 */
export function faktenBeobachter(quellen: string[], beiFund: (f: Fund) => void) {
  const bekannt = bekannteZahlen(...quellen);
  const puffer = new Satzpuffer();
  // Ganzer Text des Anrufers: eine Zahl kann ueber zwei Transkript-Stuecke verteilt ankommen.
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

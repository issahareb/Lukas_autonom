// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { attemptKey } from "./attempt-key";

/*
 * Repetition, progress and resource hints are advisory. A repeated status
 * check can be useful. The hard stops below are separate and do not infer
 * failure from wording or tool counts. Time and tokens are accounted per turn.
 */

/** Notbremse gegen echte Endlosschleifen. Kein Arbeitslimit. */
export const NOTBREMSE = Number(process.env.LUKAS_MAX_TOOL_ROUNDS ?? 200);

/*
 * Budget je Zug. Tokens zaehlen Eingang und Ausgabe zusammen, ueber alle
 * Runden — das ist die Zahl, die auf der Rechnung landet. Beide Werte sind
 * grosszuegig: ein langer Arbeitszug soll sie nicht sehen, ein Amoklauf schon.
 */
const TOKEN_BUDGET = () => Number(process.env.LUKAS_TURN_TOKEN_BUDGET ?? 300_000);
const MAX_MINUTEN = () => Number(process.env.LUKAS_TURN_MAX_MINUTEN ?? 25);

/** Ab wie vielen identischen Aufrufen wird er darauf hingewiesen. */
const WIEDERHOLUNGEN = 3;

/** Alle wie viele Runden eine Standortbestimmung kommt. */
const STANDORT_ALLE = 25;

export type Hinweis = { role: "system"; content: string };

/** Argumente als Wortmenge — fuer den Vergleich "aehnlich genug". */
function wortmenge(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      // Ziffern bleiben drin, auch einstellige: die Seitenzahl in
      // .../seite/3 ist oft das Einzige, was einen Aufruf vom naechsten
      // unterscheidet.
      .filter((w) => w.length > 1 || /\d/.test(w)),
  );
}

/*
 * Ein Wort, das einen Aufruf wirklich unterscheidet: eine Zahl, eine ID, ein
 * langer Bezeichner.
 *
 * Genau daran haengt der Unterschied zwischen Arbeit und Im-Kreis-Laufen, und
 * ein erster Versuch ohne diese Unterscheidung ist prompt in die falsche
 * Richtung gekippt: 40 Aufrufe von .../seite/0 bis .../seite/39 teilen alle
 * dieselben Woerter (url, https, seite) und sahen damit aus wie eine
 * Wiederholung — dabei ist das die geradlinigste Arbeit ueberhaupt. Die
 * Seitenzahl war das Einzige, was sie unterschied, und die war weggefiltert.
 *
 * Umgekehrt ist search("foo") / search("foo latest") / search("neueste foo")
 * dreimal dieselbe Frage in anderen Worten — dort unterscheidet nichts
 * ausser Fuellwoertern.
 */
function unterscheidend(wort: string): boolean {
  return /\d/.test(wort) || wort.length > 12;
}

/**
 * Sind zwei Aufrufe "dieselbe Frage in anderen Worten"?
 *
 * Zwei Bedingungen, und die zweite ist die wichtigere: genug Ueberschneidung,
 * UND kein unterscheidendes Wort im Unterschied. Sobald sich zwei Aufrufe in
 * einer Zahl oder einer ID unterscheiden, sind es zwei verschiedene Dinge.
 */
function aehnlich(a: Set<string>, b: Set<string>): boolean {
  if (a.size === 0 && b.size === 0) return true;
  let schnitt = 0;
  for (const w of a) if (b.has(w)) schnitt++;
  const jaccard = a.size + b.size - schnitt > 0 ? schnitt / (a.size + b.size - schnitt) : 0;
  if (jaccard < 0.4) return false;

  for (const w of a) if (!b.has(w) && unterscheidend(w)) return false;
  for (const w of b) if (!a.has(w) && unterscheidend(w)) return false;
  return true;
}

export class Arbeitsschleife {
  private gesehen = new Map<string, number>();
  private gemeldet = new Set<string>();
  private aufrufeJeWerkzeug = new Map<string, Set<string>[]>();
  private tokens = 0;
  private budgetGemeldet = false;
  private runde = 0;
  readonly begonnen = Date.now();
  // Optional external task duration. Normal interactive sessions are unaffected.
  private readonly duration = Number(process.env.LUKAS_TASK_SECONDS) * 1000;
  private checkpoint = 0;
  private lastContinuation?: string;

  remainingMs(): number {
    return Number.isFinite(this.duration) && this.duration > 0
      ? Math.max(0, this.duration - (Date.now() - this.begonnen)) : Infinity;
  }

  allowContinuation(text: string): boolean {
    const normalized = text.trim().replace(/\s+/g, " ");
    if (this.lastContinuation === normalized || this.remainingMs() < 15000) return false;
    this.lastContinuation = normalized;
    return true;
  }


  /** Was dieser Zug bisher verbraucht hat. Wird nach jedem Modellaufruf gefuettert. */
  verbucht(usage?: { rein: number; raus: number }): void {
    if (!usage) return;
    this.tokens += (usage.rein ?? 0) + (usage.raus ?? 0);
  }

  get verbrauchteTokens(): number {
    return this.tokens;
  }

  /**
   * Wie viel vom Budget verbraucht ist — der groessere der beiden Werte zaehlt.
   * 1 heisst "aufgebraucht", darueber laeuft er ins Ende.
   */
  budgetAnteil(): number {
    const jeTokens = TOKEN_BUDGET() > 0 ? this.tokens / TOKEN_BUDGET() : 0;
    const jeZeit =
      MAX_MINUTEN() > 0 ? (Date.now() - this.begonnen) / (MAX_MINUTEN() * 60_000) : 0;
    return Math.max(jeTokens, jeZeit);
  }

  /** Nur Notbremse und Budget — sonst laeuft er, solange er arbeitet. */
  darfWeiter(): boolean {
    return this.remainingMs() > 0 && this.runde < NOTBREMSE && this.budgetAnteil() < 1.5;
  }

  /** Warum Schluss war, falls Schluss war. Fuer Protokoll und Antwort. */
  abbruchGrund(): string | null {
    if (!this.remainingMs()) return "Aufgabenfrist erreicht";
    if (this.runde >= NOTBREMSE) return `Notbremse nach ${this.runde} Runden`;
    if (this.budgetAnteil() >= 1.5) {
      const minuten = Math.round((Date.now() - this.begonnen) / 60000);
      return `Budget aufgebraucht (${this.tokens.toLocaleString("de-DE")} Tokens, ${minuten} min)`;
    }
    return null;
  }

  naechsteRunde(): number {
    return this.runde++;
  }

  get rundenZahl(): number {
    return this.runde;
  }

  /**
   * Hinweise fuer die naechste Runde: Wiederholung erkannt, Standortbestimmung
   * faellig. Leer, solange alles seinen Gang geht.
   */
  hinweise(aufrufe: Array<{ name: string; arguments: string }>): Hinweis[] {
    const raus: Hinweis[] = [];
    this.lastContinuation = undefined; // A tool round may have changed the state.
    const left = this.remainingMs();
    // For longer, externally timed tasks, reserve time to correct a first
    // draft. Keep the two-notice limit and never shorten the actual deadline.
    const first = this.duration >= 180_000 ? .65 : .5;
    const stage = !Number.isFinite(left) ? 0 : left <= this.duration * .15 ? 2 : left <= this.duration * first ? 1 : 0;
    if (stage > this.checkpoint && left > 0) {
      this.checkpoint = stage;
      const instruction = stage === 1
        ? "Sichere einen nutzbaren Zwischenstand am verlangten Ort. Prüfe Abdeckung und harte Bedingungen. Bei unveränderten Fehlern wechsle die Methode."
        : "Sichere und validiere jetzt das Ergebnis. Keine neuen Nebenpfade. Berichte offene Punkte ehrlich.";
      raus.push({ role: "system", content: "Noch höchstens " + Math.floor(left / 1000) + " Sekunden. " + instruction });
    }

    const inRound = new Set<string>();
    const novel: typeof aufrufe = [];
    for (const a of aufrufe) {
      const schluessel = attemptKey(a);
      if (inRound.has(schluessel)) continue;
      inRound.add(schluessel);
      if (!this.gesehen.has(schluessel)) novel.push(a);
      const anzahl = (this.gesehen.get(schluessel) ?? 0) + 1;
      this.gesehen.set(schluessel, anzahl);

      if (anzahl >= WIEDERHOLUNGEN && !this.gemeldet.has(schluessel)) {
        this.gemeldet.add(schluessel);
        raus.push({
          role: "system",
          content:
            "Ein Werkzeug wurde mehrfach mit denselben Argumenten aufgerufen. Prüfe, ob sich der Zustand ändern konnte. " +
            "Weitermachen ist ausdrücklich erlaubt. Wenn du nicht weiterkommst, nutze einen anderen freigegebenen Weg oder benenne die Lücke.",
        });
      }
    }

    /*
     * Aehnliche Aufrufe. Drei Varianten derselben Suche sind formal drei
     * verschiedene Aufrufe und bringen trotzdem dasselbe zurueck — genau so
     * laeuft ein Modell im Kreis, ohne die Wiederholungssperre oben je
     * auszuloesen.
     */
    for (const a of novel) {
      const schluessel = "aehnlich:" + a.name;
      if (this.gemeldet.has(schluessel)) continue;
      const menge = wortmenge(a.arguments);
      const vorher = this.aufrufeJeWerkzeug.get(a.name) ?? [];
      let nahe = 0;
      for (const m of vorher) if (aehnlich(m, menge) && ++nahe === 3) break;
      vorher.push(menge);
      this.aufrufeJeWerkzeug.set(a.name, vorher);

      if (nahe >= 3) {
        this.aufrufeJeWerkzeug.delete(a.name);
        this.gemeldet.add(schluessel);
        raus.push({
          role: "system",
          content:
            "Du hast ein Werkzeug mehrfach sehr ähnlich aufgerufen. Falls neue Belege ausbleiben, wechsle das Werkzeug oder die Quelle.",
        });
      }
    }

    /*
     * Budget. Ein Hinweis, kein Schnitt: er soll zusammenfassen, was er hat,
     * statt mittendrin abgeschnitten zu werden.
     */
    const anteil = this.budgetAnteil();
    if (anteil >= 1 && !this.budgetGemeldet) {
      this.budgetGemeldet = true;
      const minuten = Math.round((Date.now() - this.begonnen) / 60000);
      raus.push({
        role: "system",
        content:
          `Dein Budget für diesen Zug ist aufgebraucht: ${this.tokens.toLocaleString("de-DE")} ` +
          `Tokens, ${minuten} Minuten, ${this.runde} Runden. Komm jetzt zum Ende — sag, was du ` +
          `herausgefunden hast, was fehlt und was der nächste Schritt wäre. Wenn die Sache ` +
          `größer ist als ein Zug, leg sie als Ziel an oder melde dich bei {{BETREIBER}}, statt hier ` +
          `weiterzulaufen.`,
      });
    }

    if (this.runde > 0 && this.runde % STANDORT_ALLE === 0) {
      const minuten = Math.round((Date.now() - this.begonnen) / 60000);
      raus.push({
        role: "system",
        content:
          `Standortbestimmung: du bist bei Runde ${this.runde}, seit etwa ${minuten} Minuten dran. ` +
          `Das ist völlig in Ordnung, solange du vorankommst — arbeite weiter, wenn du weißt, was ` +
          `als Nächstes zu tun ist. Falls du dich im Kreis drehst oder das Ziel unklar geworden ` +
          `ist, brich hier ab und sag, was du hast und was fehlt.`,
      });
    }

    // No repeated system strings even if several tools trip the same rule.
    return [...new Map(raus.map(item => [item.content, item])).values()];
  }

  /** Für den Fall, dass die Notbremse wirklich gegriffen hat. */
  notbremseGriff(): boolean {
    return this.runde >= NOTBREMSE;
  }
}

export { Arbeitsschleife as AgentLoop };

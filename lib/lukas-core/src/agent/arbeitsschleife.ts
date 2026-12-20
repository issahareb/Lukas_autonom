// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { attemptKey } from "./attempt-key";

/*
 * Repetition, progress and resource hints are advisory. A repeated status
 * check can be useful. The hard stops below are separate and do not infer
 * failure from wording or tool counts. Time and tokens are accounted per turn.
 */

/** Emergency brake against real endless loops. No work limit. */
export const NOTBREMSE = Number(process.env.LUKAS_MAX_TOOL_ROUNDS ?? 200);

/*
 * Tokens add up input and output, all round — that's the number that goes on the bill. Both are
 * generous: a long work train isn't supposed to see them, a mass shooting is.
 */
const TOKEN_BUDGET = () => Number(process.env.LUKAS_TURN_TOKEN_BUDGET ?? 300_000);
const MAX_MINUTEN = () => Number(process.env.LUKAS_TURN_MAX_MINUTEN ?? 25);

/** Like many identical calls, it is pointed out. */
const WIEDERHOLUNGEN = 3;

/** Every number of rounds a location determination comes. */
const STANDORT_ALLE = 25;

export type Hinweis = { role: "system"; content: string };

/** Arguments as a set of words — for the comparison "similar enough". */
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
 * A word that really distinguishes an invocation: a number, an ID, a long identifier. This is
 * exactly where the difference between work and in-circle running is, and a first attempt without
 * this distinction is promptly tipped in the wrong direction: 40 views from .../page/0 to
 * .../page-39 all share the same words (url, https, page) and looked like a repetition — yet this is
 * the most straightforward work ever. The page number was the only thing that distinguished it, and
 * it was filtered away. Conversely, search("foo") / search("fuo latest") / search ("latest foo") is
 * three times the same question in other words — nothing distinguishes there but full words.
 */
function unterscheidend(wort: string): boolean {
  return /\d/.test(wort) || wort.length > 12;
}

/**
 * Are two calls "the same question in other words"? Two conditions, and the second is the more
 * important: enough overlap, AND no distinguishing word in difference. Once two views differ in a
 * number or an ID, it’s two different things.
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


  /** What this train has consumed so far. Fuettered after every model call. */
  verbucht(usage?: { rein: number; raus: number }): void {
    if (!usage) return;
    this.tokens += (usage.rein ?? 0) + (usage.raus ?? 0);
  }

  get verbrauchteTokens(): number {
    return this.tokens;
  }

  /**
   * How much of the budget is used up — the larger of the two values counts. 1 means "exhausted up,"
   * over it runs into the end.
   */
  budgetAnteil(): number {
    const jeTokens = TOKEN_BUDGET() > 0 ? this.tokens / TOKEN_BUDGET() : 0;
    const jeZeit =
      MAX_MINUTEN() > 0 ? (Date.now() - this.begonnen) / (MAX_MINUTEN() * 60_000) : 0;
    return Math.max(jeTokens, jeZeit);
  }

  /** Only emergency brake and budget – otherwise he will run as long as he works. */
  darfWeiter(): boolean {
    return this.remainingMs() > 0 && this.runde < NOTBREMSE && this.budgetAnteil() < 1.5;
  }

  /** Why was it over, if it was over. For protocol and answer. */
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
   * Hints for the next round: Repetition detected, location determination rotten. Empty, as long as
   * everything goes its course.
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
     * Similar calls. Three variants of the same search are formally three different calls and still
     * bring back the same — that's exactly how a model runs in a circle without ever releasing the
     * repetition lock at the top.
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
     * Budget. One hint, not a cut: it's supposed to sum up what it has, instead of being cut off in
     * the middle.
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

  /** In case the emergency brake has really gripped. */
  notbremseGriff(): boolean {
    return this.runde >= NOTBREMSE;
  }
}

export { Arbeitsschleife as AgentLoop };

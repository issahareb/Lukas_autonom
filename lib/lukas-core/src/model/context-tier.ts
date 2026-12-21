// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Dynamic Contexto: Start small, grow in heavy tasks, a fixed window is always set incorrectly, and
 * small is cheap and keeps the model focused, but it takes away the old expenses it still needs in a
 * long, complicated task. Great is the costly noise of the many easy tasks, which is new in every
 * round, therefore stages. A signal that context is missing raises one level — at most one per ABS
 * round, so that a single outlier does not pay the maximum. Signals: reread the model retrieves a
 * cut part by read_result: the cut has taken something it needs window_full the hard limit has cut
 * away all old changes wrong round two laps in a row every tool has failed long_work the task
 * already runs many laps Within a task the stage does not decline: a Shrinkage would discard the
 * just-caved prefix and cancel again, so cost instead of saving. After the task, the controller is
 * gone; the next one starts small again. That's the "shrink back afterwards". What changes a stage:
 * the limit of the entire window (factor to the respective base limit, capped by
 * LUKAS_CONTEXT_OBERGRENZE) and how much of old tool outputs remains.
 */

export const CONTEXT_SIGNALS = ["nachgelesen", "fenster_voll", "fehlrunden", "lange_arbeit"] as const;
export type ContextSignal = (typeof CONTEXT_SIGNALS)[number];

/** What makes a model call different at the current level. */
export type ContextSetting = {
  stufe: number;
  /** Factor to the base limit of the window (chat 32k/60k, coder 400k characters). */
  faktor: number;
  /** So many of the most recent tool issues remain unresolved. */
  geschont: number;
  /** Only expenses from this length are cut off. */
  abZeichen: number;
};

export const CONTEXT_STAGES: readonly ContextSetting[] = [
  { stufe: 0, faktor: 1, geschont: 2, abZeichen: 4_000 },
  { stufe: 1, faktor: 2, geschont: 6, abZeichen: 12_000 },
  { stufe: 2, faktor: 4, geschont: 12, abZeichen: 32_000 },
];

/** At least as many rounds between two raises. */
export const DISTANCE = 5;

/** On these rounds, a task is considered long work (once, not every round). */
export const LONG_TERM_WORK_ROUNDS: readonly number[] = [40, 80];

/** Hard upper limit in characters, no matter at which level (protect model windows). */
export function contextUpperLimit(): number {
  const value = Number(process.env.LUKAS_CONTEXT_OBERGRENZE);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 600_000;
}

export class ContextController {
  private index = 0;
  private letzteAnhebung = -Infinity;
  private readonly gruende: Array<{ signal: ContextSignal; runde: number; stufe: number }> = [];

  private readonly fest: boolean;

  /** fixed: remains at level 0 (for comparison with the old behavior). */
  constructor(fixed = false) {
    this.fest = fixed;
  }

  get einstellung(): ContextSetting {
    return CONTEXT_STAGES[this.index];
  }

  /** Reports a signal; true, if the level has increased as a result. */
  melde(signal: ContextSignal, round: number): boolean {
    if (this.fest || this.index >= CONTEXT_STAGES.length - 1) return false;
    if (round - this.letzteAnhebung < DISTANCE) return false;
    this.index++;
    this.letzteAnhebung = round;
    this.gruende.push({ signal, runde: round, stufe: this.index });
    return true;
  }

  /** For protocol and result.json: which stage, why, from which round. */
  bericht(): { stufe: number; anhebungen: Array<{ signal: ContextSignal; runde: number; stufe: number }> } {
    return { stufe: this.index, anhebungen: [...this.gruende] };
  }
}

/**
 * Derives the signals of a lap: what the model called, whether the hard limit has cut off, how many
 * laps in a row have failed.
 */
export function roundContextSignals(r: {
  runde: number;
  werkzeuge: string[];
  fensterVoll?: boolean;
  fehlrunden: number;
}): ContextSignal[] {
  const signals: ContextSignal[] = [];
  if (r.werkzeuge.includes("lies_ergebnis")) signals.push("nachgelesen");
  if (r.fensterVoll) signals.push("fenster_voll");
  if (r.fehlrunden >= 2) signals.push("fehlrunden");
  if (LONG_TERM_WORK_ROUNDS.includes(r.runde)) signals.push("lange_arbeit");
  return signals;
}

// Preserve the existing module API for consumers.
export { CONTEXT_SIGNALS as KONTEXT_SIGNALE };
export type { ContextSignal as KontextSignal };
export type { ContextSetting as KontextEinstellung };
export { CONTEXT_STAGES as KONTEXT_STUFEN };
export { DISTANCE as ABSTAND };
export { LONG_TERM_WORK_ROUNDS as LANGE_ARBEIT_RUNDEN };
export { contextUpperLimit as kontextObergrenze };
export { roundContextSignals as kontextSignaleDerRunde };

export { ContextController as KontextRegler };

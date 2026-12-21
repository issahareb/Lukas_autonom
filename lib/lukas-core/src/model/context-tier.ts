// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Each task starts at the smallest context tier. Reading a prior result,
 * repeated failures, a full window or a long task can raise the tier. Space
 * increases at most once per DISTANCE rounds and stays high until the task
 * ends, keeping the prompt prefix stable for caching. LUKAS_CONTEXT_OBERGRENZE
 * limits the window in characters. The tier also controls tool output retention.
 */
export const CONTEXT_SIGNALS = ["nachgelesen", "fenster_voll", "fehlrunden", "lange_arbeit"] as const;
export type ContextSignal = (typeof CONTEXT_SIGNALS)[number];

/** What makes a model call different at the current level. */
export type ContextSetting = {
  stufe: number;
  /** Factor to the base limit of the window (chat 32k/60k, coder 400k characters). */
  faktor: number;
  /** Number of recent tool results to keep intact. */
  geschont: number;
  /** Minimum tool result length for compaction. */
  abZeichen: number;
};

export const CONTEXT_STAGES: readonly ContextSetting[] = [
  { stufe: 0, faktor: 1, geschont: 2, abZeichen: 4_000 },
  { stufe: 1, faktor: 2, geschont: 6, abZeichen: 12_000 },
  { stufe: 2, faktor: 4, geschont: 12, abZeichen: 32_000 },
];

/** Minimum number of rounds between tier increases. */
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

  /** Return true only when the signal raised the current tier. */
  melde(signal: ContextSignal, round: number): boolean {
    if (this.fest || this.index >= CONTEXT_STAGES.length - 1) return false;
    if (round - this.letzteAnhebung < DISTANCE) return false;
    this.index++;
    this.letzteAnhebung = round;
    this.gruende.push({ signal, runde: round, stufe: this.index });
    return true;
  }

  /** Record the current tier and the reason and round for each increase in result.json. */
  bericht(): { stufe: number; anhebungen: Array<{ signal: ContextSignal; runde: number; stufe: number }> } {
    return { stufe: this.index, anhebungen: [...this.gruende] };
  }
}

/**
 * Collect the context signals for this round in a stable order.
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

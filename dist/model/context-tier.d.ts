/**
 * Each task starts at the smallest context tier. Reading a prior result,
 * repeated failures, a full window or a long task can raise the tier. Space
 * increases at most once per DISTANCE rounds and stays high until the task
 * ends, keeping the prompt prefix stable for caching. LUKAS_CONTEXT_OBERGRENZE
 * limits the window in characters. The tier also controls tool output retention.
 */
export declare const CONTEXT_SIGNALS: readonly ["nachgelesen", "fenster_voll", "fehlrunden", "lange_arbeit"];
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
export declare const CONTEXT_STAGES: readonly ContextSetting[];
/** Minimum number of rounds between tier increases. */
export declare const DISTANCE = 5;
/** On these rounds, a task is considered long work (once, not every round). */
export declare const LONG_TERM_WORK_ROUNDS: readonly number[];
/** Hard upper limit in characters, no matter at which level (protect model windows). */
export declare function contextUpperLimit(): number;
export declare class ContextController {
    private index;
    private lastIncrease;
    private readonly increases;
    private readonly fixed;
    /** In fixed mode, retain tier zero for the entire task. */
    constructor(fixed?: boolean);
    get setting(): ContextSetting;
    get tier(): number;
    /** Return true only if this signal raised the current tier. */
    raiseTier(signal: ContextSignal, round: number): boolean;
    /** Persisted evidence uses the original field names. */
    report(): {
        stufe: number;
        anhebungen: Array<{
            signal: ContextSignal;
            runde: number;
            stufe: number;
        }>;
    };
    /** @deprecated Use setting. */
    get einstellung(): ContextSetting;
    /** @deprecated Use raiseTier. */
    melde(signal: ContextSignal, round: number): boolean;
    /** @deprecated Use report. */
    bericht(): {
        stufe: number;
        anhebungen: Array<{
            signal: ContextSignal;
            runde: number;
            stufe: number;
        }>;
    };
}
/**
 * Collect the context signals for this round in a stable order.
 */
export declare function roundContextSignals(input: {
    round: number;
    tools: string[];
    windowFull?: boolean;
    failedRounds: number;
} | {
    runde: number;
    werkzeuge: string[];
    fensterVoll?: boolean;
    fehlrunden: number;
}): ContextSignal[];
export { CONTEXT_SIGNALS as KONTEXT_SIGNALE };
export type { ContextSignal as KontextSignal };
export type { ContextSetting as KontextEinstellung };
export { CONTEXT_STAGES as KONTEXT_STUFEN };
export { DISTANCE as ABSTAND };
export { LONG_TERM_WORK_ROUNDS as LANGE_ARBEIT_RUNDEN };
export { contextUpperLimit as kontextObergrenze };
export { roundContextSignals as kontextSignaleDerRunde };
export { ContextController as KontextRegler };

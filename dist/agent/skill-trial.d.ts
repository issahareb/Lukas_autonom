import { type Run, type Summary } from "./skill-learning-core.js";
export type Revision = {
    id: number;
    name: string;
    version: number;
    beschreibung: string;
    anleitung: string;
    herkunft?: string;
    quelle?: Record<string, unknown>;
    warnungen?: string[];
};
export type TrialResult = Summary & {
    digest: string;
    positive: number[];
    negative: number[];
};
export declare function revisionDigest(s: Revision): string;
export declare function trialProgram(s: Revision): string[] | undefined;
/** Shadow evaluation consumes sanitized copies of real, separately rated
 * traces. Each outcome is specific to this revision and trial boundary.
 * Negative feedback takes precedence over retries of the same task. */
export declare function evaluateTrial(s: Revision, runs: readonly Run[]): TrialResult | undefined;

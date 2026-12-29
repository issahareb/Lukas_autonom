export type Operation = {
    id?: string;
    name: string;
    arguments: string;
};
export type PlanStep = Readonly<{
    index: number;
    requires: readonly number[];
    kind: "read" | "writer" | "review";
    mode: "single" | "chain" | "parallel" | "targeted_review";
    lock: string;
    maxAgeMs: number;
    reason: string;
    observed: boolean;
    inputTokenEstimate: number;
}>;
export declare function prepareSteps<C extends Operation>(calls: readonly C[], read: (call: C) => boolean, observed: boolean): readonly Readonly<{
    index: number;
    requires: readonly number[];
    kind: "read" | "writer" | "review";
    mode: "single" | "chain" | "parallel" | "targeted_review";
    lock: string;
    maxAgeMs: number;
    reason: string;
    observed: boolean;
    inputTokenEstimate: number;
}>[];
export declare function executeWaves<R>(steps: readonly PlanStep[], options: {
    concurrency: number;
    signal?: AbortSignal;
    stopped?: () => boolean;
    execute: (step: PlanStep) => Promise<R>;
    skip: (step: PlanStep, reason: "dependency" | "expired" | "review_limit") => Promise<R>;
    successful: (result: R) => boolean;
    fresh?: (step: PlanStep) => Promise<boolean>;
    /** A refreshed observation is visible. Its original consumers must be replanned. */
    afterReads?: (invalidate: (index: number, result: R) => void) => Promise<void>;
}): Promise<NonNullable<R>[]>;

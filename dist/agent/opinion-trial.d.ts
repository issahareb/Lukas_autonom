type Role = "solver" | "critic" | "independent";
type Task = {
    readonly taskClass: string;
    readonly revision: string;
    readonly route: string;
    readonly task: string;
    readonly facts: readonly Readonly<{
        ref: string;
        value: string;
    }>[];
    readonly limitMicros: number;
    readonly maximumMicros: number;
};
type Recording = {
    request: string;
    route: string;
    costMicros: number | null;
    finishReason: string | null;
    text: string;
};
type Advice = Readonly<{
    option: string;
    refs: readonly string[];
}>;
type Status = "valid" | "invalid" | "missing" | "unpriced" | "budget" | "mismatch";
type TrialArm = {
    mode: "single" | "critic" | "independent";
    status: Status;
    costMicros: number | null;
    decision?: Advice;
    score?: number;
};
/** Build only the information the role is allowed to see. Independent
 * proposals receive identical contexts and never the other proposal. */
export declare function opinionRequest(task: Task, role: Role, draft?: string): Readonly<{
    fingerprint: string;
    context: string;
    draft: string | undefined;
    tools: readonly never[];
    maxMicros: number;
}>;
/** Offline counterfactual only. No transport, tool dispatcher, approvals,
 * credentials, skill storage or route promotion are reachable from here.
 * Never aggregate these counterfactual costs as an actual invoice. */
export declare function replayOpinions(task: Task, recordings: Partial<Record<Role, Recording>>, verify: (decision: Advice) => number | undefined): {
    status: "disabled";
    activate?: undefined;
    arms?: undefined;
} | {
    status: "replayed";
    activate: false;
    arms: TrialArm[];
};
export {};

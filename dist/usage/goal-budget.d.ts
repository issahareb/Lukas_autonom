export type PlannedGoal = {
    contractId: string;
    goalId: number;
    /** Approval and dependency snapshot. Existing callers may supply a charge scope only. */
    revision?: string;
    account: string;
};
export declare function currentPlan(): PlannedGoal | undefined;
export declare function withinPlan<T>(plan: PlannedGoal | undefined, work: () => Promise<T>): Promise<T>;
export declare function planCharge(inHold: boolean): {
    column: string;
    charge: string;
    params: string[];
};

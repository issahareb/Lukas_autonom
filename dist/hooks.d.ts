import type { UsageSource } from "./usage/source.js";
export type DailyCharge = {
    provider: string;
    model: string;
    quelle?: UsageSource;
    rein: number;
    raus: number;
    ausCache?: number;
    inCache?: number;
};
/** The product reports here how a model call is permanently booked per day. */
export declare function setDailyBudgetHooks(fn: ((b: DailyCharge) => Promise<unknown>) | undefined, missing?: (provider: string) => void): void;
declare let onMissing: ((provider: string) => void) | undefined;
export declare function missingUsageHook(): typeof onMissing;
export declare function dailyBudgetHooks(): ((b: DailyCharge) => Promise<unknown>) | undefined;
export type { DailyCharge as TagesBuchung };
export { setDailyBudgetHooks as setzeTagesbudgetHaken };
export { dailyBudgetHooks as tagesbudgetHaken };

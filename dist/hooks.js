let dailyBudget;
/** The product reports here how a model call is permanently booked per day. */
export function setDailyBudgetHooks(fn, missing) {
    dailyBudget = fn;
    onMissing = fn ? missing : undefined;
}
// A separate signal avoids a synthetic zero in legacy accounting callbacks.
let onMissing;
export function missingUsageHook() {
    return onMissing;
}
export function dailyBudgetHooks() {
    return dailyBudget;
}
export { setDailyBudgetHooks as setzeTagesbudgetHaken };
export { dailyBudgetHooks as tagesbudgetHaken };

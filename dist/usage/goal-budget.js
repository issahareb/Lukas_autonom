// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import { usageGoalBudgetMessages as localizedCopy } from "../locales/de.js";
import { AsyncLocalStorage } from "node:async_hooks";
const active = new AsyncLocalStorage();
export function currentPlan() {
    const scope = active.getStore();
    if (!scope)
        return;
    if (scope.closed || scope.account !== process.env.LUKAS_SPEND_ACCOUNT)
        throw Error(localizedCopy.currentPlanProjectBudgetNoLongerActive);
    return scope;
}
export async function withinPlan(plan, work) {
    if (!plan)
        return work();
    const scope = { ...plan, closed: false };
    if (active.getStore() ||
        !plan.account ||
        plan.account !== process.env.LUKAS_SPEND_ACCOUNT ||
        !Number.isSafeInteger(plan.goalId) ||
        plan.goalId < 1 ||
        !/^[0-9a-f-]{36}$/.test(plan.contractId))
        throw Error(localizedCopy.withinPlanInvalidTargetAllocation);
    return active.run(scope, async () => {
        try {
            return await work();
        }
        finally {
            scope.closed = true;
        }
    });
}
// These fragments are fixed literals. Context values are always bound to
// parameters. An installation without the optional schema keeps the old SQL.
export function planCharge(inHold) {
    const plan = currentPlan();
    if (!plan)
        return { column: "", charge: "", params: [] };
    return {
        column: ",goal_contract_id",
        charge: inHold
            ? ",lukas_charge_plan($6::uuid,account_id,maximum_microusd)"
            : ",lukas_charge_plan($5::uuid,id,maximum_microusd)",
        params: [plan.contractId],
    };
}

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import {test} from "node:test";
import {subject,numeric,disposable,subscriptions,competition,settlements,machine,boundaries,capacity,operatorLimits} from "./pool-scenarios.mjs";

test("budget policy, signed fields, precision, fair use and meter deltas",()=>subject(null,numeric));
for(const scenario of [subscriptions,competition,settlements,machine,boundaries,capacity,operatorLimits]){
  test("isolated pool: "+scenario.name,()=>subject(null,m=>disposable(m,scenario)));
}


import {policyCases,currentCases,opening,exposures,duplicates,cycles,annual,allocation,refundAndRollback,cachedCapacity} from "./funding-scenarios.mjs";
test("service finance and temporal sharing",()=>subject(null,policyCases));
for(const fn of [...Object.values(currentCases),opening,exposures,duplicates,cycles,annual,allocation,refundAndRollback,cachedCapacity]){
  test("funding: "+fn.name,()=>subject(null,m=>disposable(m,fn)));
}

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import {test} from "node:test";
import {subject,numeric,disposable,subscriptions,competition,settlements,machine,boundaries,capacity} from "./pool-scenarios.mjs";

test("budget policy, signed fields, precision, fair use and meter deltas",()=>subject(null,numeric));
for(const scenario of [subscriptions,competition,settlements,machine,boundaries,capacity]){
  test("isolated pool: "+scenario.name,()=>subject(null,m=>disposable(m,scenario)));
}


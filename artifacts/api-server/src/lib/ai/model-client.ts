// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Lives in the common L.U.K.A.S. core (lib/lukas-core); here the connection of the personal Lukas.
import { setzeTagesbudgetHaken as setDailyBudgetHooks } from "../../../../../lib/lukas-core/src/hooks";
import { setzePromptFilter as setPromptFilter } from "../../../../../lib/lukas-core/src/prompt-filter";
import { mitBetreiber as withOperator } from "../operator";
import { noteUnmeasuredUsage } from "../daily-usage-gaps";
export * from "../../../../../lib/lukas-core/src/model/model-client";

/*
 * Spareter import, on purpose: a static zoege via @workspace/db the Postgres driver into everyone
 * using the model client, even in checks without database. It happens once at the first model call;
 * the booking itself is sideline.
 */
setDailyBudgetHooks(
  (b) => import("../daily-budget").then(({ verbucheTag: recordTag }) => recordTag(b)),
  noteUnmeasuredUsage,
);

// Placeholders like {{CONTROL}} put the core immediately before each model call.
setPromptFilter(withOperator);

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The core doesn't know whether it's in personal Lukas or Enterprise. What's product-dependent
 * (permanent daily budget, own accounting) hangs in here. Without a hook, nothing happens: a product
 * without a daily budget does not book one.
 */
import type { VerbrauchsQuelle as UsageSource } from "./usage/source";

type TagesCharge = {
  provider: string;
  model: string;
  quelle?: UsageSource;
  rein: number;
  raus: number;
  ausCache?: number;
  inCache?: number;
};

let dailyBudget: ((b: TagesCharge) => Promise<unknown>) | undefined;

/** The product reports here how a model call is permanently booked per day. */
function setDailyBudgetHooks(
  fn: ((b: TagesCharge) => Promise<unknown>) | undefined,
  missing?: (provider: string) => void,
): void {
  dailyBudget = fn;
  onMissing = fn ? missing : undefined;
}

// A separate signal avoids a synthetic zero in legacy accounting callbacks.
let onMissing: ((provider: string) => void) | undefined;
export function missingUsageHook(): typeof onMissing {
  return onMissing;
}

function dailyBudgetHooks(): ((b: TagesCharge) => Promise<unknown>) | undefined {
  return dailyBudget;
}

// Preserve the existing module API for consumers.
export type { TagesCharge as TagesBuchung };
export { setDailyBudgetHooks as setzeTagesbudgetHaken };
export { dailyBudgetHooks as tagesbudgetHaken };

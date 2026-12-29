// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
/*
 * The core doesn't know whether it's in personal Lukas or Enterprise. What's product-dependent
 * (permanent daily budget, own accounting) hangs in here. Without a hook, nothing happens: a product
 * without a daily budget does not book one.
 */
import type { UsageSource } from "./usage/source";

export type DailyCharge = {
  provider: string;
  model: string;
  quelle?: UsageSource;
  rein: number;
  raus: number;
  ausCache?: number;
  inCache?: number;
};

let dailyBudget: ((b: DailyCharge) => Promise<unknown>) | undefined;

/** The product reports here how a model call is permanently booked per day. */
export function setDailyBudgetHooks(
  fn: ((b: DailyCharge) => Promise<unknown>) | undefined,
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

export function dailyBudgetHooks(): ((b: DailyCharge) => Promise<unknown>) | undefined {
  return dailyBudget;
}

// A product with a database of its own shape keeps its own books, for example through
// withAttemptObserver, and does not have the usage tables of the personal Lukas.
let usageTables = true;
export function setUsageTables(present: boolean): void {
  usageTables = present;
}
export function hasUsageTables(): boolean {
  return usageTables;
}

// Preserve the existing module API for consumers.
export type { DailyCharge as TagesBuchung };
export { setDailyBudgetHooks as setzeTagesbudgetHaken };
export { dailyBudgetHooks as tagesbudgetHaken };

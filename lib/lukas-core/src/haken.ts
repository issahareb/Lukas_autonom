// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The core doesn't know whether it's in personal Lukas or Enterprise. What's product-dependent
 * (permanent daily budget, own accounting) hangs in here. Without a hook, nothing happens: a product
 * without a daily budget does not book one.
 */
import type { VerbrauchsQuelle } from "./verbrauch/quelle";

export type TagesBuchung = {
  provider: string;
  model: string;
  quelle?: VerbrauchsQuelle;
  rein: number;
  raus: number;
  ausCache?: number;
  inCache?: number;
};

let tagesbudget: ((b: TagesBuchung) => Promise<unknown>) | undefined;

/** The product reports here how a model call is permanently booked per day. */
export function setzeTagesbudgetHaken(
  fn: ((b: TagesBuchung) => Promise<unknown>) | undefined,
  missing?: (provider: string) => void,
): void {
  tagesbudget = fn;
  onMissing = fn ? missing : undefined;
}

// A separate signal avoids a synthetic zero in legacy accounting callbacks.
let onMissing: ((provider: string) => void) | undefined;
export function missingUsageHook(): typeof onMissing {
  return onMissing;
}

export function tagesbudgetHaken(): ((b: TagesBuchung) => Promise<unknown>) | undefined {
  return tagesbudget;
}

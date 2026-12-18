// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Anschlusspunkte des Kerns fuer das jeweilige Produkt.
 *
 * Der Kern weiss nicht, ob er im persoenlichen Lukas oder in Enterprise
 * laeuft. Was produktabhaengig ist (dauerhaftes Tagesbudget, eigene
 * Buchhaltung), haengt sich hier ein. Ohne Haken passiert schlicht nichts:
 * ein Produkt ohne Tagesbudget bucht keins.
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

/** Das Produkt meldet hier, wie ein Modellaufruf dauerhaft pro Tag gebucht wird. */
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

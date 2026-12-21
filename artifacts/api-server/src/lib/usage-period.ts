// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libUsagePeriodMessages as localizedCopy } from "../locales/de";
const TAG = 86_400_000;
function datum(value: unknown): Date {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new RangeError(localizedCopy.datumDateIndicatedYyyyMmDd);
  const d = new Date(value + 'T00:00:00.000Z');
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0,10) !== value) throw new RangeError(localizedCopy.datumInvalidCalendarDate);
  return d;
}
export type PeriodInput = { von?: unknown; bis?: unknown; vergleichVon?: unknown; vergleichBis?: unknown };
export function usagePeriod(input: PeriodInput = {}, now = new Date()) {
  const today = now.toISOString().slice(0,10);
  if ((input.von === undefined) !== (input.bis === undefined)) throw new RangeError(localizedCopy.usagePeriodIndicatedTogether);
  // Default: seven completed UTC days, then the seven immediately before them.
  const end = input.bis === undefined ? new Date(datum(today).getTime() - TAG) : datum(input.bis);
  const start = input.von === undefined ? new Date(end.getTime() - 6 * TAG) : datum(input.von);
  const days = (end.getTime() - start.getTime()) / TAG + 1;
  if (days < 1 || days > 90 || end.getTime() > datum(today).getTime()) throw new RangeError(localizedCopy.usagePeriodPeriodMustDaysMustNot);
  const untilExclusive = new Date(end.getTime() + TAG);
  if ((input.vergleichVon === undefined) !== (input.vergleichBis === undefined)) throw new RangeError(localizedCopy.usagePeriodVergleichVonVergleichBisTogether);
  const oldFrom = input.vergleichVon === undefined ? new Date(start.getTime()-days*TAG) : datum(input.vergleichVon);
  const oldUntil = input.vergleichBis === undefined ? new Date(start.getTime()-TAG) : datum(input.vergleichBis);
  if ((oldUntil.getTime()-oldFrom.getTime())/TAG+1 !== days || oldUntil >= start || (start.getTime()-oldFrom.getTime())/TAG>180) {
    throw new RangeError(localizedCopy.usagePeriodComparisonWindowShallEqualLength);
  }
  return { von: start.toISOString().slice(0,10), bis: end.toISOString().slice(0,10), tage: days, seit: start, bisExklusiv: untilExclusive,
    vergleichVon: oldFrom.toISOString().slice(0,10),
    vergleichBis: oldUntil.toISOString().slice(0,10),
    vollstaendig: untilExclusive.getTime() <= datum(today).getTime(), zeitzone: 'UTC' as const };
}

// Preserve the existing module API for consumers.
export type { PeriodInput as ZeitraumInput };
export { usagePeriod as verbrauchsZeitraum };

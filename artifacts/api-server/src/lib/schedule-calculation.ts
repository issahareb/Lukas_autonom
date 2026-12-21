// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libScheduleCalculationMessages as localizedCopy } from "../locales/de";
/*
 * When is a standing order running as next? Pure invoice, without database. Times are valid in the
 * time zone of the order ("workday 8:30" means 8:30 in Berlin, even after the time change).
 */
export type Plan = { art: "taeglich" | "werktags" | "woechentlich" | "intervall"; zeit?: string; tage?: number[]; minuten?: number };

const MIN_INTERVAL = 15;

function parts(datum: Date, timezone: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: timezone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", weekday: "short",
  }).formatToParts(datum).map(x => [x.type, x.value]));
  const weekdayValue = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(p.weekday) + 1;
  return { jahr: +p.year, monat: +p.month, tag: +p.day, stunde: +p.hour, minute: +p.minute, sekunde: +p.second, wochentag: weekdayValue };
}

function offsetMs(datum: Date, timezone: string): number {
  const t = parts(datum, timezone);
  return Date.UTC(t.jahr, t.monat - 1, t.tag, t.stunde, t.minute, t.sekunde) - Math.floor(datum.getTime() / 1000) * 1000;
}

/** Local wall clock time in a time zone as time. */
export function localToTimestamp(yearValue: number, monthValue: number, tag: number, hourValue: number, minute: number, timezone: string): Date {
  const naiv = Date.UTC(yearValue, monthValue - 1, tag, hourValue, minute);
  const v1 = offsetMs(new Date(naiv), timezone);
  let t = naiv - v1;
  const v2 = offsetMs(new Date(t), timezone);
  if (v2 !== v1) t = naiv - v2;
  return new Date(t);
}

export function checkPlan(plan: unknown, timezone: string): Plan {
  try { new Intl.DateTimeFormat("de-DE", { timeZone: timezone }); } catch { throw new RangeError(`Unbekannte Zeitzone: ${timezone}`); }
  const p = plan as Plan;
  if (!p || typeof p !== "object") throw new RangeError(localizedCopy.checkPlanPlanMissing);
  if (p.art === "intervall") {
    if (!Number.isInteger(p.minuten) || p.minuten! < MIN_INTERVAL || p.minuten! > 60 * 24 * 31) throw new RangeError(`Intervall in Minuten, mindestens ${MIN_INTERVAL}.`);
    return { art: "intervall", minuten: p.minuten };
  }
  if (!["taeglich", "werktags", "woechentlich"].includes(p.art)) throw new RangeError(localizedCopy.checkPlanTypeDailyWeekdayWeeklyInterval);
  if (typeof p.zeit !== "string" || !/^([01]?\d|2[0-3]):[0-5]\d$/.test(p.zeit)) throw new RangeError(localizedCopy.checkPlanTimeHhMm);
  if (p.art === "woechentlich" && (!Array.isArray(p.tage) || !p.tage.length || p.tage.some(t => !Number.isInteger(t) || t < 1 || t > 7))) {
    throw new RangeError(localizedCopy.checkPlanDaysWeekdaysMondaySunday);
  }
  return { art: p.art, zeit: p.zeit, ...(p.art === "woechentlich" ? { tage: [...new Set(p.tage)].sort() } : {}) };
}

export function nextRun(plan: Plan, timezone: string, sourceValue: Date = new Date()): Date {
  if (plan.art === "intervall") return new Date(sourceValue.getTime() + Math.max(MIN_INTERVAL, plan.minuten ?? MIN_INTERVAL) * 60_000);
  const [h, m] = plan.zeit!.split(":").map(Number);
  const today = parts(sourceValue, timezone);
  for (let d = 0; d <= 8; d++) {
    // Calendar day d days after today (in the zone), calculated by UTC lunch: no jump by changeover.
    const noon = new Date(Date.UTC(today.jahr, today.monat - 1, today.tag + d, 12));
    const t = { jahr: noon.getUTCFullYear(), monat: noon.getUTCMonth() + 1, tag: noon.getUTCDate() };
    const weekdayValue = ((today.wochentag - 1 + d) % 7) + 1;
    if (plan.art === "werktags" && weekdayValue > 5) continue;
    if (plan.art === "woechentlich" && !plan.tage!.includes(weekdayValue)) continue;
    const candidate = localToTimestamp(t.jahr, t.monat, t.tag, h, m, timezone);
    if (candidate.getTime() > sourceValue.getTime()) return candidate;
  }
  throw new Error(localizedCopy.nextRunNoNextRunPredictable);
}

export function planText(plan: Plan, timezone: string): string {
  const names = ["", "Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
  if (plan.art === "intervall") return `alle ${plan.minuten} Minuten`;
  if (plan.art === "taeglich") return localizedCopy.planTextDaily(`${plan.zeit}`, `${timezone}`);
  if (plan.art === "werktags") return `werktags ${plan.zeit} (${timezone})`;
  return `${plan.tage!.map(t => names[t]).join(", ")} ${plan.zeit} (${timezone})`;
}

// Preserve the existing module API for consumers.
export { localToTimestamp as lokalZuZeitpunkt };
export { checkPlan as pruefePlan };
export { nextRun as naechsterLauf };

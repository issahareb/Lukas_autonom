// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Wann laeuft ein Dauerauftrag als Naechstes? Reine Rechnung, ohne Datenbank.
 *
 * Zeiten gelten in der Zeitzone des Auftrags ("werktags 8:30" heisst 8:30 in
 * Berlin, auch nach der Zeitumstellung). Gerechnet wird ueber Intl, nicht ueber
 * feste Verschiebungen.
 */
export type Plan = { art: "taeglich" | "werktags" | "woechentlich" | "intervall"; zeit?: string; tage?: number[]; minuten?: number };

const MIN_INTERVALL = 15;

function teile(datum: Date, zeitzone: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: zeitzone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", weekday: "short",
  }).formatToParts(datum).map(x => [x.type, x.value]));
  const wochentag = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(p.weekday) + 1;
  return { jahr: +p.year, monat: +p.month, tag: +p.day, stunde: +p.hour, minute: +p.minute, sekunde: +p.second, wochentag };
}

function versatzMs(datum: Date, zeitzone: string): number {
  const t = teile(datum, zeitzone);
  return Date.UTC(t.jahr, t.monat - 1, t.tag, t.stunde, t.minute, t.sekunde) - Math.floor(datum.getTime() / 1000) * 1000;
}

/** Lokale Wanduhrzeit in einer Zeitzone als Zeitpunkt. */
export function lokalZuZeitpunkt(jahr: number, monat: number, tag: number, stunde: number, minute: number, zeitzone: string): Date {
  const naiv = Date.UTC(jahr, monat - 1, tag, stunde, minute);
  const v1 = versatzMs(new Date(naiv), zeitzone);
  let t = naiv - v1;
  const v2 = versatzMs(new Date(t), zeitzone);
  if (v2 !== v1) t = naiv - v2;
  return new Date(t);
}

export function pruefePlan(plan: unknown, zeitzone: string): Plan {
  try { new Intl.DateTimeFormat("de-DE", { timeZone: zeitzone }); } catch { throw new RangeError(`Unbekannte Zeitzone: ${zeitzone}`); }
  const p = plan as Plan;
  if (!p || typeof p !== "object") throw new RangeError("Plan fehlt.");
  if (p.art === "intervall") {
    if (!Number.isInteger(p.minuten) || p.minuten! < MIN_INTERVALL || p.minuten! > 60 * 24 * 31) throw new RangeError(`Intervall in Minuten, mindestens ${MIN_INTERVALL}.`);
    return { art: "intervall", minuten: p.minuten };
  }
  if (!["taeglich", "werktags", "woechentlich"].includes(p.art)) throw new RangeError("art: taeglich, werktags, woechentlich oder intervall.");
  if (typeof p.zeit !== "string" || !/^([01]?\d|2[0-3]):[0-5]\d$/.test(p.zeit)) throw new RangeError("zeit als HH:MM.");
  if (p.art === "woechentlich" && (!Array.isArray(p.tage) || !p.tage.length || p.tage.some(t => !Number.isInteger(t) || t < 1 || t > 7))) {
    throw new RangeError("tage: Wochentage 1 (Montag) bis 7 (Sonntag).");
  }
  return { art: p.art, zeit: p.zeit, ...(p.art === "woechentlich" ? { tage: [...new Set(p.tage)].sort() } : {}) };
}

export function naechsterLauf(plan: Plan, zeitzone: string, ab: Date = new Date()): Date {
  if (plan.art === "intervall") return new Date(ab.getTime() + Math.max(MIN_INTERVALL, plan.minuten ?? MIN_INTERVALL) * 60_000);
  const [h, m] = plan.zeit!.split(":").map(Number);
  const heute = teile(ab, zeitzone);
  for (let d = 0; d <= 8; d++) {
    // Kalendertag d Tage nach heute (in der Zone), per UTC-Mittag gerechnet: kein Sprung durch Umstellung.
    const mittag = new Date(Date.UTC(heute.jahr, heute.monat - 1, heute.tag + d, 12));
    const t = { jahr: mittag.getUTCFullYear(), monat: mittag.getUTCMonth() + 1, tag: mittag.getUTCDate() };
    const wochentag = ((heute.wochentag - 1 + d) % 7) + 1;
    if (plan.art === "werktags" && wochentag > 5) continue;
    if (plan.art === "woechentlich" && !plan.tage!.includes(wochentag)) continue;
    const kandidat = lokalZuZeitpunkt(t.jahr, t.monat, t.tag, h, m, zeitzone);
    if (kandidat.getTime() > ab.getTime()) return kandidat;
  }
  throw new Error("Kein naechster Lauf berechenbar.");
}

export function planText(plan: Plan, zeitzone: string): string {
  const namen = ["", "Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
  if (plan.art === "intervall") return `alle ${plan.minuten} Minuten`;
  if (plan.art === "taeglich") return `täglich ${plan.zeit} (${zeitzone})`;
  if (plan.art === "werktags") return `werktags ${plan.zeit} (${zeitzone})`;
  return `${plan.tage!.map(t => namen[t]).join(", ")} ${plan.zeit} (${zeitzone})`;
}

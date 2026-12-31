// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The pictures inside an answer: a chart, a calculator with sliders and a route. A model wrote them, so
 * everything is checked and limited here, and a formula is read, never executed. The iPhone app
 * does the same in apps/ios/LukasKit/Sources/LukasKit/ChatFigure.swift.
 */
export type Series = { name: string; values: (number | null)[] };
export type Chart = { kind: "chart"; type: "bar" | "line" | "share"; title: string; unit: string; labels: string[]; series: Series[] };
export type Input = { id: string; name: string; unit: string; min: number; max: number; step: number; value: number };
export type Result = { id: string; name: string; unit: string; main: boolean; formula: Formula };
export type Calculator = { kind: "calculator"; title: string; inputs: Input[]; results: Result[] };
export type Way = "car" | "transit" | "walk" | "bike";
export type Route = { kind: "route"; to: string; from: string; by: Way };
export type Figure = Chart | Calculator | Route;

export const figureLanguages = ["chart", "calculator", "route"] as const;

const text = (value: unknown, most = 80) => typeof value === "string" ? value.replace(/[\p{C}\s]+/gu, " ").trim().slice(0, most) : "";
const number = (value: unknown) => typeof value === "number" && Number.isFinite(value) && Math.abs(value) < 1e15 ? value : null;
const list = (value: unknown): Record<string, unknown>[] => Array.isArray(value) ? value.map(Object) : [];

/** null: this is not such a picture, or not yet a complete one. */
export function readFigure(language: string, source: string): Figure | null {
  if (source.length > 20_000) return null;
  let data: Record<string, unknown>;
  try { data = Object(JSON.parse(source)); } catch { return null; }
  return language === "chart" ? chart(data) : language === "calculator" ? calculator(data) : language === "route" ? route(data) : null;
}

function route(data: Record<string, unknown>): Route | null {
  const to = text(data.to, 200), by = data.by;
  return to ? { kind: "route", to, from: text(data.from, 200), by: by === "transit" || by === "walk" || by === "bike" ? by : "car" } : null;
}

/** The addresses that open the maps app with this way. On a computer the same page opens in the browser. */
export function mapLinks({ to, from, by }: Route) {
  const link = (address: string, fields: Record<string, string>) =>
    address + Object.entries(fields).filter(([, value]) => value).map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join("&");
  return {
    // Apple has no letter for a bicycle. There the person chooses it in the app.
    apple: link("https://maps.apple.com/?", { daddr: to, saddr: from, dirflg: { car: "d", transit: "r", walk: "w", bike: "" }[by] }),
    google: link("https://www.google.com/maps/dir/?api=1&", { destination: to, origin: from, travelmode: { car: "driving", transit: "transit", walk: "walking", bike: "bicycling" }[by] }),
  };
}

function chart(data: Record<string, unknown>): Chart | null {
  const labels = (Array.isArray(data.labels) ? data.labels : []).map(label => text(typeof label === "number" ? String(label) : label, 40));
  const type = data.type === "line" || data.type === "share" ? data.type : "bar";
  const series = list(data.series).map(one => ({ name: text(one.name), values: (Array.isArray(one.values) ? one.values : []).map(number) }));
  if (labels.length < 2 || labels.length > 40 || !series.length || series.length > 4) return null;
  if (series.some(one => one.values.length !== labels.length || one.values.every(value => value === null))) return null;
  // Parts of a whole: exactly one row, nothing below zero, and a whole.
  if (type === "share" && (series.length > 1 || series[0]!.values.some(value => value === null || value < 0) || !series[0]!.values.some(Boolean))) return null;
  return { kind: "chart", type, title: text(data.title, 120), unit: text(data.unit, 12), labels, series };
}

function calculator(data: Record<string, unknown>): Calculator | null {
  const inputs: Input[] = [], results: Result[] = [], known = new Set<string>();
  const wantedInputs = list(data.inputs), wantedResults = list(data.results);
  if (!wantedInputs.length || wantedInputs.length > 6 || !wantedResults.length || wantedResults.length > 4) return null;
  for (const one of wantedInputs) {
    const id = text(one.id), min = number(one.min), max = number(one.max), value = number(one.value) ?? min, step = number(one.step) ?? 1;
    if (!/^[A-Za-z_]\w{0,39}$/.test(id) || known.has(id) || id in FUNCTIONS || min === null || max === null || min >= max || step <= 0 || step > max - min) return null;
    known.add(id);
    inputs.push({ id, name: text(one.name) || id, unit: text(one.unit, 12), min, max, step, value: Math.min(max, Math.max(min, value!)) });
  }
  for (const [place, one] of wantedResults.entries()) {
    const id = text(one.id) || `result${place + 1}`, formula = readFormula(String(one.formula ?? ""), known);
    if (!formula || known.has(id)) return null;
    known.add(id);
    results.push({ id, name: text(one.name) || id, unit: text(one.unit, 12), main: one.main === true, formula });
  }
  // Exactly one result matters most. Without a mark it is the last one, that is where a calculation ends.
  const marked = results.findIndex(one => one.main), main = marked < 0 ? results.length - 1 : marked;
  return { kind: "calculator", title: text(data.title, 120), inputs, results: results.map((one, place) => ({ ...one, main: place === main })) };
}

/** Every result for these settings. null where nothing can be worked out, for example after dividing by zero. */
export function work(one: Calculator, settings: Record<string, number>): Record<string, number | null> {
  const values: Record<string, number> = { ...settings }, out: Record<string, number | null> = {};
  for (const result of one.results) {
    const value = result.formula(values);
    values[result.id] = value;
    out[result.id] = Number.isFinite(value) ? value : null;
  }
  return out;
}

/** The main result along the whole way of one slider, the others staying where they are. */
export function course(one: Calculator, settings: Record<string, number>, id: string, points = 41): { x: number; y: number | null }[] {
  const input = one.inputs.find(input => input.id === id)!, main = one.results.find(result => result.main)!;
  return Array.from({ length: points }, (_, i) => {
    const x = input.min + (input.max - input.min) * i / (points - 1);
    return { x, y: work(one, { ...settings, [id]: x })[main.id] ?? null };
  });
}

type Formula = (values: Record<string, number>) => number;
const FUNCTIONS: Record<string, (...all: number[]) => number> = {
  min: Math.min, max: Math.max, floor: Math.floor, ceil: Math.ceil, abs: Math.abs, sqrt: Math.sqrt,
  round: (value, places = 0) => { const by = 10 ** Math.min(6, Math.max(0, Math.trunc(places))); return Math.round(value * by) / by; },
};

/** Numbers, names, + - * / ^ and brackets. Anything else is no formula. */
export function readFormula(source: string, known: ReadonlySet<string>): Formula | null {
  const signs = source.length <= 400 ? source.match(/\d+(?:\.\d+)?|[A-Za-z_]\w*|[-+*/^(),]|\S/g) ?? [] : [];
  let place = 0, depth = 0;
  const wrong = () => new SyntaxError("no formula");
  const next = (sign: string) => signs[place] === sign && ++place > 0;
  const sum = (): Formula => {
    let left = product();
    for (;;) {
      const plus = next("+");
      if (!plus && !next("-")) return left;
      const a = left, b = product();
      left = plus ? v => a(v) + b(v) : v => a(v) - b(v);
    }
  };
  const product = (): Formula => {
    let left = signed();
    for (;;) {
      const times = next("*");
      if (!times && !next("/")) return left;
      const a = left, b = signed();
      left = times ? v => a(v) * b(v) : v => a(v) / b(v);
    }
  };
  const signed = (): Formula => {
    if (++depth > 60) throw wrong();
    try {
      if (next("-")) { const value = signed(); return v => -value(v); }
      const base = atom();
      if (!next("^")) return base;
      const power = signed();
      return v => base(v) ** power(v);
    } finally { depth--; }
  };
  const atom = (): Formula => {
    const sign = signs[place++];
    if (sign === undefined) throw wrong();
    if (/^\d/.test(sign)) { const value = Number(sign); return () => value; }
    if (sign === "(") { const value = sum(); if (!next(")")) throw wrong(); return value; }
    if (Object.hasOwn(FUNCTIONS, sign)) {
      if (!next("(")) throw wrong();
      const all = [sum()];
      while (next(",")) all.push(sum());
      if (!next(")") || all.length > 8) throw wrong();
      const run = FUNCTIONS[sign]!;
      return v => run(...all.map(one => one(v)));
    }
    if (known.has(sign)) return v => v[sign]!;
    throw wrong();
  };
  try { const whole = sum(); return place === signs.length ? whole : null; } catch { return null; }
}

/** 12.345 € and 3,50 €: as many places as the size of the number deserves. */
export function amount(value: number | null, unit: string, locale: string, places = 2): string {
  if (value === null) return "–";
  const size = Math.abs(value), whole = Number.isInteger(value) || size >= 1000;
  // Money has two places or none, never one.
  const money = /^[€$£¥]|^[A-Z]{3}$/.test(unit);
  const shown = value.toLocaleString(locale, whole ? { maximumFractionDigits: 0 } : { maximumFractionDigits: places, minimumFractionDigits: money ? 2 : 0 });
  return unit ? `${shown}\u00A0${unit}` : shown;
}

/** Round numbers for an axis that begins at zero and reaches over everything. */
export function axis(low: number, high: number, about = 4): number[] {
  const from = Math.min(0, low), to = Math.max(0, high), raw = (to - from || 1) / about, power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(one => one * power).find(one => one >= raw)!;
  const ticks: number[] = [], first = Math.floor(from / step), last = Math.max(Math.ceil(to / step), first + 1);
  for (let i = first; i <= last; i++) ticks.push(Number((i * step).toPrecision(12)));
  return ticks;
}

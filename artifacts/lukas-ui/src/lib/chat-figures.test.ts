// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { ANSWER_FIGURES } from "../../../api-server/src/lib/answer-figures";
import { amount, axis, course, mapLinks, readFigure, readFormula, work, type Calculator, type Route } from "./chat-figures";

const calculate = (formula: string, values: Record<string, number> = {}) => readFormula(formula, new Set(Object.keys(values)))?.(values);
const calculator = (more: object = {}) => readFigure("calculator", JSON.stringify({
  inputs: [{ id: "kunden", name: "Kunden", min: 0, max: 200, step: 10, value: 100 }, { id: "preis", unit: "€", min: 5, max: 50, value: 900 }],
  results: [{ id: "umsatz", name: "Umsatz", unit: "€", formula: "kunden*preis" }, { name: "Gewinn", unit: "€", formula: "umsatz-300", main: true }], ...more })) as Calculator | null;

describe("pictures in an answer", () => {
  it("draws exactly what the model is told to write", () => {
    const blocks = [...ANSWER_FIGURES.matchAll(/```(\w+)\n([\s\S]*?)\n```/g)].map(hit => readFigure(hit[1]!, hit[2]!));
    expect(blocks.map(block => block?.kind)).toEqual(["chart", "calculator", "route"]);
    const one = blocks[1] as Calculator;
    expect(work(one, Object.fromEntries(one.inputs.map(input => [input.id, input.value])))).toEqual({ revenue: 2000, result2: 1600 });
  });

  it.each([["1+2*3", 7], ["(1+2)*3", 9], ["-2^2", -4], ["2^3^2", 512], ["2^-1", 0.5], ["10/4", 2.5], ["8-3-2", 3], ["round(2.345,2)", 2.35], ["max(1,min(5,3))", 3], ["sqrt(16)+abs(-1)+floor(1.9)+ceil(1.1)", 8]])("works out %s", (formula, value) => {
    expect(calculate(formula)).toBeCloseTo(value, 9);
  });
  it.each(["", "1+", "(1", "1)", "a", "alert(1)", "constructor", "toString()", "1;2", "x=>1", "min()", "2 3", "((((".repeat(40) + "1", "1".repeat(500)])("refuses %s", formula => {
    expect(readFormula(formula, new Set())).toBeNull();
  });

  it("keeps sliders inside their limits and marks exactly one result", () => {
    const one = calculator()!;
    expect(one.inputs[1]).toMatchObject({ id: "preis", name: "preis", step: 1, value: 50 });
    expect(one.results.map(result => result.main)).toEqual([false, true]);
    expect(work(one, { kunden: 100, preis: 20 })).toEqual({ umsatz: 2000, result2: 1700 });
    const way = course(one, { kunden: 100, preis: 20 }, "kunden", 3);
    expect(way).toEqual([{ x: 0, y: -300 }, { x: 100, y: 1700 }, { x: 200, y: 3700 }]);
    const unmarked = calculator({ results: [{ formula: "kunden" }, { formula: "preis/0" }] })!;
    expect(unmarked.results.map(result => result.main)).toEqual([false, true]);
    expect(work(unmarked, { kunden: 1, preis: 1 })).toEqual({ result1: 1, result2: null });
  });

  it.each([{ inputs: [] }, { results: [] }, { inputs: [{ id: "a b", min: 0, max: 1 }] }, { inputs: [{ id: "min", min: 0, max: 1 }] }, { inputs: [{ id: "a", min: 1, max: 1 }] },
    { inputs: [{ id: "a", min: 0, max: 1 }, { id: "a", min: 0, max: 1 }] }, { results: [{ formula: "fremd*2" }] }])("shows no broken calculator %j", more => { expect(calculator(more)).toBeNull(); });

  it("reads a chart and refuses one whose rows do not fit", () => {
    const chart = (more: object) => readFigure("chart", JSON.stringify({ type: "line", labels: ["a", "b"], series: [{ name: "x", values: [1, null] }], ...more }));
    expect(chart({})).toEqual({ kind: "chart", type: "line", title: "", unit: "", labels: ["a", "b"], series: [{ name: "x", values: [1, null] }] });
    expect(chart({ type: "pie" })).toMatchObject({ type: "bar" });
    for (const more of [{ labels: ["a"] }, { series: [] }, { series: [{ values: [1] }] }, { series: [{ values: ["1", "2"] }] }, { type: "share" }, { type: "share", series: [{ values: [-1, 2] }] }]) expect(chart(more), JSON.stringify(more)).toBeNull();
    expect(readFigure("chart", "{")).toBeNull();
    expect(readFigure("js", "{}")).toBeNull();
  });

  it("opens a route in the maps app and lets no name break the address", () => {
    const route = (more: object) => readFigure("route", JSON.stringify({ to: "Kölner Dom, Köln", ...more })) as Route | null;
    expect(mapLinks(route({ by: "walk" })!)).toEqual({ apple: "https://maps.apple.com/?daddr=K%C3%B6lner%20Dom%2C%20K%C3%B6ln&dirflg=w", google: "https://www.google.com/maps/dir/?api=1&destination=K%C3%B6lner%20Dom%2C%20K%C3%B6ln&travelmode=walking" });
    const odd = mapLinks(route({ to: "A&B #1 ?x=y", from: "Essen Hbf", by: "bike" })!);
    expect(new URL(odd.apple).searchParams.get("daddr")).toBe("A&B #1 ?x=y");
    expect([...new URL(odd.google).searchParams]).toEqual([["api", "1"], ["destination", "A&B #1 ?x=y"], ["origin", "Essen Hbf"], ["travelmode", "bicycling"]]);
    expect(route({ by: "rocket" })).toMatchObject({ by: "car", from: "" });
    for (const more of [{ to: "" }, { to: 5 }, { to: " \n" }]) expect(route(more)).toBeNull();
  });

  it("writes amounts and round axes", () => {
    expect([amount(12345.6, "€", "de-DE"), amount(3.5, "€", "de-DE"), amount(4, "", "de-DE"), amount(0.125, "%", "en-US"), amount(null, "€", "de-DE")]).toEqual(["12.346\u00A0€", "3,50\u00A0€", "4", "0.13\u00A0%", "–"]);
    expect(axis(0, 1900)).toEqual([0, 500, 1000, 1500, 2000]);
    expect(axis(-300, 700)).toEqual([-500, -250, 0, 250, 500, 750]);
    expect(axis(0, 0).length).toBeGreaterThan(1);
  });
});

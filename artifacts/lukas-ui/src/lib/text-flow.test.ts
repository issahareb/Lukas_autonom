// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { advance, beginning, fresh, still, tidied } from "./text-flow";

describe("an even flow", () => {
  it("turns whole sentences into small steps without stops", () => {
    let flow = still, length = 0, next = 0, time = 0;
    const steps: number[] = [], sentences = [[90, .7], [140, .9], [40, .4], [120, 1], [60, .5], [110, .8], [90, .6], [130, .9]];
    for (let i = 0; i < sentences.length; time += 1 / 30) {
      if (time >= next) { length += sentences[i]![0]!; next += sentences[i]![1]!; i++; }
      const before = Math.floor(flow.position);
      flow = advance(flow, length, 1 / 30, false);
      steps.push(Math.floor(flow.position) - before);
    }
    expect(Math.max(...steps)).toBeLessThanOrEqual(9);
    expect(steps.slice(15).filter(step => step === 0).length * 10).toBeLessThan(steps.length);
    expect(length - flow.position).toBeLessThan(260);
    for (let i = 0; i < 27; i++) flow = advance(flow, length, 1 / 30, true);
    expect(flow.position).toBe(length);
    for (let i = 0; i < 30; i++) flow = advance(flow, length, 1 / 30, true);
    expect(fresh(flow)).toBe(0);
  });
  it("does not sprint after a break in the background", () => expect(advance(still, 2000, 600, false).position).toBeLessThan(600));
  it("never cuts an emoji", () => {
    const text = "Hi 👩‍💻 da";
    expect(new Set(Array.from({ length: text.length + 1 }, (_, i) => beginning(text, i)))).toEqual(new Set(["", "H", "Hi", "Hi ", "Hi 👩‍💻", "Hi 👩‍💻 ", "Hi 👩‍💻 d", text]));
  });
  it.each([
    ["Das ist **wich", "Das ist **wich**"], ["Das ist **", "Das ist "], ["Das ist **wichtig*", "Das ist **wichtig**"], ["Nimm `npm", "Nimm `npm`"],
    ["Sieh [hier](https://ha", "Sieh hier"], ["Sieh [hier](https://x.de) an", "Sieh [hier](https://x.de) an"], ["Liste:\n- ", "Liste:"], ["Text\n\n##", "Text\n"],
    ["Zahlen:\n\n| Monat | Um", "Zahlen:\n"], ["| a | b |\n|---|---|\n| 1", "| a | b |\n|---|---|\n| 1"], ["```\nlet a = [1, **", "```\nlet a = [1, **"], ["Im Jahr 2026", "Im Jahr 2026"],
  ])("hides unfinished signs: %s", (given, expected) => expect(tidied(given)).toBe(expected));
});

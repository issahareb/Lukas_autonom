// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { websiteFindings, type WebsiteNumbers } from "./website-findings";

const t = (key: string, values: Record<string, string | number> = {}) => key.replace(/\{(\w+)\}/g, (_, name) => String(values[name]));
const summary = (sessions: number) => ({ sessions: String(sessions), views: "0", seconds: "0", depth: "0" });
const numbers = (more: Partial<WebsiteNumbers> = {}): WebsiteNumbers => ({ days: 7, summary: summary(100), before: null, pages: [], forms: [], exits: [], devices: [], referrers: [], ...more });
const texts = (data: WebsiteNumbers) => websiteFindings(data, t)?.map(f => f.text);

describe("what stands out on a website", () => {
  it("says nothing about a handful of visits", () => {
    expect(websiteFindings(numbers({ summary: summary(19), forms: [{ target: "f", path: "/", starts: 9, abandoned: 9 }] }), t)).toBeNull();
    expect(websiteFindings(numbers(), t)).toEqual([]);
  });

  it("names the form, the page and the field where people stop", () => {
    const form = { target: "kontakt", path: "/anfrage", starts: "10", abandoned: "7", successes: "3", errors: "0", fields: ["telefon", "telefon", "name", null, ""] };
    const [found] = websiteFindings(numbers({ forms: [form] }), t)!;
    expect(found.kind).toBe("problem");
    expect(found.text).toBe("7 of 10 started inquiries in the form “kontakt” on /anfrage were not sent.");
    expect(found.hint).toContain("“telefon”");
    expect(texts(numbers({ forms: [{ ...form, abandoned: "4" }] }))).toEqual([]);
    expect(texts(numbers({ forms: [{ ...form, starts: "4", abandoned: "4" }] }))).toEqual([]);
  });

  it("adds up the sections of a page before it calls an exit early", () => {
    const exits = [{ path: "/", section: "hero", exits: "8", depth: "20" }, { path: "/", section: "top", exits: "6", depth: "30" }, { path: "/", section: "end", exits: "9", depth: "90" }, { path: "/b", section: "x", exits: "3", depth: "5" }];
    expect(texts(numbers({ exits }))).toEqual(["14 of 23 visits that ended on / did not get past the first third of the page."]);
    expect(texts(numbers({ exits: exits.map(row => ({ ...row, depth: "60" })) }))).toEqual([]);
  });

  it("compares only with a period that has enough visits itself", () => {
    expect(texts(numbers({ before: summary(80) }))).toEqual(["25 % more visits than in the period before (100 instead of 80)."]);
    expect(texts(numbers({ before: summary(200) }))).toEqual(["50 % fewer visits than in the period before (100 instead of 200)."]);
    expect(texts(numbers({ before: summary(98) }))).toEqual([]);
    expect(texts(numbers({ before: summary(4) }))).toEqual([]);
  });

  it("mentions phones and the strongest source, but not direct visits", () => {
    expect(texts(numbers({
      devices: [{ device: "mobile", visits: "70" }, { device: "desktop", visits: "30" }],
      referrers: [{ referrer: "Direkt / unbekannt", visits: "80" }, { referrer: "www.google.com", visits: "12" }],
    }))).toEqual(["70 % of the visits come from a phone.", "Most visits from another website come from www.google.com (12)."]);
  });
});

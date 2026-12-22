// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from "vitest";
import { browserSession, handoverFromSteps, lastSession, mergeView, queueInput, siteName, type BrowserInput } from "./browser-view";

const step = (tool: string, input: string, result = "", ok = true) => ({ tool, input, result, ok, ms: 1 });
it("finds the session even when the saved input was cut off", () => {
  expect(browserSession(step("browser_do", '{"sitzung":"mein \\"shop\\"","schritte":[{"art":"oef'))).toBe('mein "shop"');
  expect(browserSession(step("browse_page", '{"sitzung":"shop"}'))).toBeNull();
  expect(browserSession(step("browser_do", "{}"))).toBeNull();
  expect(lastSession([step("browser_do", '{"sitzung":"a"}'), step("browser_do", '{"sitzung":"b"}'), step("web_search", "{}")])).toBe("b");
});
it("accepts a handover only from its own successful tool in this conversation", () => {
  const result = JSON.stringify({ surface: "lukas-browser", id: "h", conversationId: 9, sitzung: "shop", grund: "Bitte anmelden", art: "anmeldung" });
  expect(handoverFromSteps([step("browser_uebergabe", "{}", result)], 9)?.sitzung).toBe("shop");
  expect(handoverFromSteps([step("browser_uebergabe", "{}", result)], 8)).toBeNull();
  expect(handoverFromSteps([step("browser_uebergabe", "{}", result, false)], 9)).toBeNull();
  expect(handoverFromSteps([step("fetch_url", "{}", result)], 9)).toBeNull();
  expect(handoverFromSteps([step("browser_uebergabe", "{}", "kein JSON")], 9)).toBeNull();
});
it("bundles fast typing and scrolling but keeps the order", () => {
  const all: BrowserInput[] = [{ art: "text", text: "a" }, { art: "text", text: "b" }, { art: "taste", taste: "Tab" }, { art: "text", text: "c" }, { art: "scroll", x: 0, y: 0, dx: 0, dy: 5 }, { art: "scroll", x: .5, y: .5, dx: 1, dy: 7 }];
  expect(all.reduce<BrowserInput[]>(queueInput, [])).toEqual([{ art: "text", text: "ab" }, { art: "taste", taste: "Tab" }, { art: "text", text: "c" }, { art: "scroll", x: .5, y: .5, dx: 1, dy: 12 }]);
});
it("keeps the last picture while the page does not change", () => {
  expect(mergeView({ ok: true, bild: "x" }, { ok: true, gleich: true, url: "u" })).toEqual({ ok: true, gleich: true, url: "u", bild: "x" });
  expect(mergeView({ ok: true, bild: "x" }, { ok: true, bild: "y" }).bild).toBe("y");
  expect(siteName("https://www.example.com/a?b")).toBe("example.com"); expect(siteName(undefined)).toBe("");
});

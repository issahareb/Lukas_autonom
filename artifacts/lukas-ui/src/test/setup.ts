// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";

/*
 * Each test starts from zero — even with TOKEN. The pages read `lukas_token` from the localStorage
 * and hang it on every request. If he remained between tests, a test that runs without tokens would
 * use the previous one and be greened without the fact being true.
 */
/*
 * The surface is based on the system language (lib/i18n.tsx). jsdom reports en-US — but the tests
 * check the German texts. English has its own tests that set the language expressively.
 */
Object.defineProperty(window.navigator, "languages", { configurable: true, get: () => ["de-DE"] });
Object.defineProperty(window.navigator, "language", { configurable: true, get: () => "de-DE" });

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

afterEach(() => {
  cleanup();
});

/*
 * jsdom doesn't know matchMedia. Without this dummy, every component that uses `use-mobile`
 * somewhere dies — and that's the layout, so practically everything.
 */
Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }),
});

// Radix and some cards measure; jsdom returns nothing else.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

Element.prototype.scrollIntoView ??= () => {};

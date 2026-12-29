// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { phoneScript, usePhone } from "./use-phone";

const onScreen = new Set(["type", "read", "laugh"]);

describe("one time with the phone", () => {
  // A small generator with a fixed start, so a failure can be repeated.
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const scripts = Array.from({ length: 400 }, () => phoneScript(random));

  it("starts typing, looks up in between and looks at you before he puts it away", () => {
    for (const beats of scripts) {
      expect(beats[0].act).toBe("type");
      expect(onScreen.has(beats[beats.length - 1].act)).toBe(false);
      let run = 0;
      beats.forEach((beat, i) => {
        run = onScreen.has(beat.act) ? run + 1 : 0;
        expect(run).toBeLessThanOrEqual(2);
        if (i) expect(beat.act).not.toBe(beats[i - 1].act);
        expect(beat.ms).toBeGreaterThanOrEqual(900);
      });
      for (const once of ["laugh", "photo"]) expect(beats.filter(b => b.act === once).length).toBeLessThanOrEqual(1);
    }
  });
  it("is hardly ever the same twice", () => {
    expect(new Set(scripts.map(beats => beats.map(b => b.act).join())).size).toBeGreaterThan(100);
    const seconds = scripts.map(beats => beats.reduce((sum, b) => sum + b.ms, 0) / 1000);
    expect(Math.min(...seconds)).toBeGreaterThan(5);
    expect(Math.max(...seconds)).toBeLessThan(30);
  });
});

describe("when he takes it out", () => {
  let reduced = false;
  beforeEach(() => { reduced = false; vi.useFakeTimers(); vi.spyOn(Math, "random").mockReturnValue(0.5); vi.stubGlobal("matchMedia", () => ({ matches: reduced })); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

  it("only while nothing is going on", () => {
    const { result, rerender } = renderHook(({ free }) => usePhone(free), { initialProps: { free: true } });
    expect(result.current).toBeNull();
    wait(19_900); expect(result.current).toBeNull();
    wait(200); expect(result.current).toBe("type");
    rerender({ free: false }); expect(result.current).toBeNull();
    wait(600_000); expect(result.current).toBeNull();
  });
  it("puts it away when someone writes, and for a while after one time with it", () => {
    const { result } = renderHook(() => usePhone(true));
    wait(26_000); expect(result.current).not.toBeNull();
    const field = document.body.appendChild(document.createElement("textarea"));
    act(() => { field.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(result.current).toBeNull();
    wait(44_000); expect(result.current).toBeNull();
    wait(24_000); expect(result.current).not.toBeNull();
    let last = result.current;
    for (let i = 0; i < 60 && last; i++) { wait(1000); last = result.current; }
    expect(last).toBeNull();
    wait(58_000); expect(result.current).toBeNull();
    field.remove();
  });
  it("stays away with reduced motion", () => {
    reduced = true;
    const { result } = renderHook(() => usePhone(true));
    wait(600_000); expect(result.current).toBeNull();
  });
});

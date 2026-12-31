// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { act, fireEvent, render, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useReaction } from "@/hooks/use-reaction";
import { strokeSense, tapAnswer } from "@/hooks/use-touch";
import { LukasPeek } from "./lukas-peek";

beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} })); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

describe("Lukas at the message bar", () => {
  it("takes hold of the edge now and then, and always while he works", () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    const { container, rerender } = render(<LukasPeek mood="idle" expression="neutral" ducked={false} />);
    const holds = () => container.querySelector(".lukas-peek")!.hasAttribute("data-grip");
    expect(holds()).toBe(false);
    wait(700); expect(holds()).toBe(true);
    wait(3500); expect(holds()).toBe(false);
    wait(6000); expect(holds()).toBe(true);
    rerender(<LukasPeek mood="thinking" expression="neutral" ducked={false} />);
    wait(60000); expect(holds()).toBe(true);
  });
  it("shows a reaction briefly and then returns to the expression he had", () => {
    const { result } = renderHook(() => useReaction());
    act(() => result.current.react("Gut gemacht!"));
    const { container, rerender } = render(<LukasPeek mood="idle" expression="curious" ducked={false} reaction={result.current.reaction} />);
    expect(container.querySelector("[data-expression=delighted]")).not.toBeNull();
    expect(container.querySelectorAll(".lukas-peek-hearts svg")).toHaveLength(4);
    wait(5200);
    rerender(<LukasPeek mood="idle" expression="curious" ducked={false} reaction={result.current.reaction} />);
    expect(container.querySelector("[data-expression=curious]")).not.toBeNull();
    expect(container.querySelector(".lukas-peek-hearts")).toBeNull();
  });
  it("does not get annoying: praise in a row stays quiet, an insult always counts", () => {
    const { result } = renderHook(() => useReaction());
    act(() => result.current.react("Perfekt!")); expect(result.current.reaction?.hearts).toBe(true);
    wait(6000);
    act(() => result.current.react("Super!")); expect(result.current.reaction).toBeNull();
    act(() => result.current.react("Du Idiot")); expect(result.current.reaction?.kind).toBe("insult");
    wait(120000);
    act(() => result.current.react("Danke")); expect(result.current.reaction?.kind).toBe("thanks");
    wait(10000);
    act(() => result.current.react("Du bist der Beste")); expect(result.current.reaction?.hearts).toBe(true);
  });
  it("is hurt by the first insult, angry about the next, and forgives", () => {
    const { result } = renderHook(() => useReaction());
    const after = (text: string) => { act(() => result.current.react(text)); const face = result.current.reaction?.face; wait(6000); return face; };
    expect(after("Sorry")).toBeUndefined();
    expect(after("Du Idiot")).toBe("sad");
    expect(after("Schreib die Mail")).toBeUndefined();
    expect(after("Du bist so dumm")).toBe("angry");
    expect(after("Halt die Klappe")).toBe("angry");
    expect(after("Tut mir leid")).toBe("happy");
    expect(after("du idiot")).toBe("sad");
    wait(16 * 60_000);
    expect(after("du idiot")).toBe("sad");
  });
  it("does not laugh when somebody taps him while he is hurt", () => {
    for (let turn = 0; turn < 8; turn++) {
      expect(tapAnswer("sad", turn)).toEqual({ face: "sad", gesture: "lean" });
      expect(tapAnswer("frustrated", turn).face).toBe("frustrated");
      expect(["delighted", "wink", "surprised"]).toContain(tapAnswer("happy", turn).face);
    }
    const { container } = render(<LukasPeek mood="idle" expression="sad" feeling="sad" />);
    fireEvent.click(container.querySelector(".lukas-peek-head")!);
    expect(container.querySelector("[data-gesture=lean] [data-expression=sad]")).not.toBeNull();
    wait(1300); expect(container.querySelector("[data-gesture]")).toBeNull();
  });
  it("feels a hand that goes back and forth, and nothing that only passes by", () => {
    const passing = strokeSense();
    for (let i = 0; i <= 20; i++) expect(passing(i / 20, i * 16)).toBe(false);
    const hand = strokeSense(), felt = [0, .3, 0, .3, 0].map((x, i) => hand(x, i * 200));
    expect(felt).toEqual([false, false, false, true, true]);
    expect(hand(.3, 9000)).toBe(false);
  });
});

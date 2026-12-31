// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import type { Expression } from "@/lib/expression";

/** The shortest way of a stroke in widths of his head, and how long a hand may rest in between. */
const LEAST = 0.14, REST = 900;

/** Tells stroking from passing by: a hand that strokes goes back and forth. */
export function strokeSense() {
  let turn: number | null = null, way = 0, last = -Infinity, strokes = 0;
  return (x: number, time: number) => {
    if (time - last > REST) { turn = null; way = 0; strokes = 0; }
    last = time;
    if (turn === null) { turn = x; return false; }
    const step = x - turn;
    if (step * way > 0) { turn = x; return false; }
    if (Math.abs(step) < LEAST) return strokes >= 3;
    way = Math.sign(step); turn = x; strokes++;
    return strokes >= 3;
  };
}

export type Gesture = "hop" | "wink" | "giggle" | "lean" | "shake" | "stroke";
type Answer = { face: Expression; gesture: Gesture };
const CHEERFUL: Answer[] = [{ face: "delighted", gesture: "hop" }, { face: "wink", gesture: "wink" }, { face: "delighted", gesture: "giggle" }, { face: "surprised", gesture: "hop" }];

/** What he does when somebody taps him: nobody laughs while he is hurt. */
export function tapAnswer(feeling: Expression, turn: number): Answer {
  if (feeling === "sad") return { face: "sad", gesture: "lean" };
  if (feeling === "frustrated" || feeling === "angry") return { face: feeling, gesture: "shake" };
  return CHEERFUL[turn % CHEERFUL.length];
}

/** Tapping and stroking his head. `comforted` runs once per hand that strokes him. */
export function useTouch(feeling: Expression, comforted?: () => void) {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const sense = useRef(strokeSense()), turn = useRef(0), strokes = useRef(false), timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const show = useCallback((next: Answer, lasts: number, done?: () => void) => {
    clearTimeout(timer.current);
    setAnswer(next);
    timer.current = window.setTimeout(() => { done?.(); setAnswer(null); }, lasts);
  }, []);
  const onPointerMove = useCallback((e: PointerEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (!box.width || !sense.current((e.clientX - box.left) / box.width, e.timeStamp)) return;
    if (!strokes.current) { strokes.current = true; comforted?.(); }
    show({ face: "delighted", gesture: "stroke" }, 1600, () => { strokes.current = false; });
  }, [comforted, show]);
  const onClick = useCallback(() => { if (!strokes.current) show(tapAnswer(feeling, turn.current++), 1300); }, [feeling, show]);
  return { answer, handlers: { onPointerMove, onClick } };
}

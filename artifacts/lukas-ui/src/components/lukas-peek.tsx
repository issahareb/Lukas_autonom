// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import "./lukas-peek.css";
import { useEffect, useState } from "react";
import { LukasAvatar, type LukasMood } from "./lukas-avatar";
import type { Expression } from "@/lib/expression";

const calm = () => typeof window.matchMedia !== "function" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Now and then he takes hold of the edge. While something is going on he keeps holding it. */
function useGrip(busy: boolean) {
  const [grip, setGrip] = useState(false);
  useEffect(() => {
    if (busy || calm()) { setGrip(true); return; }
    let timer = 0;
    const next = (hold: boolean) => {
      setGrip(hold);
      timer = window.setTimeout(() => next(!hold), hold ? 3500 + Math.random() * 2500 : 6000 + Math.random() * 7000);
    };
    timer = window.setTimeout(() => next(true), 700);
    return () => clearTimeout(timer);
  }, [busy]);
  return grip;
}

/**
 * Lukas looks over the upper edge of the element beside him. The element needs
 * `position: relative; z-index: 1`: head and knuckles stay behind it, only the
 * fingers reach over the edge to the front.
 */
export function LukasPeek({ mood, expression, ducked }: { mood: LukasMood; expression: Expression; ducked: boolean }) {
  const grip = useGrip(ducked || mood !== "idle");
  return (
    <div className="lukas-peek" data-grip={grip || undefined} data-ducked={ducked || undefined} data-mood={mood} aria-hidden="true">
      <div className="lukas-peek-head"><LukasAvatar close expression={expression} mood={mood} /></div>
      {["left", "right"].map(side => (
        <div key={side} className="lukas-peek-knuckles" data-side={side}><span /></div>
      ))}
      {["left", "right"].map(side => (
        <div key={side} className="lukas-peek-fingers" data-side={side}><span /><span /><span /></div>
      ))}
    </div>
  );
}

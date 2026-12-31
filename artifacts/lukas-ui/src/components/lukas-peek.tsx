// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import "./lukas-peek.css";
import { useEffect, useState } from "react";
import { LukasAvatar, type LukasMood } from "./lukas-avatar";
import type { Expression } from "@/lib/expression";
import type { ShownReaction } from "@/hooks/use-reaction";
import { useTouch } from "@/hooks/use-touch";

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
 * fingers reach over the edge to the front. With a label he is the picture of
 * the page: announced, and the place where he lands after the setup.
 * He can be tapped and stroked; what he does then fits `feeling`.
 */
export function LukasPeek({ mood, expression, reaction = null, ducked = false, label, feeling = expression, onComfort }: { mood: LukasMood; expression: Expression; reaction?: ShownReaction | null; ducked?: boolean; label?: string; feeling?: Expression; onComfort?: () => void }) {
  const grip = useGrip(ducked || mood !== "idle" || reaction?.face === "angry");
  const { answer, handlers } = useTouch(feeling, onComfort);
  return (
    <div className="lukas-peek" data-grip={grip || undefined} data-ducked={ducked || undefined} data-mood={mood} data-angry={reaction?.face === "angry" || undefined}>
      <div className={"lukas-peek-head" + (label ? " home-character" : "")} {...(label ? { role: "img", "aria-label": label, "data-lukas-landeplatz": "" } : { "aria-hidden": true })} {...(ducked ? {} : handlers)}>
        <span className="lukas-peek-touch" data-gesture={answer?.gesture}><LukasAvatar close expression={answer?.face ?? reaction?.face ?? expression} mood={mood} /></span>
      </div>
      {reaction?.hearts && <div key={reaction.id} className="lukas-peek-hearts" aria-hidden="true">
        {[0, 1, 2, 3].map(i => <svg key={i} viewBox="0 0 24 22"><path d="M12 21C5 15.6 1 12 1 7.2 1 3.7 3.7 1 7 1c2 0 3.9 1 5 2.6C13.1 2 15 1 17 1c3.3 0 6 2.7 6 6.2 0 4.8-4 8.4-11 13.8Z" /></svg>)}
      </div>}
      {["left", "right"].map(side => (
        <div key={side} className="lukas-peek-knuckles" data-side={side} aria-hidden="true"><span /></div>
      ))}
      {["left", "right"].map(side => (
        <div key={side} className="lukas-peek-fingers" data-side={side} aria-hidden="true"><span /><span /><span /></div>
      ))}
    </div>
  );
}

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import "./lukas-peek.css";
import "./lukas-phone.css";
import { useEffect, useState } from "react";
import { LukasAvatar, type LukasMood } from "./lukas-avatar";
import type { Expression } from "@/lib/expression";
import type { ShownReaction } from "@/hooks/use-reaction";
import { phoneFaces, usePhone } from "@/hooks/use-phone";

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
 */
export function LukasPeek({ mood, expression, reaction = null, ducked = false, label }: { mood: LukasMood; expression: Expression; reaction?: ShownReaction | null; ducked?: boolean; label?: string }) {
  const busy = ducked || mood !== "idle" || !!reaction;
  const act = usePhone(!busy);
  // With the phone in his hands he cannot hold the edge.
  const grip = useGrip(ducked || mood !== "idle" || reaction?.face === "angry") && !act;
  return (
    <div className="lukas-peek" data-grip={grip || undefined} data-ducked={ducked || undefined} data-mood={mood} data-angry={reaction?.face === "angry" || undefined} data-phone={act ?? undefined}>
      <div className={"lukas-peek-head" + (label ? " home-character" : "")} {...(label ? { role: "img", "aria-label": label, "data-lukas-landeplatz": "" } : { "aria-hidden": true })}><LukasAvatar close expression={reaction?.face ?? (act && act !== "look" ? phoneFaces[act] : expression)} mood={mood} /></div>
      <Phone act={act} />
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

/** The phone from behind, with a hand on each side. The screen lights up his face. */
function Phone({ act }: { act: ReturnType<typeof usePhone> }) {
  return <div className="lukas-phone" aria-hidden="true">
    {act === "laugh" && <svg className="lukas-phone-message" viewBox="0 0 34 28"><path d="M9 1h16a8 8 0 0 1 8 8v4a8 8 0 0 1-8 8H15l-7 6v-6.1A8 8 0 0 1 1 13V9a8 8 0 0 1 8-8Z" /><path d="M10 9.5v1.6M24 9.5v1.6M12 14q5 4 10 0" /></svg>}
    <div className="lukas-phone-body">
      <span className="lukas-phone-camera"><i /><i /><i /></span>
      {act === "photo" && <span className="lukas-phone-flash" />}
      {["left", "right"].map(side => <span key={side} className="lukas-phone-hand" data-hand={side}><i /><i /><i /></span>)}
    </div>
  </div>;
}

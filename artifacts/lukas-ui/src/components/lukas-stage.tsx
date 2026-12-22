// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import "./lukas-stage.css";
import { useEffect, useRef } from "react";
import { LukasAvatar, type LukasMood } from "@/components/lukas-avatar";
import type { Expression } from "@/lib/expression";

/**
 * Lukas in close-up. "full" fills the window, "side" moves him next to a form
 * (on phones above it). The change between both is one camera move in CSS.
 */
export function LukasStage({ place, mood = "idle", expression = "happy", nod = 0 }: { place: "full" | "side"; mood?: LukasMood; expression?: Expression; nod?: number }) {
  const head = useRef<HTMLSpanElement>(null);
  // Each new number is one short nod, for example when the key button is pressed.
  useEffect(() => {
    if (!nod || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    head.current?.animate?.([{ transform: "none" }, { transform: "translateY(5%) scale(1.03, .96)", offset: .32 }, { transform: "translateY(-2.5%) scale(.99, 1.015)", offset: .68 }, { transform: "none" }], { duration: 520, easing: "cubic-bezier(.3, .8, .3, 1)" });
  }, [nod]);
  return (
    <div className="auftritt" data-ort={place} data-stimmung={mood} aria-hidden="true">
      <div className="auftritt-licht" />
      <div className="auftritt-lukas">
        <i /><i /><i />
        <span className="auftritt-schatten" />
        <span className="auftritt-kopf" ref={head}><LukasAvatar close mood={mood} expression={expression} /></span>
      </div>
    </div>
  );
}

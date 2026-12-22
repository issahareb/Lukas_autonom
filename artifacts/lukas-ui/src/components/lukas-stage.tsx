// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import "./lukas-stage.css";
import { LukasAvatar, type LukasMood } from "@/components/lukas-avatar";
import type { Expression } from "@/lib/expression";

/**
 * Lukas in close-up. "full" fills the window, "side" moves him next to a form
 * (on phones above it). The change between both is one camera move in CSS.
 */
export function LukasStage({ place, mood = "idle", expression = "happy" }: { place: "full" | "side"; mood?: LukasMood; expression?: Expression }) {
  return (
    <div className="auftritt" data-ort={place} data-stimmung={mood} aria-hidden="true">
      <div className="auftritt-licht" />
      <div className="auftritt-lukas">
        <i /><i /><i />
        <span className="auftritt-schatten" />
        <LukasAvatar close mood={mood} expression={expression} />
      </div>
    </div>
  );
}

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import "./accent-setting.css";
import { useEffect, useRef, useState } from "react";
import { Check, Palette } from "lucide-react";
import { LukasAvatar } from "@/components/lukas-avatar";
import { Error as ErrorValue } from "@/components/page";
import { applyAccent, ICE, LIME, savedAccent } from "@/lib/accent";
import { apiMessage } from "@/lib/api-message";
import { useT } from "@/lib/i18n";
import { api } from "@/lib/lukas-api";

/** The app offers the same ones (Home/ColourPage.swift). */
const COLOURS = [[LIME, "Lime"], [ICE, "Ice blue"], ["#a8e6c3", "Mint"], ["#ffd27a", "Honey"], ["#ff9e8a", "Coral"], ["#ffb0d0", "Rose"], ["#cdb4ff", "Lilac"], ["#f2f2ee", "White"]] as const;

/** The colour of his eyes and his light. It shows at once and is saved when the hand rests. */
export function AccentSetting() {
  const t = useT();
  const [colour, setColour] = useState(savedAccent);
  const [error, setError] = useState<string | null>(null);
  const kept = useRef(colour);
  const wait = useRef<ReturnType<typeof setTimeout>>(undefined);
  const unsaved = useRef<string | null>(null);

  const save = async (hex: string) => {
    unsaved.current = null;
    try { await api("/lukas/betrieb", { method: "PUT", body: { farbe: hex } }); kept.current = hex; }
    catch (e) {
      // A newer choice is already on its way.
      if (unsaved.current) return;
      applyAccent(kept.current); setColour(kept.current);
      setError(e instanceof Error ? apiMessage(e.message, t) : t("Saving failed"));
    }
  };
  const choose = (hex: string, rest = 0) => {
    applyAccent(hex); setColour(hex); setError(null);
    unsaved.current = hex;
    clearTimeout(wait.current);
    wait.current = setTimeout(() => void save(hex), rest);
  };
  // Whoever leaves the page while the hand still rests keeps the choice.
  useEffect(() => () => { clearTimeout(wait.current); if (unsaved.current) void save(unsaved.current); }, []);

  const own = !COLOURS.some(([hex]) => hex === colour);
  return (
    <div className="farbwahl">
      <span className="farbwahl-buehne"><LukasAvatar close expression="happy" /></span>
      <div className="min-w-0">
        <p className="font-semibold" id="farbwahl-titel">{t("Lukas’ colour")}</p>
        <p className="text-sm text-muted-foreground">{t("His face, his light and the accents take it on, here and in the iPhone app. Very dark colours are lightened so that his eyes stay visible.")}</p>
        <div className="farbwahl-reihe" role="group" aria-labelledby="farbwahl-titel">
          {COLOURS.map(([hex, name]) => (
            <button key={hex} type="button" aria-label={t(name)} title={t(name)} aria-pressed={hex === colour} data-an={hex === colour || undefined} onClick={() => choose(hex)}>
              <span className="farbwahl-punkt" style={{ background: hex }}>{hex === colour && <Check size={15} strokeWidth={3} aria-hidden="true" />}</span>
            </button>
          ))}
          <label className="farbwahl-eigene" title={t("Your own colour")} data-an={own || undefined}>
            <span className="farbwahl-punkt" style={own ? { background: colour } : undefined}>{own ? <Check size={15} strokeWidth={3} aria-hidden="true" /> : <Palette size={15} aria-hidden="true" />}</span>
            <input type="color" value={colour} aria-label={t("Your own colour")} onChange={(e) => choose(e.target.value, 500)} />
          </label>
        </div>
        {error && <div className="mt-3"><ErrorValue text={error} /></div>}
      </div>
    </div>
  );
}

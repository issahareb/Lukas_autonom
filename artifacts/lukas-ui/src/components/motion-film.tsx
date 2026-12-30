// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { CutButton } from "@/components/video-editor";
import { Clapperboard, Download } from "lucide-react";
import { useLanguage } from "@/lib/i18n";

export type FilmOrigin = { by: "lukas"; kind: "motion-video"; script: string; film: string; cut: string; source: string; seconds: number; cuts?: number[]; format?: "9:16"|"16:9"|"1:1" };

/** Only a complete credit is shown. A film without one stays an ordinary file. */
export function filmOrigin(value: unknown): FilmOrigin | null {
  const o = value as FilmOrigin | null;
  return o && typeof o === "object" && o.kind === "motion-video" && [o.script, o.film, o.cut, o.source].every((x) => typeof x === "string" && x) && Number.isFinite(o.seconds) ? o : null;
}

/** A motion video Lukas made, playable in the chat, with the visible credit below it. */
export function MotionFilm({ url, filename, origin }: { url: string; filename: string; origin: FilmOrigin }) {
  const { t } = useLanguage();
  return (
    <figure className="motion-film">
      <video src={url} controls playsInline preload="metadata" aria-label={t("Motion video about {source}", { source: origin.source })} />
      <figcaption>
        <Clapperboard size={16} aria-hidden="true" />
        <span>
          <strong>{t("Script, animation and cut: L.U.K.A.S.")}</strong>
          <small>{t("Made by AI with {model}", { model: origin.film })} · {origin.source} · {Math.round(origin.seconds)} s</small>
        </span>
        <CutButton film={{url,name:filename,origin}} />
        <a href={url} download={filename} aria-label={t("Download video")} title={t("Download video")}><Download size={17} aria-hidden="true" /></a>
      </figcaption>
    </figure>
  );
}

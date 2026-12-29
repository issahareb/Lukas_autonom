// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useRef, useState } from "react";
import { BookmarkCheck, BookmarkX } from "lucide-react";
import type { CorrectionMode, ReplyCorrection } from "@workspace/api-client-react";
import { useT } from "@/lib/i18n";
import { api } from "@/lib/lukas-api";
import "./learned-note.css";

/** What the server stored from the operator's own words. Anything else is ignored. */
export function learnedFrom(value: unknown): ReplyCorrection | null {
  const row = value as Partial<ReplyCorrection> | null;
  return row && Number.isSafeInteger(row.id) && typeof row.note === "string" && row.note &&
    (row.mode === "recent" || row.mode === "topic" || row.mode === "paused") && Number.isSafeInteger(row.revision)
    ? row as ReplyCorrection : null;
}

/** Shows under the message what Lukas took from it. One tap narrows it or takes it back. */
export function LearnedNote({ row, onChange }: { row: ReplyCorrection; onChange: (row: ReplyCorrection) => void }) {
  const t = useT();
  const busy = useRef(false);
  const [failed, setFailed] = useState(false);
  async function change(mode: CorrectionMode) {
    if (busy.current) return;
    busy.current = true;
    setFailed(false);
    try {
      const updated = learnedFrom(await api<unknown>(`/lukas/reply-corrections/${row.id}`, { method: "PATCH", body: { mode, revision: row.revision } }));
      if (updated?.id === row.id && updated.mode === mode) onChange(updated); else setFailed(true);
    } catch { setFailed(true); }
    finally { busy.current = false; }
  }
  const off = row.mode === "paused";
  return (
    <div className="gemerkt" data-aus={off || undefined}>
      <span className="gemerkt-wort" role="status">
        {off ? <BookmarkX aria-hidden="true" /> : <BookmarkCheck aria-hidden="true" />}
        {off ? t("Nicht gemerkt") : row.mode === "topic" ? t("Für dieses Thema gemerkt") : t("Für alle Antworten gemerkt")}
      </span>
      <span className="gemerkt-wahl">{off ? <button type="button" onClick={() => void change("recent")}>{t("Doch merken")}</button> : <>
        <button type="button" onClick={() => void change(row.mode === "topic" ? "recent" : "topic")}>{row.mode === "topic" ? t("Für alle Antworten") : t("Nur bei diesem Thema")}</button>
        <button type="button" onClick={() => void change("paused")}>{t("Nicht merken")}</button>
      </>}</span>
      {failed && <span role="alert" className="gemerkt-fehler">{t("Das hat nicht geklappt. Du findest es unter Gedächtnis, Deine Korrekturen.")}</span>}
    </div>
  );
}

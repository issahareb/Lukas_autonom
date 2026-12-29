// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, MessageSquareText } from "lucide-react";
import type { CorrectionMode, ListReplyCorrections200, ReplyCorrection } from "@workspace/api-client-react";
import { useLanguage } from "@/lib/i18n";
import { api } from "@/lib/lukas-api";

const endpoint = "/lukas/reply-corrections";

function isCorrection(value: unknown): value is ReplyCorrection {
  if (!value || typeof value !== "object") return false;
  const row = value as Partial<ReplyCorrection>;
  return typeof row.id === "number" && Number.isSafeInteger(row.id) && row.id > 0 &&
    typeof row.note === "string" && row.note.length <= 300 && row.note.trim() !== "" &&
    (row.mode === "recent" || row.mode === "topic" || row.mode === "paused") &&
    typeof row.revision === "number" && Number.isSafeInteger(row.revision) && row.revision >= 0 &&
    typeof row.createdAt === "string" && Number.isFinite(Date.parse(row.createdAt));
}

function isList(value: unknown): value is ListReplyCorrections200 {
  const page = value as Partial<ListReplyCorrections200> | null;
  const rows = page?.corrections;
  return Array.isArray(rows) && rows.length <= 96 && rows.every(isCorrection) &&
    new Set(rows.map(item => item.id)).size === rows.length && typeof page?.more === "boolean";
}

export function ReplyCorrections() {
  const { t, sprache: language } = useLanguage();
  const panel = useId();
  const [open, setOpen] = useState(false);
  return (
    <section className="mb-4 rounded-2xl border bg-card text-card-foreground">
      <button type="button" aria-expanded={open} aria-controls={panel}
        className="flex min-h-12 w-full items-center gap-3 rounded-2xl px-4 py-3 text-left text-sm font-medium"
        onClick={() => setOpen(!open)}>
        <MessageSquareText size={18} aria-hidden="true" />
        <span className="flex-1">{t("Your corrections")}</span>
        <ChevronDown size={18} aria-hidden="true" className={open ? "rotate-180" : ""} />
      </button>
      <div id={panel} hidden={!open}>
        {open && <CorrectionList locale={language === "de" ? "de-DE" : "en-US"} />}
      </div>
    </section>
  );
}

function CorrectionList({ locale }: { locale: string }) {
  const { t } = useLanguage();
  const [page, setPage] = useState<ListReplyCorrections200>();
  const [generation, setGeneration] = useState(0);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState<number>();
  const [saved, setSaved] = useState<number>();
  const changing = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    api<unknown>(endpoint, { signal }).then(data => {
      if (signal.aborted) return;
      if (isList(data)) setPage(data);
      else setFailed(true);
    }).catch(() => { if (!signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [generation]);

  function reload() {
    setFailed(false);
    setSaved(undefined);
    setPage(undefined);
    setGeneration(current => current + 1);
  }

  async function change(row: ReplyCorrection, mode: CorrectionMode) {
    if (changing.current || failed || row.mode === mode) return;
    changing.current = true;
    setSaving(row.id);
    setSaved(undefined);
    try {
      const updated = await api<unknown>(`${endpoint}/${row.id}`, {
        method: "PATCH", body: { mode, revision: row.revision },
      });
      if (!isCorrection(updated) || updated.id !== row.id || updated.mode !== mode ||
          updated.note !== row.note || updated.revision !== row.revision + 1 ||
          updated.createdAt !== row.createdAt) {
        setFailed(true);
        return;
      }
      setPage(current => current && ({
        ...current, corrections: current.corrections.map(old => old.id === row.id ? updated : old),
      }));
      setSaved(row.id);
    } catch {
      setFailed(true);
    } finally {
      changing.current = false;
      setSaving(undefined);
    }
  }

  return (
    <div className="border-t px-4 pb-2 text-sm">
      <p className="pt-3 leading-relaxed text-muted-foreground">
        {t("Notes on replies and corrections typed in the chat can guide future answers for 60 days. Topic matching uses words in the note. Pausing a note keeps the original rating.")}
      </p>
      {failed && <div role="alert" className="my-3 space-y-2">
        <p>{t("Could not confirm your correction settings. Reload before trying again.")}</p>
        <button type="button" className="min-h-11 rounded-full bg-muted px-4" onClick={reload}>{t("Reload corrections")}</button>
      </div>}
      {!page && !failed && <p role="status" className="py-3">{t("Loading…")}</p>}
      {page?.corrections.length === 0 && <p className="py-3">{t("No current corrections from chat.")}</p>}
      {page?.more && <p className="py-2">{t("Only the latest 96 corrections are eligible.")}</p>}
      <ul className="divide-y">
        {page?.corrections.map(row => (
          <li key={row.id} className="py-4">
            <time className="block text-xs text-muted-foreground" dateTime={row.createdAt}>
              {new Date(row.createdAt).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" })}
            </time>
            <p className="mt-1 leading-relaxed [overflow-wrap:anywhere]" dir="auto">{row.note}</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <select aria-label={t("Use correction {id}", {id:row.id})} value={row.mode}
                disabled={failed || saving !== undefined}
                onChange={event => void change(row, event.target.value as CorrectionMode)}
                className="min-h-11 max-w-full rounded-xl border bg-background px-3 text-base disabled:opacity-65">
                <option value="recent">{t("General guidance")}</option>
                <option value="topic">{t("Only for matching topics")}</option>
                <option value="paused">{t("Paused")}</option>
              </select>
              <span role="status" className="text-xs text-muted-foreground">
                {saved === row.id ? t("Correction setting saved.") : saving === row.id ? t("Saving setting…") : ""}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

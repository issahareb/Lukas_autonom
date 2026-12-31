// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import "./waiting-messages.css";
import { CornerDownRight, Loader2, Pencil, X } from "lucide-react";
import type { Waiting } from "@/lib/message-queue";
import { useT } from "@/lib/i18n";

/** What was written while Lukas works, right above the message bar. */
export function WaitingMessages({ list, working, onNow, onEdit, onRemove }: {
  list: Waiting[]; working: boolean;
  onNow: (item: Waiting) => void; onEdit: (item: Waiting) => void; onRemove: (item: Waiting) => void;
}) {
  const t = useT();
  const shown = list.filter(item => item.state !== "sending");
  if (!shown.length) return null;
  return (
    <ul className="wartend" aria-label={t("Waiting messages")}>
      {shown.map(item => {
        const adding = item.state === "adding";
        return (
          <li key={item.key} data-state={item.state}>
            {adding ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <CornerDownRight size={16} aria-hidden="true" />}
            <span>{item.text}</span>
            {adding ? <small role="status">{t("Lukas reads it after this step")}</small> : <>
              {/* A command is a message of its own. It cannot join a running answer. */}
              {!(working && item.text.startsWith("/")) && <button type="button" className="wartend-jetzt" onClick={() => onNow(item)}>{t("Send now")}</button>}
              <button type="button" onClick={() => onEdit(item)} aria-label={t("Edit waiting message")} title={t("Edit waiting message")}><Pencil size={15} aria-hidden="true" /></button>
              <button type="button" onClick={() => onRemove(item)} aria-label={t("Remove waiting message")} title={t("Remove waiting message")}><X size={16} aria-hidden="true" /></button>
            </>}
          </li>
        );
      })}
    </ul>
  );
}

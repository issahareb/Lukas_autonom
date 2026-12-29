// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import "./conversation-list.css";
import { Fragment, useState } from "react";
import { Trash2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { getListAnthropicConversationsQueryKey, useDeleteAnthropicConversation, useListAnthropicConversations } from "@workspace/api-client-react";
import { lastChat, rememberChat, saveDraft } from "@/lib/chat-draft";
import { chatPeriod } from "@/lib/chat-time";
import { useLanguage } from "@/lib/i18n";

/** Newest first. A search narrows by title. */
export function useConversations(search = "") {
  const { locale } = useLanguage();
  const { data, isLoading } = useListAnthropicConversations();
  const all = Array.isArray(data) ? data : [];
  const wanted = search.trim().toLocaleLowerCase(locale);
  const shown = all.filter(c => c.title.toLocaleLowerCase(locale).includes(wanted))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return { all, shown, isLoading };
}

/** One line per conversation, grouped by time. The same list in the sidebar and on the phone. */
export function ConversationList({ activeId, busy, search = "", onSelect }: {
  activeId: number | null; busy: boolean; search?: string; onSelect: (id: number | null) => void;
}) {
  const { t } = useLanguage();
  const qc = useQueryClient();
  const { all, shown, isLoading } = useConversations(search);
  const remove = useDeleteAnthropicConversation();
  const [failed, setFailed] = useState(false);
  const drop = async (id: number) => {
    setFailed(false);
    try { await remove.mutateAsync({ id }); } catch { setFailed(true); return; }
    if (activeId === id) onSelect(null);
    else if (lastChat() === id) rememberChat(null);
    saveDraft(id, "");
    void qc.invalidateQueries({ queryKey: getListAnthropicConversationsQueryKey() });
  };
  return <div className="chat-conversation-list">
    {failed && <p className="chat-list-status" role="alert">{t("Could not delete the conversation. Please try again.")}</p>}
    {isLoading && <p className="chat-list-status" role="status">{t("Loading conversations …")}</p>}
    {shown.map((c, index) => {
      const period = chatPeriod(c.createdAt);
      return <Fragment key={c.id}>
        {(index === 0 || period !== chatPeriod(shown[index - 1].createdAt)) && <h3 className="chat-list-day">{period}</h3>}
        <div className={"chat-conversation-item " + (activeId === c.id ? "is-selected" : "")}>
          <button type="button" disabled={busy} onClick={() => onSelect(c.id)} className="chat-conversation-select" title={c.title} aria-current={activeId === c.id ? "true" : undefined}>
            <span>{c.title}</span>
          </button>
          <button type="button" onClick={() => void drop(c.id)} className="chat-conversation-delete" aria-label={t("Delete {v1}", { v1: c.title })}>
            <Trash2 size={15} aria-hidden="true" />
          </button>
        </div>
      </Fragment>;
    })}
    {!isLoading && all.length === 0 && <p className="chat-list-status">{t("Your conversations will appear here.")}</p>}
    {all.length > 0 && shown.length === 0 && <p className="chat-list-status">{t("No conversations matching “{query}”.", { query: search })}</p>}
  </div>;
}

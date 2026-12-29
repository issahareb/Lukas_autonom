// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import "./prompt-suggestions.css";
import { useState, type ReactNode } from "react";
import { Shuffle } from "lucide-react";
import { useLocation } from "wouter";
import { usePromptSuggestions, type Suggestion } from "@/hooks/use-prompt-suggestions";
import { openChat } from "@/lib/chat-bridge";
import { readDraft, saveDraft } from "@/lib/chat-draft";
import { useT } from "@/lib/i18n";

const ROWS = 3;

/** Three lines below the input field. A click only fills the field or opens the conversation; nothing is sent. */
export function PromptSuggestions({ onFill, hidden = false, children }: {
  onFill: (prompt: string) => void;
  hidden?: boolean;
  children?: ReactNode;
}) {
  const t = useT();
  const [, navigate] = useLocation();
  const { ready, items } = usePromptSuggestions();
  const [page, setPage] = useState(0);
  const pages = Math.ceil(items.length / ROWS);
  const from = (page % pages) * ROWS;
  const pick = ({ prompt, conversationId }: Suggestion) => {
    if (!conversationId) { onFill(prompt); return; }
    // A draft that is already there is worth more than the suggestion.
    if (prompt && !readDraft(conversationId)) saveDraft(conversationId, prompt);
    openChat(conversationId, navigate);
  };
  // Hidden it keeps its place, so the input field does not jump while typing.
  return <div className="ideen" style={hidden ? { visibility: "hidden" } : undefined}>
    <ul key={from} aria-label={t("Vorschläge")}>
      {ready && items.slice(from, from + ROWS).map(item => <li key={item.key}>
        <button type="button" onClick={() => pick(item)}><item.icon size={18} aria-hidden="true" /><span>{item.label}</span></button>
      </li>)}
    </ul>
    <div className="ideen-fuss">
      {children}
      {pages > 1 && <button type="button" className="ideen-andere" onClick={() => setPage(page + 1)}><Shuffle size={16} aria-hidden="true" /><span>{t("Andere Vorschläge")}</span></button>}
    </div>
  </div>;
}

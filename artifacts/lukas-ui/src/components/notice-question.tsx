// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import "./notice-question.css";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { ArrowUp, Inbox, MessageCircleQuestion, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { queueChat, type NoticeLink } from "@/lib/chat-draft";
import { useT } from "@/lib/i18n";

/** Says which notice a message asks about: above the sent message and in the message bar. */
export function NoticeQuote({ betreff: subject, onRemove }: { betreff?: string | null; onRemove?: () => void }) {
  const t = useT();
  const content = <>
    <Inbox size={18} aria-hidden="true" />
    <span><small>{t("Question about")}</small><strong>{subject ?? t("a notification that no longer exists")}</strong></span>
  </>;
  return onRemove
    ? <div className="meldung-bezug">{content}<button type="button" onClick={onRemove} aria-label={t("Ask without this notification")} title={t("Ask without this notification")}><X size={17} aria-hidden="true" /></button></div>
    : <Link href="/meldungen" className="meldung-bezug">{content}</Link>;
}

/**
 * A question is not a reply: a reply settles the notice, a question opens a conversation in which
 * Lukas already knows the notice, and leaves it open.
 */
export function NoticeQuestion({ notice, report = false }: { notice: NoticeLink; report?: boolean }) {
  const t = useT();
  const [, navigate] = useLocation();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (open) field.current?.focus({ preventScroll: true }); }, [open]);
  const ask = (question: string) => {
    if (!question.trim()) return;
    queueChat(question.trim(), "send", notice);
    navigate("/chat");
  };
  const suggestions = [t("Explain this in simple words."), report ? t("What of this matters?") : t("Can you solve this yourself?"), t("What should I do now?")];
  return (
    <div className="rueckfrage">
      <Button type="button" size="sm" variant="outline" className="rueckfrage-knopf" aria-expanded={open} onClick={() => setOpen(value => !value)}>
        <MessageCircleQuestion aria-hidden="true" />{t("Ask about this")}
      </Button>
      {open && <div className="rueckfrage-feld">
        <div className="rueckfrage-vorschlaege">
          {suggestions.map(question => <button key={question} type="button" onClick={() => ask(question)}>{question}</button>)}
        </div>
        <form className="rueckfrage-eigene" onSubmit={e => { e.preventDefault(); ask(text); }}>
          <textarea ref={field} rows={1} value={text} onChange={e => setText(e.target.value)} placeholder={t("Your question …")} aria-label={t("Question about {v1}", { v1: notice.betreff })}
            onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); ask(text); } }} />
          <Button type="submit" size="icon" disabled={!text.trim()} aria-label={t("Send question")}><ArrowUp aria-hidden="true" /></Button>
        </form>
        <p>{t("Opens a conversation. Lukas already knows this notification, and it stays as it is.")}</p>
      </div>}
    </div>
  );
}

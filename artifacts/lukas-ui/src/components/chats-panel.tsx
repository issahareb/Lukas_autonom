// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import "./chats-panel.css";
import { useState } from "react";
import { LogOut, Moon, PanelRight, Search, Settings2, SquarePen, Sun, X } from "lucide-react";
import * as Dialog from "@radix-ui/react-dialog";
import { Link } from "wouter";
import { ConversationList, useConversations } from "@/components/conversation-list";
import { useT } from "@/lib/i18n";

/** Opens the conversations. A dot says that an answer waits, a pulse that Lukas works somewhere else. */
export function ChatsButton({ activeId, onOpen, className = "app-menu-toggle" }: { activeId: number | null; onOpen: () => void; className?: string }) {
  const t = useT();
  const { all } = useConversations();
  const others = all.filter(c => c.id !== activeId);
  const news = others.filter(c => c.unread).length, works = others.some(c => c.running);
  return <button type="button" className={className + " chats-knopf"} aria-label={t("Conversations")} aria-haspopup="dialog" onClick={onOpen}
    aria-description={news ? t("{n} new answers", { n: news }) : works ? t("Lukas is working") : undefined}>
    <PanelRight size={21} aria-hidden="true" />
    {(news > 0 || works) && <i className={news ? "chat-neu" : "chat-puls"} aria-hidden="true" />}
  </button>;
}

/** Everything around the conversations on a phone: search, a new one, the list, the settings. */
export function ChatsPanel({ open, onOpenChange, onClosed, activeId, busy, onSelect, person, status, dark, onTheme, onLogout }: {
  open: boolean; onOpenChange: (open: boolean) => void; onClosed: (event: Event) => void;
  activeId: number | null; busy: boolean; onSelect: (id: number | null) => void;
  person: string; status: string; dark: boolean; onTheme: (event: React.MouseEvent) => void; onLogout: () => void;
}) {
  const t = useT();
  const [search, setSearch] = useState("");
  const choose = (id: number | null) => { setSearch(""); onSelect(id); onOpenChange(false); };
  return <Dialog.Root open={open} onOpenChange={next => { setSearch(""); onOpenChange(next); }}>
    {open && <Dialog.Portal>
      <Dialog.Overlay className="app-sheet-overlay" />
      <Dialog.Content className="app-sheet chats-blatt" aria-describedby={undefined} tabIndex={-1} onOpenAutoFocus={event => { event.preventDefault(); (event.currentTarget as HTMLElement).focus(); }} onCloseAutoFocus={onClosed}>
        <Dialog.Title className="sr-only">{t("Conversations")}</Dialog.Title>
        <div className="chats-kopf">
          <label className="chats-suche">
            <Search size={17} aria-hidden="true" />
            <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder={t("Search")} aria-label={t("Search conversations")} />
          </label>
          <button type="button" className="chats-neu" disabled={busy} onClick={() => choose(null)} aria-label={t("New chat")}><SquarePen size={19} aria-hidden="true" /></button>
          <Dialog.Close className="chats-zu" aria-label={t("Close")}><X size={20} aria-hidden="true" /></Dialog.Close>
        </div>
        <ConversationList activeId={activeId} busy={busy} search={search} onSelect={choose} />
        <div className="chats-fuss">
          <Link href="/einstellungen" className="chats-person" onClick={() => onOpenChange(false)}>
            <i aria-hidden="true">{(person || "L")[0].toLocaleUpperCase()}</i>
            <span><strong>{person || "Lukas"}</strong><small>{status}</small></span>
            <Settings2 size={18} aria-hidden="true" /><span className="sr-only">{t("Settings")}</span>
          </Link>
          <button type="button" onClick={onTheme} aria-label={dark ? t("Light theme") : t("Dark theme")}>{dark ? <Sun size={18} /> : <Moon size={18} />}</button>
          <button type="button" onClick={onLogout} aria-label={t("Sign out")}><LogOut size={18} /></button>
        </div>
      </Dialog.Content>
    </Dialog.Portal>}
  </Dialog.Root>;
}

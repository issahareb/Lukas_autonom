// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useT } from "@/lib/i18n";
import { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Command } from "cmdk";
import { useLocation } from "wouter";
import { useTheme } from "next-themes";
import { CornerDownLeft, LogOut, MessageSquare, MessageSquarePlus, Moon, Search, Sparkles, Sun, SunMoon } from "lucide-react";
import { navigation, navigationGroups } from "@/lib/navigation";
import { openChat, startChat, useOpenChat } from "@/lib/chat-bridge";
import { useIsMobile } from "@/hooks/use-mobile";
import { useConversations } from "@/components/conversation-list";

/*
 * Jump, search, act — without taking your hand off your keyboard. What doesn't fit a page becomes a
 * question for Lukas.
 */
export function CommandPalette({ offen: pending, setOffen: setPending, abmelden: logout }: { offen: boolean; setOffen: (v: boolean) => void; abmelden: () => void }) {
  const t = useT();
  const [, navigate] = useLocation();
  const { theme, setTheme } = useTheme();
  const [search, setSearch] = useState("");
  const chat = useOpenChat();
  const mobile = useIsMobile();
  const { shown: conversations } = useConversations(search);

  useEffect(() => {
    const taste = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPending(!pending);
      }
    };
    window.addEventListener("keydown", taste);
    return () => window.removeEventListener("keydown", taste);
  }, [pending, setPending]);

  useEffect(() => { if (!pending) setSearch(""); }, [pending]);

  const go = (path: string) => { setPending(false); navigate(path); };
  const questions = () => {
    const questionValue = search.trim();
    if (!questionValue) return;
    setPending(false);
    startChat(questionValue, "send", navigate);
  };

  return <Dialog.Root open={pending} onOpenChange={setPending}>
    <Dialog.Portal>
      <Dialog.Overlay className="palette-schleier" />
      <Dialog.Content className="palette" aria-describedby={undefined}>
        <Dialog.Title className="sr-only">{t("Commands and sections")}</Dialog.Title>
        <Command label={t("Commands and sections")} loop>
          <div className="palette-eingabe">
            <Search size={18} aria-hidden="true" />
            <Command.Input value={search} onValueChange={setSearch} placeholder={t("Go to a page or ask Lukas …")} aria-label={t("Search commands")} />
            <kbd>esc</kbd>
          </div>
          <Command.List className="palette-liste">
            <Command.Empty className="palette-leer">{t("No results. Press ↵ to ask Lukas.")}</Command.Empty>
            {search.trim().length > 1 && <Command.Group heading="Lukas">
              <Command.Item value={`frage ${search}`} disabled={chat?.busy} onSelect={questions} forceMount>
                <Sparkles size={17} aria-hidden="true" /><span>{t("Ask Lukas “{question}”", { question: search.trim() })}</span><CornerDownLeft size={14} className="palette-hinweis" aria-hidden="true" />
              </Command.Item>
            </Command.Group>}
            {conversations.length > 0 && <Command.Group heading={t("Conversations")}>
              {conversations.slice(0, search.trim() ? 8 : 4).map(c => <Command.Item key={c.id} value={`${c.title} ${c.id}`} disabled={chat?.busy} onSelect={() => { setPending(false); openChat(c.id, navigate); }}>
                <MessageSquare size={17} aria-hidden="true" /><span>{c.title}</span>
              </Command.Item>)}
            </Command.Group>}
            {navigationGroups.map(groupValue => <Command.Group key={groupValue} heading={t(groupValue)}>
              {navigation.filter(n => n.group === groupValue).map(n => <Command.Item key={n.href} value={`${t(n.label)} ${t(groupValue)}`} onSelect={() => go(n.href)}>
                <n.icon size={17} aria-hidden="true" /><span>{t(n.label)}</span>
              </Command.Item>)}
            </Command.Group>)}
            <Command.Group heading={t("Actions")}>
              <Command.Item value="neues gespräch new conversation chat" disabled={chat?.busy} onSelect={() => { setPending(false); if (mobile) startChat("", "draft", navigate); else openChat(null, navigate); }}>
                <MessageSquarePlus size={17} aria-hidden="true" /><span>{t("New conversation")}</span>
              </Command.Item>
              <Command.Item value="design hell dunkel system theme light dark" onSelect={() => setTheme(theme === "dark" ? "light" : theme === "light" ? "system" : "dark")}>
                {theme === "dark" ? <Moon size={17} /> : theme === "light" ? <Sun size={17} /> : <SunMoon size={17} />}
                <span>{t("Theme")} {theme === "dark" ? t("Dark") : theme === "light" ? t("Light") : t("system")}</span>
                <span className="palette-hinweis">{t("switch")}</span>
              </Command.Item>
              <Command.Item value="abmelden logout sign out" onSelect={logout}>
                <LogOut size={17} aria-hidden="true" /><span>{t("Sign out")}</span>
              </Command.Item>
            </Command.Group>
          </Command.List>
        </Command>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

// Preserve the existing module API for consumers.
export { CommandPalette as Befehlspalette };

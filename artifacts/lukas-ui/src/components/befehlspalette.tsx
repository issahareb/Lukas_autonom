// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useT } from "@/lib/i18n";
import { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Command } from "cmdk";
import { useLocation } from "wouter";
import { useTheme } from "next-themes";
import { CornerDownLeft, LogOut, MessageSquarePlus, Moon, Search, Sparkles, Sun, SunMoon } from "lucide-react";
import { navigation, navigationGroups } from "@/lib/navigation";
import { queueChat } from "@/lib/chat-draft";

/*
 * ⌘K. Springen, suchen, handeln — ohne die Hand von der Tastatur zu nehmen.
 * Was nicht zu einer Seite passt, wird zur Frage an Lukas.
 */
export function Befehlspalette({ offen, setOffen, abmelden }: { offen: boolean; setOffen: (v: boolean) => void; abmelden: () => void }) {
  const t = useT();
  const [, navigate] = useLocation();
  const { theme, setTheme } = useTheme();
  const [suche, setSuche] = useState("");

  useEffect(() => {
    const taste = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOffen(!offen);
      }
    };
    window.addEventListener("keydown", taste);
    return () => window.removeEventListener("keydown", taste);
  }, [offen, setOffen]);

  useEffect(() => { if (!offen) setSuche(""); }, [offen]);

  const geh = (pfad: string) => { setOffen(false); navigate(pfad); };
  const fragen = () => {
    const frage = suche.trim();
    if (!frage) return;
    queueChat(frage, "send");
    geh("/chat");
  };

  return <Dialog.Root open={offen} onOpenChange={setOffen}>
    <Dialog.Portal>
      <Dialog.Overlay className="palette-schleier" />
      <Dialog.Content className="palette" aria-describedby={undefined}>
        <Dialog.Title className="sr-only">{t("Befehle und Bereiche")}</Dialog.Title>
        <Command label={t("Befehle und Bereiche")} loop>
          <div className="palette-eingabe">
            <Search size={18} aria-hidden="true" />
            <Command.Input value={suche} onValueChange={setSuche} placeholder={t("Wohin – oder frag Lukas …")} aria-label={t("Befehle durchsuchen")} />
            <kbd>esc</kbd>
          </div>
          <Command.List className="palette-liste">
            <Command.Empty className="palette-leer">{t("Nichts gefunden. Mit ↵ fragst du Lukas.")}</Command.Empty>
            {suche.trim().length > 1 && <Command.Group heading="Lukas">
              <Command.Item value={`frage ${suche}`} onSelect={fragen} forceMount>
                <Sparkles size={17} aria-hidden="true" /><span>{t("Lukas fragen: „{question}“", { question: suche.trim() })}</span><CornerDownLeft size={14} className="palette-hinweis" aria-hidden="true" />
              </Command.Item>
            </Command.Group>}
            {navigationGroups.map(gruppe => <Command.Group key={gruppe} heading={t(gruppe)}>
              {navigation.filter(n => n.group === gruppe).map(n => <Command.Item key={n.href} value={`${t(n.label)} ${t(gruppe)}`} onSelect={() => geh(n.href)}>
                <n.icon size={17} aria-hidden="true" /><span>{t(n.label)}</span>
              </Command.Item>)}
            </Command.Group>)}
            <Command.Group heading={t("Aktionen")}>
              <Command.Item value="neues gespräch new conversation chat" onSelect={() => { queueChat("", "draft"); geh("/chat"); }}>
                <MessageSquarePlus size={17} aria-hidden="true" /><span>{t("Neues Gespräch")}</span>
              </Command.Item>
              <Command.Item value="design hell dunkel system theme light dark" onSelect={() => setTheme(theme === "dark" ? "light" : theme === "light" ? "system" : "dark")}>
                {theme === "dark" ? <Moon size={17} /> : theme === "light" ? <Sun size={17} /> : <SunMoon size={17} />}
                <span>{t("Design:")} {theme === "dark" ? t("Dunkel") : theme === "light" ? t("Hell") : t("wie das System")}</span>
                <span className="palette-hinweis">{t("wechseln")}</span>
              </Command.Item>
              <Command.Item value="abmelden logout sign out" onSelect={abmelden}>
                <LogOut size={17} aria-hidden="true" /><span>{t("Abmelden")}</span>
              </Command.Item>
            </Command.Group>
          </Command.List>
        </Command>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

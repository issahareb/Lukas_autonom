// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useT } from "@/lib/i18n";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import * as Dialog from "@radix-ui/react-dialog";
import { useTheme } from "next-themes";
import { useHealthCheck } from "@workspace/api-client-react";
import { ErrorBoundary } from "@/components/error-boundary";
import { LukasAvatar, type LukasMood } from "@/components/lukas-avatar";
import { CommandPalette } from "@/components/command-palette";
import { Command as CommandKey, LogOut, X, Search, Moon, Sun, SquarePen } from "lucide-react";
import { areas, areaFor, navigation, pageFor, tools } from "@/lib/navigation";
import { useLukasState } from "@/lib/lukas-state";
import { handChatToApp, inApp, openChat, useOpenChat } from "@/lib/chat-bridge";
import { lastChat } from "@/lib/chat-draft";
import { ChatsButton, ChatsPanel } from "@/components/chats-panel";
import { ConversationList } from "@/components/conversation-list";
import { TabBar } from "@/components/tab-bar";
import { useSetup } from "@/components/setup-gate";
import { useIsMobile } from "@/hooks/use-mobile";
import { switchToDesign } from "@/lib/transition";
import { pendingTotal, usePending, usePendingQuery } from "@/hooks/use-pending";
import { AppNavigationContext } from "./app-navigation";
import "./app-shell.css";
import "./workspace.css";

const STATE_TEXT: Record<LukasMood, string> = {
  idle: "Bereit",
  thinking: "Denkt nach …",
  listening: "Hört zu",
  speaking: "Spricht",
};

/** The L.U.K.A.S. avatar reflects the current activity. */
function LukasHeader({ online, offen: pending }: { online: boolean; offen: number }) {
  const t = useT();
  const mood = useLukasState();
  const attention = mood === "idle" && pending > 0;
  const text = !online ? t("Disconnected") : t(STATE_TEXT[mood]);
  return <Link href="/" className="lukas-kopf" data-mood={mood} data-aufmerksam={attention || undefined}>
    <LukasAvatar mood={mood} expression={attention ? "curious" : mood === "thinking" ? "curious" : "happy"} />
    <span className="lukas-kopf-text">
      <strong>Lukas</strong>
      <small aria-live="polite">{text}</small>
    </span>
  </Link>;
}

export function Layout({ children }: { children: React.ReactNode }) {
  const t = useT();
  const [location, navigate] = useLocation();
  const mobile = useIsMobile();
  const chat = useOpenChat();
  const person = useSetup().stand?.profil?.name?.trim() ?? "";
  const { data: health, isError: healthError } = useHealthCheck();
  const { resolvedTheme, setTheme } = useTheme();
  usePendingQuery();
  const pendingValue = usePending();
  const pending = pendingTotal(pendingValue);
  const [more, setMore] = useState(false);
  const [chats, setChats] = useState(false);
  const [palette, setPalette] = useState(false);
  const [search, setSearch] = useState("");
  const menuOpener = useRef<HTMLElement | null>(null);
  const opening = (show: (open: boolean) => void) => () => {
    menuOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    show(true);
  };
  const openTools = opening(setMore), openChats = opening(setChats);
  const giveFocusBack = (event: Event) => {
    event.preventDefault();
    if (menuOpener.current?.isConnected) menuOpener.current.focus();
    else shell.current?.querySelector<HTMLElement>(".app-tabbar button, .chats-knopf")?.focus();
  };
  const shell = useRef<HTMLDivElement>(null),
    scroll = useRef<HTMLDivElement>(null);
  const current = pageFor(location);
  const area = areaFor(location);
  const title = current ? t(current.label) : "Lukas";
  const wanted = search.trim().toLowerCase();
  const shown = wanted ? navigation.filter(n => t(n.label).toLowerCase().includes(wanted)) : tools.map(href => pageFor(href)!);
  const activeChat = location === "/chat" ? chat?.activeId ?? null : null;
  const toApp = location === "/chat" && inApp();
  useEffect(() => { if (toApp) { handChatToApp(); window.history.back(); } }, [toApp]);
  const online = !healthError && health?.status === "ok";
  useEffect(() => {
    setMore(false);
    setChats(false);
    setSearch("");
    scroll.current?.scrollTo({ top: 0 });
  }, [location]);
  useEffect(() => {
    const viewport = window.visualViewport;
    const update = () => {
      const h = viewport?.height ?? window.innerHeight;
      shell.current?.style.setProperty("--app-viewport-height", `${h}px`);
      shell.current?.style.setProperty("--app-viewport-top", `${viewport?.offsetTop ?? 0}px`);
      const el = document.activeElement;
      const editing =
        el instanceof HTMLElement &&
        (el.matches("input,textarea") || el.isContentEditable);
      shell.current?.classList.toggle(
        "keyboard-open",
        editing && window.innerHeight - h > 150,
      );
    };
    update();
    viewport?.addEventListener("resize", update);
    viewport?.addEventListener("scroll", update);
    window.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    document.addEventListener("focusin", update);
    document.addEventListener("focusout", update);
    return () => {
      viewport?.removeEventListener("resize", update);
      viewport?.removeEventListener("scroll", update);
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      document.removeEventListener("focusin", update);
      document.removeEventListener("focusout", update);
    };
  }, []);
  const logout = () => {
    const planSession = sessionStorage.getItem("lukas.plan.session");
    sessionStorage.removeItem("lukas.plan.session");
    sessionStorage.removeItem("lukas.plan.automatic");
    sessionStorage.removeItem("lukas.plan.observed");
    if (planSession) {
      try {
        void fetch(import.meta.env.BASE_URL+"api/plan/disconnect", {
          method: "POST", keepalive: true,
          headers: {"Content-Type":"application/json", Authorization:"Bearer "+localStorage.getItem("lukas_token")},
          body: JSON.stringify({ key: JSON.parse(planSession).key }),
        }).catch(() => undefined);
      } catch { /* Corrupt local session was already discarded. */ }
    }
    localStorage.removeItem("lukas_token");
    window.location.reload();
  };
  const dark = resolvedTheme === "dark";
  const status = (
    <span className={`app-connection ${online ? "is-online" : ""}`}>
      <span />
      {healthError
        ? "Offline"
        : health
          ? online
            ? t("Connected")
            : "Offline"
          : t("Connecting …")}
    </span>
  );
  const numberFor = (id: string) => (id === "posteingang" ? pending : 0);
  return (
    <AppNavigationContext.Provider value={openChats}>
    <div ref={shell} className="app-shell" data-tone={current?.tone ?? "mint"} data-page={location} data-bereich={area?.id}>
      <aside className="app-sidebar" aria-label={t("Desktop navigation")}>
        <LukasHeader online={online} offen={pending} />
        <div className="app-start">
          <button type="button" className="app-sidebar-link" disabled={chat?.busy} aria-current={location === "/chat" && chat?.activeId === null ? "page" : undefined} onClick={() => openChat(null, navigate)}>
            <SquarePen size={18} aria-hidden="true" /><span>{t("New chat")}</span>
          </button>
          <button type="button" className="app-sidebar-link" onClick={() => setPalette(true)}>
            <Search size={18} aria-hidden="true" /><span>{t("Search")}</span><kbd className="inline-flex items-center gap-0.5" aria-label="Command K"><CommandKey size={12} aria-hidden="true" />K</kbd>
          </button>
        </div>
        <nav aria-label={t("Sections")} className="app-bereiche">
          {/* The chat has its own place below, with every conversation. */}
          {areas.filter(b => b.id !== "chat").map((b) => {
            const active = area?.id === b.id;
            const number = numberFor(b.id);
            return <Link key={b.id} href={b.start} aria-current={active ? "page" : undefined} className="app-sidebar-link">
              <b.icon size={18} aria-hidden="true" />
              <span>{t(b.label)}</span>
              {number > 0 && <span className="app-zahl" aria-label={t("{v1} pending", { v1: number })}>{number}</span>}
            </Link>;
          })}
        </nav>
        {!mobile && <section className="app-gespraeche" aria-label={t("Conversations")}>
          <ConversationList activeId={activeChat} busy={!!chat?.busy} onSelect={id => openChat(id, navigate)} />
        </section>}
        <div className="app-sidebar-bottom">
          {person ? <Link href="/einstellungen" className="app-person"><i aria-hidden="true">{person[0].toLocaleUpperCase()}</i><span>{person}</span></Link> : status}
          <span className="app-sidebar-knoepfe">
            <button type="button" onClick={(e) => switchToDesign(() => setTheme(dark ? "light" : "dark"), e)} aria-label={dark ? t("Light theme") : t("Dark theme")}>
              {dark ? <Sun size={16} /> : <Moon size={16} />}
            </button>
            <button type="button" onClick={logout} aria-label={t("Sign out")}>
              <LogOut size={16} />
            </button>
          </span>
        </div>
      </aside>
      <header className="app-mobile-header">
        <Link href="/" className="app-mobile-brand">
          <LukasAvatar className="app-brand-image" />
          {location === "/firmenwissen"
            ? <h1 className="app-mobile-titel">{title}</h1>
            : <span className="app-mobile-titel">Lukas</span>}
        </Link>
        {mobile && <ChatsButton activeId={activeChat} onOpen={openChats} />}
      </header>
      <main className="app-main" id="arbeitsbereich">
        <div className="app-scroll" ref={scroll}>
          <div className="app-route">{!toApp && <ErrorBoundary schluessel={location}>{children}</ErrorBoundary>}</div>
        </div>
      </main>
      <TabBar current={area?.id} home={location !== "/chat" && lastChat() ? "/chat" : "/"} pending={pending} onTools={openTools} />
      <CommandPalette offen={palette} setOffen={setPalette} abmelden={logout} />
      <ChatsPanel open={chats} onOpenChange={setChats} onClosed={giveFocusBack} activeId={activeChat} busy={!!chat?.busy} onSelect={id => openChat(id, navigate)}
        person={person} status={healthError ? "Offline" : health ? online ? t("Connected") : "Offline" : t("Connecting …")}
        dark={dark} onTheme={e => switchToDesign(() => setTheme(dark ? "light" : "dark"), e)} onLogout={logout} />
      <Dialog.Root open={more} onOpenChange={setMore}>
        {more && <Dialog.Portal>
          <Dialog.Overlay className="app-sheet-overlay" />
          <Dialog.Content className="app-sheet werkzeuge" aria-describedby={undefined} tabIndex={-1} onOpenAutoFocus={event => { event.preventDefault(); (event.currentTarget as HTMLElement).focus(); }} onCloseAutoFocus={giveFocusBack}>
            <Dialog.Title className="sr-only">{t("Tools")}</Dialog.Title>
            <div className="werkzeuge-kopf">
              <label className="chats-suche"><Search size={17} aria-hidden="true" /><input type="search" aria-label={t("Search sections")} placeholder={t("Where would you like to go?")} value={search} onChange={e => setSearch(e.target.value)} /></label>
              <Dialog.Close className="app-sheet-close" aria-label={t("Close")}><X size={20} aria-hidden="true" /></Dialog.Close>
            </div>
            <nav className="werkzeuge-gitter" aria-label={t("More sections")}>
              {shown.map(n => {
                // Without a search a tile stands for its whole area, so it carries the name of that area.
                const inbox = !wanted && n.href === "/approvals", knows = !wanted && n.href === "/gehirn";
                return <Link key={n.href} href={n.href} onClick={() => setMore(false)} aria-current={location === n.href ? "page" : undefined}>
                  <n.icon size={23} strokeWidth={1.7} aria-hidden="true" />
                  <span>{inbox ? t("Inbox") : knows ? t("Knowledge") : t(n.label)}</span>
                  {inbox && pending > 0 && <em aria-label={t("{v1} pending", { v1: pending })}>{pending}</em>}
                </Link>;
              })}
            </nav>
            {shown.length === 0 && <p className="workspace-muted">{t("No section matches your search.")}</p>}
          </Dialog.Content>
        </Dialog.Portal>}
      </Dialog.Root>
    </div>
    </AppNavigationContext.Provider>
  );
}

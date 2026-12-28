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
import { LogOut, X, Menu, ArrowUpRight, Search, Moon, Sun, LayoutGrid } from "lucide-react";
import { areas, areaFor, mobileNavigation, navigation, navigationGroups, pageFor } from "@/lib/navigation";
import { useLukasState } from "@/lib/lukas-state";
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
  const text = !online ? t("Disconnected") : attention ? t("{v1} {v2} for you", { v1: pending, v2: pending === 1 ? t("item is waiting") : t("items are waiting") }) : t(STATE_TEXT[mood]);
  return <Link href="/" className="lukas-kopf" data-mood={mood} data-aufmerksam={attention || undefined}>
    <span className="lukas-kopf-bild">
      <LukasAvatar mood={mood} expression={attention ? "curious" : mood === "thinking" ? "curious" : "happy"} />
      <span className={`lukas-kopf-punkt ${online ? "is-online" : ""}`} aria-hidden="true" />
    </span>
    <span className="lukas-kopf-text">
      <strong>Lukas</strong>
      <small aria-live="polite">{text}</small>
    </span>
  </Link>;
}

export function Layout({ children }: { children: React.ReactNode }) {
  const t = useT();
  const [location] = useLocation();
  const { data: health, isError: healthError } = useHealthCheck();
  const { resolvedTheme, setTheme } = useTheme();
  usePendingQuery();
  const pendingValue = usePending();
  const pending = pendingTotal(pendingValue);
  const [more, setMore] = useState(false);
  const [palette, setPalette] = useState(false);
  const [search, setSearch] = useState("");
  const menuOpener = useRef<HTMLElement | null>(null);
  const openMenu = () => {
    menuOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setMore(true);
  };
  const shell = useRef<HTMLDivElement>(null),
    scroll = useRef<HTMLDivElement>(null);
  const current = pageFor(location);
  const area = areaFor(location);
  const title = current ? t(current.label) : "Lukas";
  const shown = navigation.filter(n => t(n.label).toLowerCase().includes(search.toLowerCase()));
  const online = !healthError && health?.status === "ok";
  useEffect(() => {
    setMore(false);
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
    <AppNavigationContext.Provider value={openMenu}>
    <div ref={shell} className="app-shell" data-tone={current?.tone ?? "mint"} data-page={location} data-bereich={area?.id}>
      <aside className="app-sidebar" aria-label={t("Desktop navigation")}>
        <LukasHeader online={online} offen={pending} />
        <button type="button" className="app-suche" onClick={() => setPalette(true)}>
          <Search size={15} aria-hidden="true" /><span>{t("Search and go")}</span><kbd>⌘K</kbd>
        </button>
        <nav aria-label={t("Sections")} className="app-bereiche">
          {areas.map((b) => {
            const active = area?.id === b.id;
            const number = numberFor(b.id);
            return <Link key={b.id} href={b.start} aria-current={active ? "page" : undefined} className="app-sidebar-link">
              {active && <span className="nav-pille" aria-hidden="true" />}
              <b.icon size={18} aria-hidden="true" />
              <span>{t(b.label)}</span>
              {number > 0 && <span className="app-zahl" aria-label={t("{v1} pending", { v1: number })}>{number}</span>}
            </Link>;
          })}
        </nav>
        <div className="app-sidebar-bottom">
          {status}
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
        <button type="button" className="app-menu-toggle" aria-label={t("Open menu")} aria-expanded={more} aria-haspopup="dialog" onClick={openMenu}><Menu size={22} /></button>
        <Link href="/" className="app-mobile-brand">
          <LukasAvatar className="app-brand-image" />
          {location === "/firmenwissen"
            ? <h1 className="app-mobile-titel">{title}</h1>
            : <span className="app-mobile-titel">{location === "/chat" || location === "/" ? "Lukas" : title}</span>}
        </Link>
        <button type="button" className="app-menu-toggle" aria-label={t("Search")} onClick={() => setPalette(true)}><Search size={20} /></button>
      </header>
      <main className="app-main" id="arbeitsbereich">
        <div className="app-scroll" ref={scroll}>
          <div className="app-route"><ErrorBoundary schluessel={location}>{children}</ErrorBoundary></div>
        </div>
      </main>
      {/* Stays on every page, the chat included. Only an open phone keyboard hides it. */}
      <nav className="app-tabbar" aria-label={t("Quick navigation")}>
        {mobileNavigation.map(id => {
          const b = areas.find(x => x.id === id)!;
          const active = area?.id === id;
          const number = numberFor(id);
          return <Link key={id} href={b.start} aria-current={active ? "page" : undefined}>
            <span>{active && <i className="tab-pille" aria-hidden="true" />}<b.icon size={20} aria-hidden="true" />{number > 0 && <em>{number}</em>}</span>
            {t(b.label)}
          </Link>;
        })}
        <button type="button" onClick={openMenu} className={area && !(mobileNavigation as readonly string[]).includes(area.id) ? "is-current" : ""}>
          <span><LayoutGrid size={20} aria-hidden="true" /></span>{t("More")}
        </button>
      </nav>
      <CommandPalette offen={palette} setOffen={setPalette} abmelden={logout} />
      <Dialog.Root open={more} onOpenChange={setMore}>
        {more && <Dialog.Portal>
          <Dialog.Overlay className="app-sheet-overlay" />
          <Dialog.Content className="app-sheet app-drawer" onCloseAutoFocus={event => {
            event.preventDefault();
            if (menuOpener.current?.isConnected) menuOpener.current.focus();
            else shell.current?.querySelector<HTMLButtonElement>(".app-menu-toggle")?.focus();
          }}>
            <div className="app-sheet-heading">
              <div>
                <LukasAvatar className="app-menu-avatar" />
                <Dialog.Title>Lukas</Dialog.Title>
                <Dialog.Description>{t("Your workspace")}</Dialog.Description>
              </div>
              <Dialog.Close
                className="app-sheet-close"
                aria-label={t("Close menu")}
              >
                <X size={20} />
              </Dialog.Close>
            </div>
            <label className="workspace-search app-menu-search"><Search size={18} /><input type="search" aria-label={t("Search sections")} placeholder={t("Where would you like to go?")} value={search} onChange={e => setSearch(e.target.value)} /></label>
            <nav className="app-menu-groups" aria-label={t("More sections")}>
              {navigationGroups.map(group => {
                const entries = shown.filter(n => n.group === group);
                return entries.length > 0 && <section key={group}>
                  <h3>{t(group)}</h3>
                  <div className="app-sheet-grid">{entries.map(n => <Link key={n.href} href={n.href} onClick={() => setMore(false)} aria-current={location === n.href ? "page" : undefined} data-tone={n.tone}>
                    <n.icon size={20} aria-hidden="true" /><span>{t(n.label)}</span><ArrowUpRight size={14} aria-hidden="true" />
                  </Link>)}</div>
                </section>;
              })}
              {shown.length === 0 && <p className="workspace-muted">{t("No section matches your search.")}</p>}
            </nav>
            <div className="app-sheet-fuss">
              <button type="button" className="app-sheet-logout" onClick={(e) => switchToDesign(() => setTheme(dark ? "light" : "dark"), e)}>
                {dark ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}
                {dark ? t("Light theme") : t("Dark theme")}
              </button>
              <button type="button" className="app-sheet-logout" onClick={logout}>
                <LogOut size={17} aria-hidden="true" />
                {t("Sign out")}
              </button>
            </div>
            {status}
          </Dialog.Content>
        </Dialog.Portal>}
      </Dialog.Root>
    </div>
    </AppNavigationContext.Provider>
  );
}

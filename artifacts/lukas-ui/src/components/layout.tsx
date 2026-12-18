// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useT } from "@/lib/i18n";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import * as Dialog from "@radix-ui/react-dialog";
import { useTheme } from "next-themes";
import { useHealthCheck } from "@workspace/api-client-react";
import { Fehlergrenze } from "@/components/fehlergrenze";
import { LukasAvatar, type LukasMood } from "@/components/lukas-avatar";
import { Befehlspalette } from "@/components/befehlspalette";
import { LogOut, X, Menu, ArrowUpRight, Search, Moon, Sun, LayoutGrid } from "lucide-react";
import { bereiche, bereichFuer, mobileNavigation, navigation, navigationGroups, seiteFuer } from "@/lib/navigation";
import { useLukasZustand } from "@/lib/lukas-zustand";
import { wechsleDesign } from "@/lib/uebergang";
import { offenGesamt, useWartet, useWartetAbfrage } from "@/hooks/use-wartet";
import { AppNavigationContext } from "./app-navigation";
import "./app-shell.css";
import "./workspace.css";

const ZUSTAND_TEXT: Record<LukasMood, string> = {
  idle: "Bereit",
  thinking: "Denkt nach …",
  listening: "Hört zu",
  speaking: "Spricht",
};

/** Lukas oben in der Seitenleiste: sein Gesicht zeigt, was er gerade tut. */
function LukasKopf({ online, offen }: { online: boolean; offen: number }) {
  const t = useT();
  const mood = useLukasZustand();
  const aufmerksam = mood === "idle" && offen > 0;
  const text = !online ? t("Nicht verbunden") : aufmerksam ? t("{v1} {v2} auf dich", { v1: offen, v2: offen === 1 ? t("Sache wartet") : t("Sachen warten") }) : t(ZUSTAND_TEXT[mood]);
  return <Link href="/" className="lukas-kopf" data-mood={mood} data-aufmerksam={aufmerksam || undefined}>
    <span className="lukas-kopf-bild">
      <LukasAvatar mood={mood} expression={aufmerksam ? "curious" : mood === "thinking" ? "curious" : "happy"} />
      <span className={`lukas-kopf-punkt ${online ? "is-online" : ""}`} aria-hidden="true" />
    </span>
    <span className="lukas-kopf-text">
      <strong>LUKAS</strong>
      <small aria-live="polite">{text}</small>
    </span>
  </Link>;
}

export function Layout({ children }: { children: React.ReactNode }) {
  const t = useT();
  const [location] = useLocation();
  const { data: health, isError: healthError } = useHealthCheck();
  const { resolvedTheme, setTheme } = useTheme();
  useWartetAbfrage();
  const wartet = useWartet();
  const offen = offenGesamt(wartet);
  const [mehr, setMehr] = useState(false);
  const [palette, setPalette] = useState(false);
  const [suche, setSuche] = useState("");
  const menuOpener = useRef<HTMLElement | null>(null);
  const openMenu = () => {
    menuOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setMehr(true);
  };
  const shell = useRef<HTMLDivElement>(null),
    scroll = useRef<HTMLDivElement>(null);
  const current = seiteFuer(location);
  const bereich = bereichFuer(location);
  const title = current ? t(current.label) : "Lukas";
  const shown = navigation.filter(n => t(n.label).toLowerCase().includes(suche.toLowerCase()));
  const online = !healthError && health?.status === "ok";
  useEffect(() => {
    setMehr(false);
    setSuche("");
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
    localStorage.removeItem("lukas_token");
    window.location.reload();
  };
  const dunkel = resolvedTheme === "dark";
  const status = (
    <span className={`app-connection ${online ? "is-online" : ""}`}>
      <span />
      {healthError
        ? "Offline"
        : health
          ? online
            ? t("Verbunden")
            : "Offline"
          : t("Verbindet …")}
    </span>
  );
  const zahlFuer = (id: string) => (id === "posteingang" ? offen : 0);
  return (
    <AppNavigationContext.Provider value={openMenu}>
    <div ref={shell} className="app-shell" data-tone={current?.tone ?? "mint"} data-page={location} data-bereich={bereich?.id}>
      <aside className="app-sidebar" aria-label={t("Desktop-Navigation")}>
        <LukasKopf online={online} offen={offen} />
        <button type="button" className="app-suche" onClick={() => setPalette(true)}>
          <Search size={15} aria-hidden="true" /><span>{t("Suchen & springen")}</span><kbd>⌘K</kbd>
        </button>
        <nav aria-label={t("Bereiche")} className="app-bereiche">
          {bereiche.map((b) => {
            const aktiv = bereich?.id === b.id;
            const zahl = zahlFuer(b.id);
            return <Link key={b.id} href={b.start} aria-current={aktiv ? "page" : undefined} className="app-sidebar-link">
              {aktiv && <span className="nav-pille" aria-hidden="true" />}
              <b.icon size={18} aria-hidden="true" />
              <span>{t(b.label)}</span>
              {zahl > 0 && <span className="app-zahl" aria-label={t("{v1} offen", { v1: zahl })}>{zahl}</span>}
            </Link>;
          })}
        </nav>
        <div className="app-sidebar-bottom">
          {status}
          <span className="app-sidebar-knoepfe">
            <button type="button" onClick={(e) => wechsleDesign(() => setTheme(dunkel ? "light" : "dark"), e)} aria-label={dunkel ? t("Helles Design") : t("Dunkles Design")}>
              {dunkel ? <Sun size={16} /> : <Moon size={16} />}
            </button>
            <button type="button" onClick={logout} aria-label={t("Abmelden")}>
              <LogOut size={16} />
            </button>
          </span>
        </div>
      </aside>
      <header className="app-mobile-header">
        <button type="button" className="app-menu-toggle" aria-label={t("Menü öffnen")} aria-expanded={mehr} aria-haspopup="dialog" onClick={openMenu}><Menu size={22} /></button>
        <Link href="/" className="app-mobile-brand">
          <LukasAvatar className="app-brand-image" />
          <span className="app-mobile-titel">{location === "/chat" || location === "/" ? "Lukas" : title}</span>
        </Link>
        <button type="button" className="app-menu-toggle" aria-label={t("Suchen")} onClick={() => setPalette(true)}><Search size={20} /></button>
      </header>
      <main className="app-main" id="arbeitsbereich">
        <div className="app-scroll" ref={scroll}>
          <div className="app-route"><Fehlergrenze schluessel={location}>{children}</Fehlergrenze></div>
        </div>
      </main>
      {/* Im Chat gehört der ganze Platz dem Gespräch; das Menü oben reicht. */}
      {location !== "/chat" && <nav className="app-tabbar" aria-label={t("Schnellnavigation")}>
        {mobileNavigation.map(id => {
          const b = bereiche.find(x => x.id === id)!;
          const aktiv = bereich?.id === id;
          const zahl = zahlFuer(id);
          return <Link key={id} href={b.start} aria-current={aktiv ? "page" : undefined}>
            <span>{aktiv && <i className="tab-pille" aria-hidden="true" />}<b.icon size={20} aria-hidden="true" />{zahl > 0 && <em>{zahl}</em>}</span>
            {t(b.label)}
          </Link>;
        })}
        <button type="button" onClick={openMenu} className={bereich && !(mobileNavigation as readonly string[]).includes(bereich.id) ? "is-current" : ""}>
          <span><LayoutGrid size={20} aria-hidden="true" /></span>{t("Mehr")}
        </button>
      </nav>}
      <Befehlspalette offen={palette} setOffen={setPalette} abmelden={logout} />
      <Dialog.Root open={mehr} onOpenChange={setMehr}>
        {mehr && <Dialog.Portal>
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
                <Dialog.Description>{t("Dein Arbeitsraum")}</Dialog.Description>
              </div>
              <Dialog.Close
                className="app-sheet-close"
                aria-label={t("Menü schließen")}
              >
                <X size={20} />
              </Dialog.Close>
            </div>
            <label className="workspace-search app-menu-search"><Search size={18} /><input type="search" aria-label={t("Bereiche suchen")} placeholder={t("Wohin möchtest du?")} value={suche} onChange={e => setSuche(e.target.value)} /></label>
            <nav className="app-menu-groups" aria-label={t("Weitere Bereiche")}>
              {navigationGroups.map(group => {
                const entries = shown.filter(n => n.group === group);
                return entries.length > 0 && <section key={group}>
                  <h3>{t(group)}</h3>
                  <div className="app-sheet-grid">{entries.map(n => <Link key={n.href} href={n.href} onClick={() => setMehr(false)} aria-current={location === n.href ? "page" : undefined} data-tone={n.tone}>
                    <n.icon size={20} aria-hidden="true" /><span>{t(n.label)}</span><ArrowUpRight size={14} aria-hidden="true" />
                  </Link>)}</div>
                </section>;
              })}
              {shown.length === 0 && <p className="workspace-muted">{t("Kein Bereich passt zu deiner Suche.")}</p>}
            </nav>
            <div className="app-sheet-fuss">
              <button type="button" className="app-sheet-logout" onClick={(e) => wechsleDesign(() => setTheme(dunkel ? "light" : "dark"), e)}>
                {dunkel ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}
                {dunkel ? t("Helles Design") : t("Dunkles Design")}
              </button>
              <button type="button" className="app-sheet-logout" onClick={logout}>
                <LogOut size={17} aria-hidden="true" />
                {t("Abmelden")}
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

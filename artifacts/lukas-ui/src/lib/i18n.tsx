// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { EN } from "./i18n-en";

/*
 * Sprache der Oberflaeche: Deutsch oder Englisch.
 *
 * Erkannt wird die Systemsprache (navigator.languages — im Desktop-Programm
 * reicht Electron dort die Sprache des Betriebssystems durch). Deutsch fuer
 * Deutschland, Oesterreich und die Schweiz (de, de-DE, de-AT, de-CH — und die
 * uebrigen deutschsprachigen Varianten wie de-LU/de-LI), alles andere
 * Englisch. Wer will, legt die Sprache in den Einstellungen fest.
 *
 * Schluessel ist der deutsche Text selbst: t("Neuer Chat"). Fehlt eine
 * Uebersetzung, steht der deutsche Text da — nie ein leerer Knopf. Platzhalter
 * in geschweiften Klammern: t("Nächster Herzschlag um {zeit}", { zeit }).
 */
export type Sprache = "de" | "en";
export type SprachWahl = Sprache | "auto";

const SPEICHER = "lukas_sprache";

export function spracheAusSystem(sprachen: readonly string[] | undefined): Sprache {
  const erste = (sprachen ?? []).find((s) => typeof s === "string" && s.trim()) ?? "";
  return /^de(?:[-_]|$)/i.test(erste.trim()) ? "de" : "en";
}

function systemSprachen(): readonly string[] {
  if (typeof navigator === "undefined") return [];
  const desktop = typeof window === "undefined" ? undefined :
    (window as Window & { lukasDesktop?: { systemSprachen?: string[] } }).lukasDesktop?.systemSprachen;
  if (desktop?.length) return desktop;
  return navigator.languages?.length ? navigator.languages : [navigator.language];
}

export function gespeicherteWahl(): SprachWahl {
  try {
    const w = localStorage.getItem(SPEICHER);
    return w === "de" || w === "en" ? w : "auto";
  } catch { return "auto"; }
}

export function aktiveSprache(wahl: SprachWahl = gespeicherteWahl()): Sprache {
  return wahl === "auto" ? spracheAusSystem(systemSprachen()) : wahl;
}

/** Use at the time of formatting outside React. Components use the context locale. */
export function currentLocale(): string {
  return aktiveSprache() === "de" ? "de-DE" : "en-US";
}

export function uebersetze(sprache: Sprache, text: string, werte?: Record<string, string | number>): string {
  const roh = sprache === "en" && Object.prototype.hasOwnProperty.call(EN, text) ? EN[text] : text;
  return werte ? roh.replace(/\{(\w+)\}/g, (m, k) => (Object.prototype.hasOwnProperty.call(werte, k) ? String(werte[k]) : m)) : roh;
}

/** Ausserhalb von React (z. B. Fehlermeldungen in lib/). */
export function t(text: string, werte?: Record<string, string | number>): string {
  return uebersetze(aktiveSprache(), text, werte);
}

type Kontext = {
  sprache: Sprache;
  wahl: SprachWahl;
  setzeWahl: (w: SprachWahl) => void;
  t: (text: string, werte?: Record<string, string | number>) => string;
  /** Fuer Intl: "de-DE" bzw. "en-US". */
  locale: string;
};

const SprachKontext = createContext<Kontext | null>(null);

export function SprachProvider({ children, start }: { children: ReactNode; start?: SprachWahl }) {
  const [wahl, setWahl] = useState<SprachWahl>(start ?? gespeicherteWahl());
  const sprache = aktiveSprache(wahl);
  useEffect(() => {
    document.documentElement.lang = sprache;
    const description = uebersetze(sprache, "Lukas — dein persönlicher Assistent für Gespräche, Erinnerungen und Ziele.");
    for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="description"], meta[property="og:description"], meta[name="twitter:description"]'))
      meta.content = description;
  }, [sprache]);
  const setzeWahl = useCallback((w: SprachWahl) => {
    try { if (w === "auto") localStorage.removeItem(SPEICHER); else localStorage.setItem(SPEICHER, w); } catch { /* privat */ }
    setWahl(w);
  }, []);
  const wert = useMemo<Kontext>(() => ({
    sprache, wahl, setzeWahl,
    t: (text, werte) => uebersetze(sprache, text, werte),
    locale: sprache === "de" ? "de-DE" : "en-US",
  }), [sprache, wahl, setzeWahl]);
  return <SprachKontext.Provider value={wert}>{children}</SprachKontext.Provider>;
}

/*
 * Ohne Provider (Tests einzelner Bausteine): Systemsprache, keine Umschaltung.
 * Der Kontext ist je Sprache EIN festes Objekt — sonst bekaeme `t` bei jedem
 * Render eine neue Identitaet und jedes useCallback/useEffect mit [t] liefe
 * in einer Schleife.
 */
const OHNE_PROVIDER: Partial<Record<Sprache, Kontext>> = {};
function kontextOhneProvider(sprache: Sprache): Kontext {
  return (OHNE_PROVIDER[sprache] ??= {
    sprache, wahl: "auto", setzeWahl: () => {},
    t: (text, werte) => uebersetze(sprache, text, werte),
    locale: sprache === "de" ? "de-DE" : "en-US",
  });
}

export function useSprache(): Kontext {
  const k = useContext(SprachKontext);
  return k ?? kontextOhneProvider(aktiveSprache());
}

export function useT() {
  return useSprache().t;
}

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { EN } from "./i18n-en";

// System locale is used until the user chooses a language explicitly.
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

// English source labels map to the original German catalog. Some English
// labels share a translation. Keep every German variant addressable.
const labelSources = new Map<string, string>();
for (const [original, english] of Object.entries(EN)) {
  if (original === english) continue;
  let key = english;
  let variant = 1;
  while (Object.hasOwn(EN, key) || labelSources.has(key)) {
    key = english + " #" + ++variant;
  }
  labelSources.set(key, original);
}

export function uebersetze(sprache: Sprache, text: string, werte?: Record<string, string | number>): string {
  text = labelSources.get(text) ?? text;
  const roh = sprache === "en" && Object.prototype.hasOwnProperty.call(EN, text) ? EN[text] : text;
  return werte ? roh.replace(/\{(\w+)\}/g, (m, k) => (Object.prototype.hasOwnProperty.call(werte, k) ? String(werte[k]) : m)) : roh;
}

/** Outside of React (e.g. error messages in lib/). */
export function t(text: string, werte?: Record<string, string | number>): string {
  return uebersetze(aktiveSprache(), text, werte);
}

type Kontext = {
  sprache: Sprache;
  wahl: SprachWahl;
  setzeWahl: (w: SprachWahl) => void;
  t: (text: string, werte?: Record<string, string | number>) => string;
  /** For Intl: "de-DE" or "en-US". */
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
 * Without a provider (testing of individual building blocks): system language, no switching. The
 * context is ONE fixed object for each language — otherwise, `t` would have a new identity for each
 * render and each useCallback/useEffect with [t] would run in a loop.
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

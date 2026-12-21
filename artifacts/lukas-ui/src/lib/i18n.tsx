// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { EN } from "./i18n-en";

// System locale is used until the user chooses a language explicitly.
export type Language = "de" | "en";
export type LanguagePreference = Language | "auto";

const STORAGE = "lukas_sprache";

export function languageFromSystem(languagesValue: readonly string[] | undefined): Language {
  const first = (languagesValue ?? []).find((s) => typeof s === "string" && s.trim()) ?? "";
  return /^de(?:[-_]|$)/i.test(first.trim()) ? "de" : "en";
}

function systemLanguages(): readonly string[] {
  if (typeof navigator === "undefined") return [];
  const desktop = typeof window === "undefined" ? undefined :
    (window as Window & { lukasDesktop?: { systemSprachen?: string[] } }).lukasDesktop?.systemSprachen;
  if (desktop?.length) return desktop;
  return navigator.languages?.length ? navigator.languages : [navigator.language];
}

export function savedPreference(): LanguagePreference {
  try {
    const w = localStorage.getItem(STORAGE);
    return w === "de" || w === "en" ? w : "auto";
  } catch { return "auto"; }
}

export function activeLanguage(choice: LanguagePreference = savedPreference()): Language {
  return choice === "auto" ? languageFromSystem(systemLanguages()) : choice;
}

/** Use at the time of formatting outside React. Components use the context locale. */
export function currentLocale(): string {
  return activeLanguage() === "de" ? "de-DE" : "en-US";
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

export function translateText(languageValue: Language, text: string, values?: Record<string, string | number>): string {
  text = labelSources.get(text) ?? text;
  const raw = languageValue === "en" && Object.prototype.hasOwnProperty.call(EN, text) ? EN[text] : text;
  return values ? raw.replace(/\{(\w+)\}/g, (m, k) => (Object.prototype.hasOwnProperty.call(values, k) ? String(values[k]) : m)) : raw;
}

/** Outside of React (e.g. error messages in lib/). */
export function t(text: string, values?: Record<string, string | number>): string {
  return translateText(activeLanguage(), text, values);
}

type Context = {
  sprache: Language;
  wahl: LanguagePreference;
  setzeWahl: (w: LanguagePreference) => void;
  t: (text: string, values?: Record<string, string | number>) => string;
  /** For Intl: "de-DE" or "en-US". */
  locale: string;
};

const LanguageContext = createContext<Context | null>(null);

export function LanguageProvider({ children, start }: { children: ReactNode; start?: LanguagePreference }) {
  const [choice, setChoice] = useState<LanguagePreference>(start ?? savedPreference());
  const languageValue = activeLanguage(choice);
  useEffect(() => {
    document.documentElement.lang = languageValue;
    const description = translateText(languageValue, "Lukas — dein persönlicher Assistent für Gespräche, Erinnerungen und Ziele.");
    for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="description"], meta[property="og:description"], meta[name="twitter:description"]'))
      meta.content = description;
  }, [languageValue]);
  const setPreference = useCallback((w: LanguagePreference) => {
    try { if (w === "auto") localStorage.removeItem(STORAGE); else localStorage.setItem(STORAGE, w); } catch { /* privat */ }
    setChoice(w);
  }, []);
  const fieldValue = useMemo<Context>(() => ({
    sprache: languageValue, wahl: choice, setzeWahl: setPreference,
    t: (text, values) => translateText(languageValue, text, values),
    locale: languageValue === "de" ? "de-DE" : "en-US",
  }), [languageValue, choice, setPreference]);
  return <LanguageContext.Provider value={fieldValue}>{children}</LanguageContext.Provider>;
}

/*
 * Without a provider (testing of individual building blocks): system language, no switching. The
 * context is ONE fixed object for each language — otherwise, `t` would have a new identity for each
 * render and each useCallback/useEffect with [t] would run in a loop.
 */
const WITHOUT_PROVIDER: Partial<Record<Language, Context>> = {};
function contextWithoutProvider(languageValue: Language): Context {
  return (WITHOUT_PROVIDER[languageValue] ??= {
    sprache: languageValue, wahl: "auto", setzeWahl: () => {},
    t: (text, values) => translateText(languageValue, text, values),
    locale: languageValue === "de" ? "de-DE" : "en-US",
  });
}

export function useLanguage(): Context {
  const k = useContext(LanguageContext);
  return k ?? contextWithoutProvider(activeLanguage());
}

export function useT() {
  return useLanguage().t;
}

// Preserve the existing module API for consumers.
export type { Language as Sprache };
export type { LanguagePreference as SprachWahl };
export { languageFromSystem as spracheAusSystem };
export { savedPreference as gespeicherteWahl };
export { activeLanguage as aktiveSprache };
export { translateText as uebersetze };
export { LanguageProvider as SprachProvider };
export { useLanguage as useSprache };

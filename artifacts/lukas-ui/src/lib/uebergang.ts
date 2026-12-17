// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { indexImBereich } from "./navigation";

/*
 * SEITENWECHSEL ALS MORPH.
 *
 * Wouter bekommt hier seinen eigenen Orts-Hook. Jeder Seitenwechsel — Link,
 * navigate(), Zurück-Taste — läuft durch `mitUebergang`, das den DOM-Wechsel
 * in `document.startViewTransition` packt. Der Browser fotografiert den alten
 * Zustand, React rendert synchron den neuen, und alles mit demselben
 * `view-transition-name` (Seitensymbol, Titel, Leuchtpille der Navigation)
 * gleitet von der alten an die neue Stelle. Der Rest blendet über.
 *
 * Ohne Unterstützung (Firefox, ältere Safari, jsdom) oder bei reduzierter
 * Bewegung passiert genau dasselbe ohne Animation.
 */

type Richtung = "vor" | "zurueck" | "seitlich-vor" | "seitlich-zurueck";

const hoerer = new Set<() => void>();
const ort = () => (typeof location === "undefined" ? "/" : location.pathname);
let stand = ort();

function melden() {
  stand = ort();
  hoerer.forEach((h) => h());
}

function abonnieren(h: () => void) {
  hoerer.add(h);
  return () => hoerer.delete(h);
}

const ruhig = () =>
  typeof window === "undefined" ||
  typeof window.matchMedia !== "function" ||
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function richtungFuer(von: string, nach: string, zurueck: boolean): Richtung {
  const a = indexImBereich(von),
    b = indexImBereich(nach);
  // Innerhalb eines Bereichs (z. B. Freigaben → Meldungen) gleitet der Inhalt
  // seitlich, wie bei Tabs in einer App. Sonst steigt die neue Seite auf.
  if (a && b && a.bereich === b.bereich) return b.index >= a.index ? "seitlich-vor" : "seitlich-zurueck";
  return zurueck ? "zurueck" : "vor";
}

export function mitUebergang(aenderung: () => void, ziel = ort(), zurueck = false) {
  const doc = typeof document === "undefined" ? null : (document as Document & {
    startViewTransition?: (cb: () => void) => { finished: Promise<void> };
  });
  if (!doc?.startViewTransition || ruhig()) {
    aenderung();
    return;
  }
  doc.documentElement.dataset.richtung = richtungFuer(stand, ziel, zurueck);
  const t = doc.startViewTransition(() => flushSync(aenderung));
  t.finished.finally(() => {
    delete doc.documentElement.dataset.richtung;
  }).catch(() => {});
}

/*
 * Nachgeladene Seiten. Der Übergang fotografiert die neue Seite in dem
 * Moment, in dem sie steht — ist ihr Code noch unterwegs, stünde dort der
 * leere Platzhalter, und der Morph liefe ins Nichts. Deshalb wartet der
 * Wechsel kurz (höchstens 350 ms) auf das Modul. Ohne View Transitions gibt
 * es nichts zu fotografieren, dann geht es sofort.
 */
const vorlader = new Map<string, () => Promise<unknown>>();
const geladen = new Set<string>();
export function registriereVorlader(pfad: string, laden: () => Promise<unknown>) {
  vorlader.set(pfad, () => laden().then(() => geladen.add(pfad)));
}
function bereit(pfad: string): Promise<unknown> | null {
  const laden = vorlader.get(pfad);
  if (!laden || geladen.has(pfad) || !("startViewTransition" in document) || ruhig()) return null;
  return Promise.race([laden(), new Promise((r) => setTimeout(r, 350))]);
}

if (typeof window !== "undefined") {
  window.addEventListener("popstate", () => {
    const warten = bereit(ort());
    if (warten) void warten.then(() => mitUebergang(melden, ort(), true));
    else mitUebergang(melden, ort(), true);
  });
}

export function navigiere(nach: string, opts: { replace?: boolean; state?: unknown } = {}) {
  const ziel = new URL(nach, location.href);
  if (ziel.pathname + ziel.search + ziel.hash === location.pathname + location.search + location.hash) return;
  const wechseln = () => mitUebergang(() => {
    history[opts.replace ? "replaceState" : "pushState"](opts.state ?? null, "", nach);
    melden();
  }, ziel.pathname);
  const warten = bereit(ziel.pathname);
  if (warten) void warten.then(wechseln);
  else wechseln();
}

/** Orts-Hook für <Router hook={…}>. */
export function useUebergangsOrt(): [string, typeof navigiere] {
  return [useSyncExternalStore(abonnieren, () => stand, () => stand), navigiere];
}

/**
 * Ein Element vor dem Wechsel benennen, damit es in die neue Seite morpht —
 * z. B. die angeklickte Kachel der Übersicht in den Kopf der Zielseite.
 */
export function morphQuelle(el: Element | null, name = "seiten-symbol") {
  if (!(el instanceof HTMLElement)) return;
  document.querySelectorAll<HTMLElement>(`[data-morph-quelle]`).forEach((alt) => {
    alt.style.viewTransitionName = "";
    delete alt.dataset.morphQuelle;
  });
  el.style.viewTransitionName = name;
  el.dataset.morphQuelle = "";
}

/**
 * Hell/Dunkel umschalten: der neue Look wächst als Kreis aus dem Schalter.
 */
export function wechsleDesign(setzen: () => void, ausloeser?: { clientX: number; clientY: number } | null) {
  const doc = document as Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void> } };
  if (!doc.startViewTransition || ruhig()) { setzen(); return; }
  const root = doc.documentElement;
  root.style.setProperty("--kreis-x", `${ausloeser?.clientX ?? innerWidth / 2}px`);
  root.style.setProperty("--kreis-y", `${ausloeser?.clientY ?? innerHeight / 2}px`);
  root.dataset.designwechsel = "";
  doc.startViewTransition(() => flushSync(setzen)).finished.finally(() => { delete root.dataset.designwechsel; }).catch(() => {});
}

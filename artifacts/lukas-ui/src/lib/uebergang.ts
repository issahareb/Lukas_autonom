// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { indexImBereich } from "./navigation";

/*
 * Wouter gets its own location hook here. Each page change — link, navigate(), back button — goes
 * through `with transition', which grabs the DOM change to `document.startViewTransition'. The
 * browser photographs the old state, React synchronously renders the new one, and everything with
 * the same `view-transition-name' (page icon, title, light pill of navigation) slides from the old
 * to the new location. Without support (Firefox, older Safari, jsdom) or reduced movement, the exact
 * same thing happens without animation.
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
  // Within an area (e.g. Permissions → Messages), the content slides sideways, as in tabs in an app.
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
 * The transition photographs the new page the moment it stands — if its code is still on the way,
 * the empty placeholder would be there, and the morph would go nowhere, so the change is waiting for
 * the module for a short time (maximum 350 ms). Without View Transitions there is nothing to
 * photograph, then it goes immediately.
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

/** Location hook for <Router hook={...}>. */
export function useUebergangsOrt(): [string, typeof navigiere] {
  return [useSyncExternalStore(abonnieren, () => stand, () => stand), navigiere];
}

/**
 * Name an item before switching so that it morphs into the new page — for example, the clicked tile
 * of the overview in the head of the landing page.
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
 * Switching light/dark: the new look grows as a circle from the switch.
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

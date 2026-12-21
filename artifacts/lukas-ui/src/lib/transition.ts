// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { indexInArea } from "./navigation";

/*
 * Wouter gets its own location hook here. Each page change — link, navigate(), back button — goes
 * through `with transition', which grabs the DOM change to `document.startViewTransition'. The
 * browser photographs the old state, React synchronously renders the new one, and everything with
 * the same `view-transition-name' (page icon, title, light pill of navigation) slides from the old
 * to the new location. Without support (Firefox, older Safari, jsdom) or reduced movement, the exact
 * same thing happens without animation.
 */

type Direction = "vor" | "zurueck" | "seitlich-vor" | "seitlich-zurueck";

const listener = new Set<() => void>();
const getCurrentPath = () => (typeof location === "undefined" ? "/" : location.pathname);
let currentPath = getCurrentPath();

function notify() {
  currentPath = getCurrentPath();
  listener.forEach((h) => h());
}

function subscribe(h: () => void) {
  listener.add(h);
  return () => listener.delete(h);
}

const quiet = () =>
  typeof window === "undefined" ||
  typeof window.matchMedia !== "function" ||
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function directionFor(sourceValue: string, after: string, back: boolean): Direction {
  const a = indexInArea(sourceValue),
    b = indexInArea(after);
  // Within an area (e.g. Permissions → Messages), the content slides sideways, as in tabs in an app.
  if (a && b && a.bereich === b.bereich) return b.index >= a.index ? "seitlich-vor" : "seitlich-zurueck";
  return back ? "zurueck" : "vor";
}

export function withTransition(change: () => void, goal = getCurrentPath(), back = false) {
  const doc = typeof document === "undefined" ? null : (document as Document & {
    startViewTransition?: (cb: () => void) => { finished: Promise<void> };
  });
  if (!doc?.startViewTransition || quiet()) {
    change();
    return;
  }
  doc.documentElement.dataset.richtung = directionFor(currentPath, goal, back);
  const t = doc.startViewTransition(() => flushSync(change));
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
const preloader = new Map<string, () => Promise<unknown>>();
const loaded = new Set<string>();
export function registerPreloader(path: string, load: () => Promise<unknown>) {
  preloader.set(path, () => load().then(() => loaded.add(path)));
}
function ready(path: string): Promise<unknown> | null {
  const load = preloader.get(path);
  if (!load || loaded.has(path) || !("startViewTransition" in document) || quiet()) return null;
  return Promise.race([load(), new Promise((r) => setTimeout(r, 350))]);
}

if (typeof window !== "undefined") {
  window.addEventListener("popstate", () => {
    const wait = ready(getCurrentPath());
    if (wait) void wait.then(() => withTransition(notify, getCurrentPath(), true));
    else withTransition(notify, getCurrentPath(), true);
  });
}

export function navigate(after: string, opts: { replace?: boolean; state?: unknown } = {}) {
  const goal = new URL(after, location.href);
  if (goal.pathname + goal.search + goal.hash === location.pathname + location.search + location.hash) return;
  const changeValue = () => withTransition(() => {
    history[opts.replace ? "replaceState" : "pushState"](opts.state ?? null, "", after);
    notify();
  }, goal.pathname);
  const wait = ready(goal.pathname);
  if (wait) void wait.then(changeValue);
  else changeValue();
}

/** Location hook for <Router hook={...}>. */
export function useTransitionLocation(): [string, typeof navigate] {
  return [useSyncExternalStore(subscribe, () => currentPath, () => currentPath), navigate];
}

/**
 * Name an item before switching so that it morphs into the new page — for example, the clicked tile
 * of the overview in the head of the landing page.
 */
export function morphSource(el: Element | null, name = "seiten-symbol") {
  if (!(el instanceof HTMLElement)) return;
  document.querySelectorAll<HTMLElement>(`[data-morph-quelle]`).forEach((old) => {
    old.style.viewTransitionName = "";
    delete old.dataset.morphQuelle;
  });
  el.style.viewTransitionName = name;
  el.dataset.morphQuelle = "";
}

/**
 * Switching light/dark: the new look grows as a circle from the switch.
 */
export function switchToDesign(setValue: () => void, trigger?: { clientX: number; clientY: number } | null) {
  const doc = document as Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void> } };
  if (!doc.startViewTransition || quiet()) { setValue(); return; }
  const root = doc.documentElement;
  root.style.setProperty("--kreis-x", `${trigger?.clientX ?? innerWidth / 2}px`);
  root.style.setProperty("--kreis-y", `${trigger?.clientY ?? innerHeight / 2}px`);
  root.dataset.designwechsel = "";
  doc.startViewTransition(() => flushSync(setValue)).finished.finally(() => { delete root.dataset.designwechsel; }).catch(() => {});
}

// Preserve the existing module API for consumers.
export { withTransition as mitUebergang };
export { registerPreloader as registriereVorlader };
export { navigate as navigiere };
export { useTransitionLocation as useUebergangsOrt };
export { morphSource as morphQuelle };
export { switchToDesign as wechsleDesign };

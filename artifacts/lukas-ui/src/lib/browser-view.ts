// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { ToolStep } from "@/components/tool-steps";
import { api } from "@/lib/lukas-api";

export type BrowserField = { art: string; name: string; geheim?: boolean; optionen?: string[]; gewaehlt?: number };
export type BrowserView = {
  ok: boolean; offen?: boolean; abgelaufen?: boolean; fehler?: string; url?: string; titel?: string; bild?: string | null; stand?: string; gleich?: boolean;
  breite?: number; hoehe?: number; arbeitet?: boolean; uebernommen?: boolean; feld?: BrowserField | null;
};
export type BrowserInput =
  | { art: "klick"; x: number; y: number; doppelt?: boolean } | { art: "scroll"; x: number; y: number; dx: number; dy: number }
  | { art: "text"; text: string } | { art: "taste"; taste: string } | { art: "waehle"; index: number } | { art: "gehe"; url: string } | { art: "neu" | "zurueck" }
  | { art: "wallet"; id: number; feld: string; code: string };
export type Handover = { surface: "lukas-browser"; id: string; conversationId: number; sitzung: string; grund: string; art: "anmeldung" | "code" | "captcha" | "zahlung" | "angaben"; seite?: string };

export const watchBrowser = (sitzung: string, stand?: string, signal?: AbortSignal) => api<BrowserView>("/lukas/browser/sicht", { body: { sitzung, stand }, signal });
export const takeBrowser = (sitzung: string, size: { breite: number; hoehe: number }) => api<BrowserView>("/lukas/browser/uebernahme", { body: { sitzung, an: true, ...size } });
export const returnBrowser = (sitzung: string) => api<BrowserView>("/lukas/browser/uebernahme", { body: { sitzung, an: false } });
export const operateBrowser = (sitzung: string, eingaben: BrowserInput[]) => api<BrowserView>("/lukas/browser/eingabe", { body: { sitzung, eingaben } });

/** An unchanged page comes without a picture. The last one stays. */
export const mergeView = (before: BrowserView | null, next: BrowserView): BrowserView => next.gleich && before?.bild ? { ...next, bild: before.bild } : next;

/** Fast typing and scrolling become one request instead of twenty. */
export function queueInput(queue: BrowserInput[], next: BrowserInput): BrowserInput[] {
  const last = queue.at(-1);
  if (last?.art === "text" && next.art === "text") return [...queue.slice(0, -1), { art: "text", text: last.text + next.text }];
  if (last?.art === "scroll" && next.art === "scroll") return [...queue.slice(0, -1), { ...next, dx: last.dx + next.dx, dy: last.dy + next.dy }];
  return [...queue, next];
}

/** The input of a step may be cut off in the middle. The session is its first field. */
export function browserSession(step: { tool: string; input: string } | null | undefined): string | null {
  if (step?.tool !== "browser_do") return null;
  const found = /"sitzung"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(step.input)?.[1];
  if (!found) return null;
  try { return (JSON.parse(found) as string).trim().slice(0, 200) || null; } catch { return null; }
}
export const lastSession = (steps: ToolStep[]) => steps.map(browserSession).findLast(Boolean) ?? null;

export function handoverFromSteps(steps: ToolStep[], conversationId: number | null): Handover | null {
  for (const step of [...steps].reverse()) {
    if (!step.ok || step.tool !== "browser_uebergabe") continue;
    try {
      const r = JSON.parse(step.result);
      if (r.surface === "lukas-browser" && r.conversationId === conversationId && [r.id, r.sitzung, r.grund].every(v => typeof v === "string" && v.length <= 300))
        return { ...r, seite: typeof r.seite === "string" && /^https?:\/\//i.test(r.seite) ? r.seite : undefined };
    } catch { /* Ordinary tool output is never treated as a request. */ }
  }
  return null;
}

export const KEY_NAMES: Record<string, string> = {
  Enter: "Enter", Tab: "Tab", Backspace: "Backspace", Delete: "Delete", Escape: "Escape", ArrowUp: "ArrowUp", ArrowDown: "ArrowDown",
  ArrowLeft: "ArrowLeft", ArrowRight: "ArrowRight", Home: "Home", End: "End", PageUp: "PageUp", PageDown: "PageDown",
};
export function siteName(url: string | undefined): string {
  try { return new URL(url ?? "").hostname.replace(/^www\./, ""); } catch { return ""; }
}

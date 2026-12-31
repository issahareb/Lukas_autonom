// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useSyncExternalStore } from "react";
import type { ReportFacts } from "@workspace/api-client-react";

/*
 * What is waiting for the operator, once for the whole app. The shell queries regularly
 * (‘useWaitQuest’), everyone else reads only (‘useWit’): sidebar, switch in the sidehead, Lukas’
 * face and the overview show the same number without calling the same endpoint five times.
 */
export type PendingNotice = { id: number; betreff: string; text: string; dringend: boolean; createdAt: string; veraltet?: boolean; geprueftAt?: string | null; report?: ReportFacts | null };
export type PendingApproval = { id: number; tool: string; riskTier: string; argumentsPreview: string; expiresAt: string };
export type Pending = { meldungen: PendingNotice[]; freigaben: PendingApproval[]; gesamt: { meldungen: number; freigaben: number } };

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
let currentPending: Pending | null = null;
const listener = new Set<() => void>();
const set = (w: Pending | null) => { currentPending = w; listener.forEach((h) => h()); };

/** Validate the displayed records and total together before confirming an empty queue. */
export function validInboxPage(value: unknown): value is Pending {
  const page = value as Pending | null;
  if (!page) return false;
  const validTime = (time: unknown) => typeof time === "string" && Number.isFinite(Date.parse(time));
  for (const key of ["meldungen", "freigaben"] as const) {
    const list = page[key];
    const total = page.gesamt?.[key];
    if (!Array.isArray(list) || !Number.isSafeInteger(total) || total < list.length ||
        (list.length === 0 && total !== 0)) return false;
    const ids = new Set<number>();
    for (const item of list) {
      if (!Number.isSafeInteger(item?.id) || item.id < 1 || ids.has(item.id)) return false;
      ids.add(item.id);
    }
  }
  return Number.isSafeInteger(page.gesamt.meldungen + page.gesamt.freigaben)
    && page.meldungen.every(item => typeof item.betreff === "string" && typeof item.text === "string"
      && typeof item.dringend === "boolean" && validTime(item.createdAt))
    && page.freigaben.every(item => typeof item.tool === "string" && typeof item.riskTier === "string"
      && typeof item.argumentsPreview === "string" && validTime(item.expiresAt));
}

export async function updatePending() {
  try {
    const token = localStorage.getItem("lukas_token");
    const r = await fetch(`${BASE}/api/lukas/wartet`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    const d = r.ok ? await r.json() : null;
    if (validInboxPage(d)) set(d);
  } catch { /* Keep the last known count. It does not confirm the inbox is clear. */ }
}

export function usePending() {
  return useSyncExternalStore((h) => { listener.add(h); return () => listener.delete(h); }, () => currentPending, () => currentPending);
}

export function usePendingQuery(interval = 15_000) {
  useEffect(() => {
    void updatePending();
    const t = setInterval(() => { if (!document.hidden) void updatePending(); }, interval);
    return () => clearInterval(t);
  }, [interval]);
}

export const pendingTotal = (w: Pending | null) => (w ? w.gesamt.meldungen + w.gesamt.freigaben : 0);

// Preserve the existing module API for consumers.
export type { PendingNotice as WartendeMeldung };
export type { PendingApproval as WartendeFreigabe };
export type { Pending as Wartet };
export { updatePending as aktualisiereWartet };
export { usePending as useWartet };
export { usePendingQuery as useWartetAbfrage };
export { pendingTotal as offenGesamt };

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useSyncExternalStore } from "react";

/*
 * What is waiting for the operator, once for the whole app. The shell queries regularly
 * (‘useWaitQuest’), everyone else reads only (‘useWit’): sidebar, switch in the sidehead, Lukas’
 * face and the overview show the same number without calling the same endpoint five times.
 */
export type PendingNotice = { id: number; betreff: string; text: string; dringend: boolean; createdAt: string; veraltet?: boolean; geprueftAt?: string | null };
export type PendingApproval = { id: number; tool: string; riskTier: string; argumentsPreview: string; expiresAt: string };
export type Pending = { meldungen: PendingNotice[]; freigaben: PendingApproval[]; gesamt: { meldungen: number; freigaben: number } };

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
let currentPending: Pending | null = null;
const listener = new Set<() => void>();
const set = (w: Pending | null) => { currentPending = w; listener.forEach((h) => h()); };

const valid = (d: unknown): d is Pending =>
  !!d && typeof d === "object" && Array.isArray((d as Pending).meldungen) && Array.isArray((d as Pending).freigaben) &&
  typeof (d as Pending).gesamt?.meldungen === "number";

export async function updatePending() {
  try {
    const token = localStorage.getItem("lukas_token");
    const r = await fetch(`${BASE}/api/lukas/wartet`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    const d = r.ok ? await r.json() : null;
    if (valid(d)) set(d);
  } catch { /* Die letzte gültige Zahl bleibt stehen. */ }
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

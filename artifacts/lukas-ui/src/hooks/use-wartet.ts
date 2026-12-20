// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useSyncExternalStore } from "react";

/*
 * What is waiting for the operator, once for the whole app. The shell queries regularly
 * (‘useWaitQuest’), everyone else reads only (‘useWit’): sidebar, switch in the sidehead, Lukas’
 * face and the overview show the same number without calling the same endpoint five times.
 */
export type WartendeMeldung = { id: number; betreff: string; text: string; dringend: boolean; createdAt: string; veraltet?: boolean; geprueftAt?: string | null };
export type WartendeFreigabe = { id: number; tool: string; riskTier: string; argumentsPreview: string; expiresAt: string };
export type Wartet = { meldungen: WartendeMeldung[]; freigaben: WartendeFreigabe[]; gesamt: { meldungen: number; freigaben: number } };

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
let stand: Wartet | null = null;
const hoerer = new Set<() => void>();
const setze = (w: Wartet | null) => { stand = w; hoerer.forEach((h) => h()); };

const gueltig = (d: unknown): d is Wartet =>
  !!d && typeof d === "object" && Array.isArray((d as Wartet).meldungen) && Array.isArray((d as Wartet).freigaben) &&
  typeof (d as Wartet).gesamt?.meldungen === "number";

export async function aktualisiereWartet() {
  try {
    const token = localStorage.getItem("lukas_token");
    const r = await fetch(`${BASE}/api/lukas/wartet`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    const d = r.ok ? await r.json() : null;
    if (gueltig(d)) setze(d);
  } catch { /* Die letzte gültige Zahl bleibt stehen. */ }
}

export function useWartet() {
  return useSyncExternalStore((h) => { hoerer.add(h); return () => hoerer.delete(h); }, () => stand, () => stand);
}

export function useWartetAbfrage(intervall = 15_000) {
  useEffect(() => {
    void aktualisiereWartet();
    const t = setInterval(() => { if (!document.hidden) void aktualisiereWartet(); }, intervall);
    return () => clearInterval(t);
  }, [intervall]);
}

export const offenGesamt = (w: Wartet | null) => (w ? w.gesamt.meldungen + w.gesamt.freigaben : 0);

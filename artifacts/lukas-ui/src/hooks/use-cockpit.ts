// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from "react";

/*
 * Each source for itself: one drops out, shows the others what they know. `zero` means "not
 * available", not 0.
 */
const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
const header = (): Record<string, string> => {
  const t = localStorage.getItem("lukas_token");
  return t ? { Authorization: `Bearer ${t}` } : {};
};
async function fetchForAgent(path: string) {
  const r = await fetch(`${BASE}${path}`, { headers: header() });
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
}

type PhoneStand = { neu: number; letzte: { zusammenfassung: string; created_at: string } | null; rueckrufe: number };
export type WebsiteStand = { aktiv: number; besuche: number; aufrufe: number; domain: string };
type UsageStand = { heute: number; aufrufeHeute: number; verlauf: number[] };

function useQuery<T>(load: () => Promise<T | null>, interval: number) {
  const [value, setValue] = useState<T | null>(null);
  useEffect(() => {
    let off = false;
    const run = () => { if (!document.hidden) load().then((w) => { if (!off) setValue(w); }).catch(() => {}); };
    run();
    const t = setInterval(run, interval);
    return () => { off = true; clearInterval(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interval]);
  return value;
}

function usePhoneStand() {
  return useQuery<PhoneStand>(async () => {
    const [enquiries, callbacks] = await Promise.all([
      fetchForAgent("/api/telefon/anfragen?status=neu").catch(() => null),
      fetchForAgent("/api/lukas/telefon/rueckrufe").catch(() => null),
    ]);
    if (!enquiries && !callbacks) return null;
    const rows = Array.isArray(enquiries?.rows) ? enquiries.rows : [];
    return {
      neu: typeof enquiries?.total === "number" ? enquiries.total : rows.length,
      letzte: rows[0] ? { zusammenfassung: String(rows[0].zusammenfassung ?? ""), created_at: String(rows[0].created_at ?? "") } : null,
      rueckrufe: Array.isArray(callbacks) ? callbacks.filter((r: { status?: string }) => r.status === "geplant" || r.status === "faellig").length : 0,
    };
  }, 60_000);
}

/** First own website from LUKAS_WEBSITES; without configuration there is no tile. */
export function useWebsiteStand(site?: string) {
  return useQuery<WebsiteStand>(async () => {
    const domain = site ?? (await fetchForAgent("/api/lukas/websites").catch(() => null))?.websites?.find((w: { art?: string }) => w.art === "eigen")?.domain;
    if (!domain) return null;
    const d = await fetchForAgent(`/api/lukas/websites/analytics?site=${encodeURIComponent(domain)}&days=7`);
    const s = d?.summary;
    if (!s || typeof s.sessions !== "number") return null;
    return { domain, aktiv: Number(s.active) || 0, besuche: s.sessions, aufrufe: Number(s.views) || 0 };
  }, 20_000);
}

function useUsageStand() {
  return useQuery<UsageStand>(async () => {
    const d = await fetchForAgent("/api/lukas/verbrauch");
    const days: { tag: string; gesamt: number; aufrufe: number }[] = Array.isArray(d?.tageswerte) ? d.tageswerte : [];
    if (!days.length) return { heute: 0, aufrufeHeute: 0, verlauf: [] };
    const sorted = [...days].sort((a, b) => a.tag.localeCompare(b.tag)).slice(-14);
    const today = sorted[sorted.length - 1];
    return { heute: today.gesamt || 0, aufrufeHeute: today.aufrufe || 0, verlauf: sorted.map((t) => t.gesamt || 0) };
  }, 60_000);
}

// Preserve the existing module API for consumers.
export type { PhoneStand as TelefonStand };
export type { UsageStand as VerbrauchStand };
export { usePhoneStand as useTelefonStand };
export { useUsageStand as useVerbrauchStand };

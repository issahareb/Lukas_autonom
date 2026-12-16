// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from "react";

/*
 * Die Live-Werte der Übersicht. Jede Quelle für sich: fällt eine aus, zeigen
 * die anderen weiter, was sie wissen. `null` heißt „nicht verfügbar“, nicht 0.
 */
const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
const kopf = (): Record<string, string> => {
  const t = localStorage.getItem("lukas_token");
  return t ? { Authorization: `Bearer ${t}` } : {};
};
async function holen(pfad: string) {
  const r = await fetch(`${BASE}${pfad}`, { headers: kopf() });
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
}

export type TelefonStand = { neu: number; letzte: { zusammenfassung: string; created_at: string } | null; rueckrufe: number };
export type WebsiteStand = { aktiv: number; besuche: number; aufrufe: number; domain: string };
export type VerbrauchStand = { heute: number; aufrufeHeute: number; verlauf: number[] };

function useAbfrage<T>(laden: () => Promise<T | null>, intervall: number) {
  const [wert, setWert] = useState<T | null>(null);
  useEffect(() => {
    let aus = false;
    const lauf = () => { if (!document.hidden) laden().then((w) => { if (!aus) setWert(w); }).catch(() => {}); };
    lauf();
    const t = setInterval(lauf, intervall);
    return () => { aus = true; clearInterval(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intervall]);
  return wert;
}

export function useTelefonStand() {
  return useAbfrage<TelefonStand>(async () => {
    const [anfragen, rueckrufe] = await Promise.all([
      holen("/api/telefon/anfragen?status=neu").catch(() => null),
      holen("/api/lukas/telefon/rueckrufe").catch(() => null),
    ]);
    if (!anfragen && !rueckrufe) return null;
    const rows = Array.isArray(anfragen?.rows) ? anfragen.rows : [];
    return {
      neu: typeof anfragen?.total === "number" ? anfragen.total : rows.length,
      letzte: rows[0] ? { zusammenfassung: String(rows[0].zusammenfassung ?? ""), created_at: String(rows[0].created_at ?? "") } : null,
      rueckrufe: Array.isArray(rueckrufe) ? rueckrufe.filter((r: { status?: string }) => r.status === "geplant" || r.status === "faellig").length : 0,
    };
  }, 60_000);
}

/** Erste eigene Website aus LUKAS_WEBSITES; ohne Konfiguration gibt es keine Kachel. */
export function useWebsiteStand(site?: string) {
  return useAbfrage<WebsiteStand>(async () => {
    const domain = site ?? (await holen("/api/lukas/websites").catch(() => null))?.websites?.find((w: { art?: string }) => w.art === "eigen")?.domain;
    if (!domain) return null;
    const d = await holen(`/api/lukas/websites/analytics?site=${encodeURIComponent(domain)}&days=7`);
    const s = d?.summary;
    if (!s || typeof s.sessions !== "number") return null;
    return { domain, aktiv: Number(s.active) || 0, besuche: s.sessions, aufrufe: Number(s.views) || 0 };
  }, 20_000);
}

export function useVerbrauchStand() {
  return useAbfrage<VerbrauchStand>(async () => {
    const d = await holen("/api/lukas/verbrauch");
    const tage: { tag: string; gesamt: number; aufrufe: number }[] = Array.isArray(d?.tageswerte) ? d.tageswerte : [];
    if (!tage.length) return { heute: 0, aufrufeHeute: 0, verlauf: [] };
    const sortiert = [...tage].sort((a, b) => a.tag.localeCompare(b.tag)).slice(-14);
    const heute = sortiert[sortiert.length - 1];
    return { heute: heute.gesamt || 0, aufrufeHeute: heute.aufrufe || 0, verlauf: sortiert.map((t) => t.gesamt || 0) };
  }, 60_000);
}

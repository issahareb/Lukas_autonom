// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { t as translate } from "@/lib/i18n";
/*
 * Kleiner gemeinsamer Abrufhelfer fuer die privaten Endpunkte. Der Token
 * liegt dort, wo AuthGate ihn ablegt.
 */
export const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

export function authHeaders(): Record<string, string> {
  const token = localStorage.getItem("lukas_token");
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function api<T>(pfad: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const res = await fetch(`${BASE}/api${pfad}`, {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    headers: { ...(init.body === undefined ? {} : { "Content-Type": "application/json" }), ...authHeaders() },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: init.signal,
  });
  if (res.status === 204) return undefined as T;
  const daten = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((daten as { error?: string })?.error ?? `HTTP ${res.status}`);
  return daten as T;
}

export type Profil = {
  name: string | null;
  art: "selbststaendig" | "privat" | null;
  firma: string | null;
  branche: string | null;
  website: string | null;
  ort: string | null;
  kontaktEmail: string | null;
  telefonOeffentlich: string | null;
  ueber: string | null;
  eingerichtet: boolean;
};

export type EinrichtungsStand = {
  eingerichtet: boolean;
  profil: Profil | null;
  urheber: { name: string; portfolio: string; portfolioKurz: string; zeile: string };
  anbieter: string[];
  bereiche: string[];
  firmenwissen: number;
  telefon: { eingerichtet: boolean };
};

export type WissensVorschlag = { titel: string; inhalt: string; bereich: string };
export type WissensEintrag = WissensVorschlag & {
  id: number; oeffentlich: boolean; quelle: string; quelleDetail: string | null; reihenfolge: number; createdAt: string; updatedAt: string;
};
export type ErinnerungsVorschlag = { inhalt: string; kategorie: string; wichtigkeit: number };

/** Liest eine Textdatei im Browser — der Server bekommt nur den Inhalt. */
export function leseDatei(datei: File, maxBytes = 25 * 1024 * 1024): Promise<string> {
  if (datei.size > maxBytes) return Promise.reject(new Error(translate("Die Datei ist zu groß (höchstens {v1} MB).", { v1: Math.round(maxBytes / 1024 / 1024) })));
  return datei.text();
}

/** Laedt den kompletten Export herunter (mit Token, deshalb ueber fetch statt Link). */
export async function ladeExportHerunter(): Promise<void> {
  const res = await fetch(`${BASE}/api/lukas/sicherung/export`, { headers: authHeaders() });
  if (!res.ok) throw new Error(translate("Export fehlgeschlagen (HTTP {v1})", { v1: res.status }));
  const blob = await res.blob();
  // Ein abgebrochener Export endet als ungueltiges JSON — lieber laut scheitern.
  JSON.parse(await blob.text());
  const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "lukas-export.json";
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const BEREICH_NAMEN: Record<string, string> = {
  firma: "Firma",
  angebot: "Angebot & Preise",
  referenzen: "Referenzen",
  telefon: "Telefon-Briefing",
  sonstiges: "Sonstiges",
};

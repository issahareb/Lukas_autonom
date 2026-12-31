// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { t as translate } from "@/lib/i18n";
/*
 * Small common call-up helper for the private endpoints. The token is located where AuthGate puts
 * it.
 */
export const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

export function authHeaders(): Record<string, string> {
  const token = localStorage.getItem("lukas_token");
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function api<T>(path: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const res = await fetch(`${BASE}/api${path}`, {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    headers: { ...(init.body === undefined ? {} : { "Content-Type": "application/json" }), ...authHeaders() },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: init.signal,
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string })?.error ?? `HTTP ${res.status}`);
  return data as T;
}

const known = new Map<string, { mark: string; data: unknown }>();

/**
 * For places that ask every few seconds. When nothing changed the server answers with an empty 304,
 * and the caller gets the very same object again, so that nothing is drawn anew.
 */
export async function apiIfChanged<T>(path: string, signal?: AbortSignal): Promise<T> {
  const before = known.get(path);
  const res = await fetch(`${BASE}/api${path}`, { signal, headers: { ...authHeaders(), ...(before ? { "If-None-Match": before.mark } : {}) } });
  if (res.status === 304 && before) return before.data as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string })?.error ?? `HTTP ${res.status}`);
  // Only the one that was asked for last. A long chat is not kept twice.
  known.clear();
  const mark = res.headers.get("etag");
  if (mark) known.set(path, { mark, data });
  return data as T;
}

export type Profile = {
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

export type SetupStatus = {
  eingerichtet: boolean;
  profil: Profile | null;
  urheber: { name: string; portfolio: string; portfolioKurz: string; zeile: string };
  anbieter: string[];
  bereiche: string[];
  firmenwissen: number;
  telefon: { eingerichtet: boolean };
  farbe?: string;
};

export type KnowledgeProposal = { titel: string; inhalt: string; bereich: string };
export type KnowledgeEntry = KnowledgeProposal & {
  id: number; oeffentlich: boolean; quelle: string; quelleDetail: string | null; reihenfolge: number; createdAt: string; updatedAt: string;
};
export type MemoryProposal = { inhalt: string; kategorie: string; wichtigkeit: number };

/** Read a text file in the browser — the server only gets the content. */
export function readFile(file: File, maxBytes = 25 * 1024 * 1024): Promise<string> {
  if (file.size > maxBytes) return Promise.reject(new Error(translate("The file is too large (maximum {v1} MB).", { v1: Math.round(maxBytes / 1024 / 1024) })));
  return file.text();
}

/** Downloads the complete export (with token, therefore via fetch instead of link). */
export async function downloadExport(): Promise<void> {
  const res = await fetch(`${BASE}/api/lukas/sicherung/export`, { headers: authHeaders() });
  if (!res.ok) throw new Error(translate("Export failed (HTTP {v1})", { v1: res.status }));
  const blob = await res.blob();
  // A cancelled export ends up as an unguilty JSON — preferring to fail loudly.
  JSON.parse(await blob.text());
  const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "lukas-export.json";
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const AREA_NAMES: Record<string, string> = {
  firma: "Firma",
  angebot: "Angebot & Preise",
  referenzen: "Referenzen",
  telefon: "Telefon-Briefing",
  sonstiges: "Sonstiges",
};

// Preserve the existing module API for consumers.
export type { Profile as Profil };
export type { SetupStatus as EinrichtungsStand };
export type { KnowledgeProposal as WissensVorschlag };
export type { KnowledgeEntry as WissensEintrag };
export type { MemoryProposal as ErinnerungsVorschlag };
export { readFile as leseDatei };
export { downloadExport as ladeExportHerunter };
export { AREA_NAMES as BEREICH_NAMEN };

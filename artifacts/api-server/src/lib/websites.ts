// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Welche Websites Lukas auswertet — Konfiguration, nicht Code.
 *
 * LUKAS_WEBSITES: eigene Seiten, die Ereignisse an /api/public/website-events
 * schicken. Kommagetrennt "domain:NAME_DER_TOKEN_VARIABLE", etwa
 *   LUKAS_WEBSITES="beispiel.de:BEISPIEL_ACTIVITY_TOKEN,blog.beispiel.de:BLOG_TOKEN"
 * Die Variable nennt nur, WO der Schreibtoken liegt; der Token selbst steht in
 * der genannten Variablen. So bleibt die Liste lesbar, ohne Geheimnisse.
 *
 * LUKAS_WEBSITES_EXTERN: Seiten mit eigener Auswertung, die Lukas nur liest.
 * Kommagetrennt "domain|https://…/overview|NAME_DER_TOKEN_VARIABLE". Die
 * Quelle muss das Format von externAnalyticsSchema liefern und den Token im
 * Kopf x-analytics-token annehmen; abgerufen wird mit ?days=7|30|90|180.
 *
 * Ohne beide Variablen gibt es keine Website-Auswertung, und das Werkzeug
 * lese_website_kennzahlen nennt das ehrlich.
 */
import { z } from "zod";

const DOMAIN = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/;
const VARNAME = /^[A-Z][A-Z0-9_]{0,63}$/;

export type EigeneWebsite = { domain: string; tokenVar: string };
export type ExterneWebsite = { domain: string; url: string; tokenVar: string };

export function eigeneWebsites(): EigeneWebsite[] {
  return (process.env.LUKAS_WEBSITES ?? "").split(",").map((s) => s.trim()).filter(Boolean).flatMap((eintrag) => {
    const [domain, tokenVar] = eintrag.split(":").map((t) => t.trim());
    return domain && DOMAIN.test(domain.toLowerCase()) && tokenVar && VARNAME.test(tokenVar)
      ? [{ domain: domain.toLowerCase(), tokenVar }] : [];
  });
}

export function externeWebsites(): ExterneWebsite[] {
  return (process.env.LUKAS_WEBSITES_EXTERN ?? "").split(",").map((s) => s.trim()).filter(Boolean).flatMap((eintrag) => {
    const [domain, url, tokenVar] = eintrag.split("|").map((t) => t.trim());
    let ok = false;
    try { ok = new URL(url).protocol === "https:"; } catch { ok = false; }
    return domain && DOMAIN.test(domain.toLowerCase()) && ok && tokenVar && VARNAME.test(tokenVar)
      ? [{ domain: domain.toLowerCase(), url, tokenVar }] : [];
  });
}

export function websiteListe(): Array<{ domain: string; art: "eigen" | "extern" }> {
  return [
    ...eigeneWebsites().map((w) => ({ domain: w.domain, art: "eigen" as const })),
    ...externeWebsites().map((w) => ({ domain: w.domain, art: "extern" as const })),
  ];
}

export function schreibTokenFuer(domain: string): string | undefined {
  const w = eigeneWebsites().find((e) => e.domain === domain);
  return w ? process.env[w.tokenVar] : undefined;
}

const number = z.number().finite().nonnegative();
// Alle anderen Felder der Quelle werden verworfen: hier gehen nur Summen durch.
export const externAnalyticsSchema = z.object({
  rangeDays: z.number().int().min(1).max(180),
  summary: z.object({ pageviews: number, sessions: number, avgScrollDepth: number, avgActiveSecondsPerSession: number }),
  clicks: z.array(z.object({ target: z.string().max(60), clicks: number, sessions: number })).max(100),
  forms: z.array(z.object({ kind: z.string().max(60), starts: number, attempts: number, successes: number, errors: number, startedSessions: number, successSessions: number })).max(100).default([]),
  funnel: z.object({ formStartSessions: number, formSubmitSessions: number, bookings: number }),
});

/** Gemeinsam fuer Dashboard und Werkzeug; der Token bleibt auf dem Server. */
export async function leseExterneAnalytics(domain: string, days: number) {
  const quelle = externeWebsites().find((w) => w.domain === domain);
  if (!quelle) throw new Error(`Für ${domain} ist keine externe Auswertung eingerichtet.`);
  if (![7, 30, 90, 180].includes(days)) throw new Error("Externe Auswertungen unterstützen 7, 30, 90 oder 180 Tage.");
  const token = process.env[quelle.tokenVar];
  if (!token) throw new Error(`Die Auswertung für ${domain} ist noch nicht verbunden (Token fehlt).`);
  try {
    const url = new URL(quelle.url);
    url.searchParams.set("days", String(days));
    const response = await fetch(url, {
      headers: { "x-analytics-token": token }, redirect: "error", signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error("upstream unavailable");
    const data = externAnalyticsSchema.parse(await response.json());
    if (data.rangeDays !== days) throw new Error("Unexpected analytics range");
    return { ...data, fetchedAt: new Date().toISOString() };
  } catch {
    throw new Error(`Die Messwerte für ${domain} konnten nicht geladen werden. Bitte erneut versuchen.`);
  }
}

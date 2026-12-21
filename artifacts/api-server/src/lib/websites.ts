// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libWebsitesMessages as localizedCopy } from "../locales/de";
/*
 * What websites Lukas evaluates — configuration, not code. LUKAS_WEBSITES: own pages that send
 * events to /api/public/website-events. Comage separated "domain:NAME_DER_TOKEN_VARIABLE", such as
 * LUKAS_WEBSITES="example.de:BEISPIEL_ACTIVITY_TOKEN,blog.example:de:BLOG_TOKEN" The variable only
 * indicates where the writing token is located; the token itself is in the variable mentioned. This
 * leaves the list readable, without secrets. LUKAS_WEBSITES_EXTERN: pages with own evaluation, which
 * Lukas only reads. Comage separated "domain|https://.../overview|NAME_DER_TOKEN_VARIABLE". The
 * source must provide the format of externAnalyticsSchema and accept the token in the
 * x-analytics-token header; retrieved with ?days=7|30|90|180. Without both variables, there is no
 * website evaluation, and the read_website_Kids tool calls this honest.
 */
import { z } from "zod";

const DOMAIN = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/;
const VARNAME = /^[A-Z][A-Z0-9_]{0,63}$/;

export type OwnWebsite = { domain: string; tokenVar: string };
export type ExternalWebsite = { domain: string; url: string; tokenVar: string };

export function ownWebsites(): OwnWebsite[] {
  return (process.env.LUKAS_WEBSITES ?? "").split(",").map((s) => s.trim()).filter(Boolean).flatMap((entry) => {
    const [domain, tokenVar] = entry.split(":").map((t) => t.trim());
    return domain && DOMAIN.test(domain.toLowerCase()) && tokenVar && VARNAME.test(tokenVar)
      ? [{ domain: domain.toLowerCase(), tokenVar }] : [];
  });
}

export function externalWebsites(): ExternalWebsite[] {
  return (process.env.LUKAS_WEBSITES_EXTERN ?? "").split(",").map((s) => s.trim()).filter(Boolean).flatMap((entry) => {
    const [domain, url, tokenVar] = entry.split("|").map((t) => t.trim());
    let ok = false;
    try { ok = new URL(url).protocol === "https:"; } catch { ok = false; }
    return domain && DOMAIN.test(domain.toLowerCase()) && ok && tokenVar && VARNAME.test(tokenVar)
      ? [{ domain: domain.toLowerCase(), url, tokenVar }] : [];
  });
}

export function websiteList(): Array<{ domain: string; art: "eigen" | "extern" }> {
  return [
    ...ownWebsites().map((w) => ({ domain: w.domain, art: "eigen" as const })),
    ...externalWebsites().map((w) => ({ domain: w.domain, art: "extern" as const })),
  ];
}

export function writeTokenFor(domain: string): string | undefined {
  const w = ownWebsites().find((e) => e.domain === domain);
  return w ? process.env[w.tokenVar] : undefined;
}

const number = z.number().finite().nonnegative();
// All other fields of the source are discarded: here only sums go through.
export const externalAnalyticsSchema = z.object({
  rangeDays: z.number().int().min(1).max(180),
  summary: z.object({ pageviews: number, sessions: number, avgScrollDepth: number, avgActiveSecondsPerSession: number }),
  clicks: z.array(z.object({ target: z.string().max(60), clicks: number, sessions: number })).max(100),
  forms: z.array(z.object({ kind: z.string().max(60), starts: number, attempts: number, successes: number, errors: number, startedSessions: number, successSessions: number })).max(100).default([]),
  funnel: z.object({ formStartSessions: number, formSubmitSessions: number, bookings: number }),
});

/** Common for dashboard and tool; the token remains on the server. */
export async function readExternalAnalytics(domain: string, days: number) {
  const source = externalWebsites().find((w) => w.domain === domain);
  if (!source) throw new Error(localizedCopy.readExternalAnalyticsNoExternalEvaluationSetUp(`${domain}`));
  if (![7, 30, 90, 180].includes(days)) throw new Error(localizedCopy.readExternalAnalyticsExternalEvaluationsSupportDays);
  const token = process.env[source.tokenVar];
  if (!token) throw new Error(localizedCopy.readExternalAnalyticsEvaluationNotYetConnectedToken(`${domain}`));
  try {
    const url = new URL(source.url);
    url.searchParams.set("days", String(days));
    const response = await fetch(url, {
      headers: { "x-analytics-token": token }, redirect: "error", signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error("upstream unavailable");
    const data = externalAnalyticsSchema.parse(await response.json());
    if (data.rangeDays !== days) throw new Error("Unexpected analytics range");
    return { ...data, fetchedAt: new Date().toISOString() };
  } catch {
    throw new Error(localizedCopy.readExternalAnalyticsReadingsCouldNotLoaded(`${domain}`));
  }
}

// Preserve the existing module API for consumers.
export type { OwnWebsite as EigeneWebsite };
export type { ExternalWebsite as ExterneWebsite };
export { ownWebsites as eigeneWebsites };
export { externalWebsites as externeWebsites };
export { websiteList as websiteListe };
export { writeTokenFor as schreibTokenFuer };
export { readExternalAnalytics as leseExterneAnalytics };

export { externalAnalyticsSchema as externAnalyticsSchema };

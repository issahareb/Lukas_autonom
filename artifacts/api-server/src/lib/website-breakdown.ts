// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { pool } from "@workspace/db";
import { z } from "zod";
import { libWebsiteMetricsMessages as localizedCopy } from "../locales/de";
import { externalWebsites, ownWebsites } from "./websites";
import { connectedWebsites, websiteDomain } from "./connected-websites";
import { WEBSITE_ANALYTICS_PREFIX, WEBSITE_SUMMARY_SELECT } from "./website-metrics";

export const BREAKDOWN_DAYS = [1, 7, 30, 90];
// The same question for the period before, so that a number says whether it is much or little.
// Only when counting had begun by then: half a period would look like growth.
const BEFORE_PREFIX = "WITH e AS (SELECT * FROM lukas_website_events WHERE site=$1 AND received_at >= now()-(2*$2::int * interval '1 day') AND received_at < now()-($2::int * interval '1 day') AND EXISTS (SELECT 1 FROM lukas_website_events WHERE site=$1 AND received_at < now()-(2*$2::int * interval '1 day'))) ";
type Row = Record<string, unknown>;

/** One set of queries for the dashboard and for Lukas, so both always speak about the same numbers. */
export async function websiteBreakdown(site: string, days: number) {
  const query = async (sql: string, prefix = WEBSITE_ANALYTICS_PREFIX) => (await pool.query<Row>(prefix + sql, [site, days])).rows;
  const [summary, before, pages, clicks, sections, scroll, forms, recent, devices, referrers, exits] = await Promise.all([
    query(WEBSITE_SUMMARY_SELECT),
    // Events are kept for 90 days. Nothing honest can be said about the 90 days before that.
    days * 2 <= 90 ? query(WEBSITE_SUMMARY_SELECT, BEFORE_PREFIX) : Promise.resolve<Row[]>([]),
    query(`SELECT path,count(*) views,count(DISTINCT session) visits FROM e WHERE event='page_view' GROUP BY path ORDER BY views DESC LIMIT 100`),
    query(`SELECT path,data->>'section' section,data->>'target' target,data->>'destination' destination,count(*) clicks,count(DISTINCT session) visits FROM e WHERE event='click' GROUP BY 1,2,3,4 ORDER BY clicks DESC LIMIT 150`),
    query(`SELECT path,data->>'section' section,count(DISTINCT page) FILTER(WHERE event='section_view') views,coalesce(sum((data->>'seconds')::float) FILTER(WHERE event='section_time'),0) seconds FROM e WHERE event IN ('section_view','section_time') GROUP BY 1,2 ORDER BY seconds DESC LIMIT 150`),
    query(`SELECT path,data->>'section' section,floor((data->>'depth')::float/5)*5 depth,count(*) stops,count(DISTINCT page) pages FROM e WHERE event='scroll_stop' GROUP BY 1,2,3 ORDER BY stops DESC LIMIT 150`),
    query(`, f AS (SELECT session,path,data->>'target' target,data->>'form' form,bool_or(event='form_start') started,bool_or(event='form_success') success,count(*) FILTER(WHERE event='form_attempt') attempts,count(*) FILTER(WHERE event IN ('form_error','form_invalid')) errors,(array_agg(data->>'field' ORDER BY occurred_at DESC,(data->>'order')::int DESC) FILTER(WHERE coalesce(data->>'field','')<>''))[1] field FROM e WHERE event LIKE 'form_%' GROUP BY 1,2,3,4), last_seen AS (SELECT session,max(received_at) at FROM e GROUP BY session) SELECT f.path,f.target,count(*) FILTER(WHERE started) starts,sum(attempts) attempts,count(*) FILTER(WHERE success) successes,sum(errors) errors,count(*) FILTER(WHERE started AND NOT success AND at<now()-interval '30 minutes') abandoned,count(*) FILTER(WHERE started AND NOT success AND at>=now()-interval '30 minutes') pending,array_agg(field) FILTER(WHERE started AND NOT success AND at<now()-interval '30 minutes') fields FROM f JOIN last_seen USING(session) GROUP BY 1,2 ORDER BY starts DESC`),
    query(`SELECT event,path,occurred_at at,left(session,8) visit,data FROM e WHERE event NOT IN ('engagement','section_time') ORDER BY occurred_at DESC,(data->>'order')::int DESC LIMIT 80`),
    query(`SELECT data->>'device' device,count(DISTINCT session) visits FROM e WHERE event='page_view' GROUP BY 1 ORDER BY visits DESC`),
    query(`SELECT coalesce(nullif(data->>'referrer',''),'Direkt / unbekannt') referrer,count(DISTINCT session) visits FROM e WHERE event='page_view' GROUP BY 1 ORDER BY visits DESC LIMIT 50`),
    query(`, last_seen AS (SELECT session,max(received_at) at FROM e GROUP BY session), last_page AS (SELECT DISTINCT ON (session) session,path,data FROM e WHERE event IN ('page_exit','engagement') ORDER BY session,occurred_at DESC,(data->>'order')::int DESC) SELECT path,data->>'section' section,count(*) exits,avg(coalesce((data->>'currentDepth')::float,(data->>'depth')::float)) depth FROM last_page JOIN last_seen USING(session) WHERE at<now()-interval '30 minutes' GROUP BY 1,2 ORDER BY exits DESC LIMIT 100`),
  ]);
  return { site, days, fetchedAt: new Date().toISOString(), summary: summary[0], before: Number(before[0]?.sessions) > 0 ? before[0] : null,
    pages, clicks, sections, scroll, forms, recent, devices, referrers, exits };
}

const input = z.object({
  website: z.string().min(1).max(253),
  tage: z.union([z.literal(1), z.literal(7), z.literal(30), z.literal(90)]).default(30),
}).strict();

/** Read-only details for a diagnosis. Paths, targets and sources come from visitors, so they are external content. */
export async function diagnoseWebsite(value: Record<string, unknown>): Promise<string> {
  const { website, tage } = input.parse(value);
  const sending = [...ownWebsites(), ...await connectedWebsites()].map(site => site.domain);
  const written = website.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  const domain = sending.includes(written) ? written : websiteDomain(website) ?? written;
  if (!sending.includes(domain)) {
    if (externalWebsites().some(site => site.domain === domain)) throw new Error(localizedCopy.diagnosisNotAvailable(domain));
    throw new Error(sending.length ? localizedCopy.readWebsiteMetricsUnknownWebsiteSetUpAre(sending.join(", ")) : localizedCopy.readWebsiteMetricsThereNoWebsiteEvaluationSet);
  }
  let found: Awaited<ReturnType<typeof websiteBreakdown>>;
  try { found = await websiteBreakdown(domain, tage); }
  catch { throw new Error(localizedCopy.readWebsiteMetricsWebsiteReadingsCouldNotLoaded); }
  const top = (rows: Row[], limit = 12) => rows.slice(0, limit);
  return JSON.stringify({
    website: domain, tage, fetchedAt: found.fetchedAt, zusammenfassung: found.summary, zeitraum_davor: found.before,
    seiten: top(found.pages), klicks: top(found.clicks), abschnitte: top(found.sections), scrollstopps: top(found.scroll),
    formulare: top(found.forms), ausstiege: top(found.exits), geraete: top(found.devices), herkunft: top(found.referrers),
    hinweis: localizedCopy.hintReadWebsiteRecordedPageViewsAreNot + localizedCopy.diagnosisNote,
  });
}

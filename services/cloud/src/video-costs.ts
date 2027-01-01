// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { Db } from "./db";
import { budgetSummary, spendFraction, targetEUR } from "./portfolio";

// Each session contributes its duration once, even with multiple attempts.
// The denominator for hourly spend is completed streaming time, including silence.
// Billing estimates, unresolved holds and customer-paid models stay separate.
export async function videoCosts(db: Db, owner: string) {
  const { rows } = await db.query(`
    WITH per_call AS (
      SELECT v.id,v.source,v.duration_ms,v.frames,v.jpeg_bytes,v.questions,v.details,v.ended_at,
        count(c.id) FILTER(WHERE NOT c.held) AS bookings,
        coalesce(sum(c.micros) FILTER(WHERE c.paid AND NOT c.held AND NOT c.estimated),0) AS metered,
        coalesce(sum(c.micros) FILTER(WHERE c.paid AND NOT c.held AND c.estimated),0) AS estimated,
        coalesce(sum(c.micros) FILTER(WHERE c.paid AND c.held),0) AS held,
        coalesce(sum(c.micros) FILTER(WHERE c.plan='own' AND NOT c.held),0) AS personal
      FROM video_usage v LEFT JOIN charges c ON c.video_id=v.id AND c.account_id=v.account_id
      WHERE v.started_at>=now()-interval '30 days'
      GROUP BY v.id
    )
    SELECT source,count(*)::int AS sessions,
      count(*) FILTER(WHERE ended_at IS NULL)::int AS incomplete,
      sum(duration_ms)::float8 AS duration_ms,sum(frames)::float8 AS frames,
      sum(jpeg_bytes)::float8 AS jpeg_bytes,sum(questions)::float8 AS questions,
      sum(details)::float8 AS details,sum(bookings)::float8 AS bookings,
      sum(metered)::float8/1e6 AS metered_usd,sum(estimated)::float8/1e6 AS estimated_usd,
      sum(held)::float8/1e6 AS pending_usd,sum(personal)::float8/1e6 AS personal_usd,
      (sum(metered) FILTER(WHERE ended_at IS NOT NULL))::float8 /
        nullif(count(*) FILTER(WHERE ended_at IS NOT NULL),0)/1e6 AS metered_usd_per_session,
      3.6*(sum(metered) FILTER(WHERE ended_at IS NOT NULL))::float8 /
        nullif(sum(duration_ms) FILTER(WHERE ended_at IS NOT NULL),0) AS metered_usd_per_hour
    FROM per_call GROUP BY source ORDER BY source`);
  return { days: 30, sources: rows, targetEUR, spendablePerBuyerEUR: targetEUR*spendFraction,
    utcMonth: await budgetSummary(db,owner) };
}

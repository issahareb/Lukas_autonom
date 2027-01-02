// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { randomInt } from "node:crypto";
import type { PoolClient } from "pg";
import type { Db } from "../db";

const trials: Record<string, readonly string[]> = {
  "billing-v1": ["control","comparison"],
  "value-v1": ["control","personal"],
  "timing-v1": ["welcome","success","usage","premium"],
  "renewal-v1": ["control","recap"]
};
export function currentTrial() {
  const name=process.env.LUKAS_DESK_TRIAL ?? "";
  return Object.hasOwn(trials,name) ? name : "";
}

export async function assignment(db:PoolClient,person:string) {
  const name=currentTrial();
  if (!name) return null;
  const arms=trials[name];
  // Assign before exposure. Never reassign returning accounts or accept a client arm.
  await db.query(`INSERT INTO desk_trials(person,trial,arm)
    SELECT person,$2,$3 FROM desk_options d JOIN accounts a ON a.id=d.person
    WHERE person=$1 AND research AND NOT a.ab_excluded AND NOT EXISTS (SELECT FROM desk_trials WHERE person=$1 AND trial=$2)
      AND CASE WHEN $2='renewal-v1' THEN EXISTS (SELECT FROM purchases WHERE account_id=$1
        AND environment='Production' AND expires_at>now() AND revoked_at IS NULL AND renews=true)
      ELSE NOT EXISTS(SELECT FROM purchases WHERE account_id=$1 AND environment='Production')
        AND ($2<>'timing-v1' OR a.created_at>now()-interval '24 hours') END
    FOR SHARE OF a
    ON CONFLICT DO NOTHING`,[person,name,arms[randomInt(arms.length)]]);
  return (await db.query(`SELECT t.trial,t.arm,EXISTS(SELECT FROM desk_events e
     WHERE e.person=t.person AND e.trial=t.trial AND event='hint') hinted,
     EXISTS(SELECT FROM messages m JOIN conversations c ON m.conversation_id=c.id
       WHERE c.account_id=t.person AND m.role='assistant' AND m.rating AND m.created_at>=t.entered) success
    FROM desk_trials t JOIN desk_options d USING(person) JOIN accounts a ON a.id=t.person
    WHERE t.person=$1 AND NOT a.ab_excluded AND d.research AND trial=$2 AND entered>now()-interval '30 days'`,[person,name])).rows[0] ?? null;
}

export async function logEvent(db:PoolClient,person:string,trial:string,event:string) {
  if (!trial || trial!==currentTrial() || !["hint","dismiss","view","checkout","manage","cancel","pending","error"].includes(event))
    return false;
  const result=await db.query(`INSERT INTO desk_events(person,trial,event)
    SELECT t.person,t.trial,$3 FROM desk_trials t JOIN desk_options o USING(person) JOIN accounts a ON a.id=t.person
    WHERE NOT a.ab_excluded AND t.person=$1 AND o.research AND trial=$2 AND t.entered>now()-interval '30 days'
    ON CONFLICT DO NOTHING RETURNING person`,[person,trial,event]);
  return !!result.rowCount;
}

// Aggregate only. Count aliases once and use real signed purchases, not button clicks.
// Keep immature cohorts out of denominators. A disabled renewal is not a cancellation.
export async function metrics(db:Db) {
  return (await db.query(`WITH people AS (
    SELECT t.*,
      EXISTS(SELECT FROM desk_events e WHERE e.person=t.person AND e.trial=t.trial AND event='view') viewed,
      EXISTS(SELECT FROM desk_events e WHERE e.person=t.person AND e.trial=t.trial AND event='checkout') checkout,
      EXISTS(SELECT FROM purchases p WHERE p.account_id=t.person AND p.environment='Production'
        AND p.revoked_at IS NULL AND p.first_paid_at BETWEEN t.entered AND t.entered+interval '30 days') bought,
      EXISTS(SELECT FROM purchases p WHERE p.account_id=t.person AND p.environment='Production'
        AND p.revoked_at IS NULL AND p.expires_at>now() AND p.renews=false) stopped,
      EXISTS(SELECT FROM conversations c JOIN messages m ON m.conversation_id=c.id
        WHERE c.account_id=t.person AND m.interactive AND m.role='user'
        AND m.created_at>=t.entered+interval '7 days' AND m.created_at<t.entered+interval '8 days') returned,
      (SELECT coalesce(sum(micros),0) FROM charges c WHERE c.paid AND c.account_id=t.person
        AND c.at>=t.entered AND c.at<t.entered+interval '30 days') spent
    FROM desk_trials t JOIN desk_options d USING(person) JOIN accounts a ON a.id=t.person WHERE d.research AND NOT a.ab_excluded)
    SELECT trial,arm,count(*)::int assigned,count(*) FILTER(WHERE viewed)::int views,
      count(*) FILTER(WHERE checkout)::int checkouts,
      count(*) FILTER(WHERE entered<=now()-interval '8 days')::int eligible7,
      count(*) FILTER(WHERE entered<=now()-interval '8 days' AND returned)::int day7,
      count(*) FILTER(WHERE entered<=now()-interval '30 days')::int eligible30,
      count(*) FILTER(WHERE entered<=now()-interval '30 days' AND bought)::int buyers,
      count(*) FILTER(WHERE stopped)::int nonrenewing,
      (avg(spent) FILTER(WHERE entered<=now()-interval '30 days')/1e6)::float8 AS "meanUSD"
    FROM people GROUP BY trial,arm ORDER BY trial,arm`)).rows;
}

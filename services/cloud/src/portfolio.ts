// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { Db } from "./db";

// One currency throughout the ledger (micro USD). Require an explicit, conservative
// USD per EUR rate from the operator. No guessed exchange rate or remote lookups.
import { limits, fairRoom, targetEUR, safeAmount } from "./pool-policy";
export {targetEUR,spendFraction} from "./pool-policy";

export function pooling() {
  const mode = process.env.LUKAS_POOL_MODE ?? "off";
  if (mode === "off") return;
  const rate = Number(process.env.LUKAS_POOL_USD_PER_EUR);
  if (!["shadow","enforce","auto"].includes(mode) || !Number.isFinite(rate) || rate < 0.1 || rate > 10)
    throw Error("Set LUKAS_POOL_MODE and LUKAS_POOL_USD_PER_EUR on every worker");
  return { rate, auto: mode === "auto", enforce: mode === "enforce" || mode === "auto" };
}

export async function rewardCount(db: Db, account: string) {
  const row = (await db.query<{n:number}>(`SELECT least(3,count(*))::int n FROM active_recommendations
    WHERE inviter=$1 OR newcomer=$1`,[account])).rows[0];
  return row.n;
}

// One transaction timestamp after lock acquisition, also used by the hold INSERT.
// Owner reports run inside a read-only repeatable-read transaction.
export async function portfolio(db: Db, account:string, lockedReservation=false, timestamp?:string) {
  const config=pooling();
  if (!config) return;
  if (lockedReservation && timestamp) {
    await db.query(`INSERT INTO pool_periods(month,rate)
      VALUES(date_trunc('month',$1::timestamptz AT TIME ZONE 'UTC')::date,$2)
      ON CONFLICT DO NOTHING`,[timestamp,config.rate]);
  }
  const {rows:[row]}=await db.query<{
    customers:number; exits:number; risk:number; spend:number; held:number; estimated:number;
    own:number; member:boolean; progress:number; activated:boolean; rate:number; original:number;
    prior:number; month:string;
  }>(`
    WITH moment AS (SELECT coalesce($2::timestamptz,now()) AS t),
    period AS (SELECT t,date_trunc('month',t AT TIME ZONE 'UTC')::date m FROM moment),
    active AS (
      SELECT b.* FROM period CROSS JOIN LATERAL pool_buyers(t) b
    ), totals AS (
      SELECT coalesce(sum(spend),0)::float8 spend,coalesce(sum(held),0)::float8 held,
        coalesce(sum(estimated),0)::float8 estimated,
        coalesce(sum(spend) FILTER(WHERE owner_key=$1::uuid::text),0)::float8 own
      FROM pool_totals,period WHERE month=m
    )
    SELECT totals.*,m::text AS month, (SELECT count(*)::int FROM active) customers,
      (SELECT count(*)::int FROM active WHERE leaving) exits,
      EXISTS(SELECT FROM active WHERE account_id=$1) member,
      EXISTS(SELECT FROM pool_activation) activated,
      coalesce(p.rate,$3::numeric)::float8 original,
      least(coalesce(p.rate,$3::numeric),$3::numeric,p.actual_rate)::float8 rate,
      (coalesce(p.pending_delta,0)+coalesce((SELECT sum(amount) FROM pool_meter_gaps WHERE resolved_at IS NULL),0))::float8 risk,
      coalesce((SELECT sum(held+estimated) FROM pool_totals WHERE month<m AND (held>0 OR estimated>0)),0)::float8 prior,
      (extract(epoch from ((t AT TIME ZONE 'UTC')-m::timestamp))/
       extract(epoch from (m+interval '1 month'-m::timestamp)))::float8 progress
    FROM totals CROSS JOIN period LEFT JOIN pool_periods p ON p.month=m`,[account,timestamp??null,config.rate]);
  const enforce=config.enforce && (!config.auto || row.activated || row.customers>0);
  if(config.auto && lockedReservation && !row.activated && row.customers>0)
    await db.query("INSERT INTO pool_activation DEFAULT VALUES ON CONFLICT DO NOTHING");
  const c=limits(row.customers,row.exits,row.rate,row.risk,row.spend);
  const {rows:[protection]} = c.remaining && row.customers ? await db.query<{kept:number}>(`
    WITH buyers AS (
      SELECT account_id FROM pool_buyers(coalesce($2::timestamptz,now())) WHERE account_id<>$1)
    SELECT coalesce(sum(greatest(0,$3::bigint-coalesce(s.spend,0))),0)::float8 kept
      FROM buyers b LEFT JOIN pool_totals s ON s.month=$4::date AND s.owner_key=b.account_id::text`,
    [account,timestamp??null,c.protectedShare,row.month]) : {rows:[{kept:0}]};
  const allocation=fairRoom(c,row.customers,row.progress,row.own,safeAmount(protection.kept),row.member);
  return {...config,...row,...c,...allocation,enforce};
}

export async function budgetSummary(db:Db,account:string) {
  const p=await portfolio(db,account);
  if (!p) return {mode:"off"};
  const eur=(micros:number)=>micros/1e6/p.rate;
  // Count overlapping upgrades only once. This metric is intentionally absent
  // without a verified service history. Never use historical periods for admission.
  const {rows:[history]}=await db.query<{months:number;conflicts:number;gaps:number}>(`
    WITH bounds AS (SELECT $1::date::timestamp AT TIME ZONE 'UTC' lo,
      ($1::date+interval '1 month') AT TIME ZONE 'UTC' hi),
    coverage AS (SELECT account_id,range_agg(tstzrange(greatest(starts_at,lo),least(ends_at,hi,now()),'[)')) periods
      FROM pool_service JOIN purchases USING(original_id) CROSS JOIN bounds
      WHERE account_id IS NOT NULL AND environment='Production' AND starts_at<least(hi,now()) AND ends_at>lo
      GROUP BY account_id)
    SELECT coalesce(sum(extract(epoch FROM upper(span)-lower(span))/extract(epoch FROM hi-lo)),0)::float8 months,
      (SELECT count(*)::int FROM pool_receipts WHERE conflict) conflicts,
      (SELECT count(*)::int FROM pool_meter_gaps WHERE resolved_at IS NULL) gaps
    FROM coverage CROSS JOIN bounds CROSS JOIN LATERAL unnest(periods) AS ranges(span)`,[p.month]);
  return {mode:p.enforce?"enforce":"shadow", customers:p.customers, automatic:p.auto,
    conflicts:history.conflicts, meterGaps:history.gaps, paidMonths:history.months,
    bookedPerPaidMonthEUR:history.months>0?eur(p.spend-p.held-p.estimated)/history.months:null,
    activated:p.activated, waitingForBuyer:p.auto && !p.enforce, bufferEUR:eur(p.target-p.ceiling),
    targetEUR,spendableEUR:eur(p.ceiling),rateUSDPerEUR:p.rate,initialRate:p.original,
    expectedExits:p.exits,riskEUR:eur(p.risk),priorOpenEUR:eur(p.prior),
    bookedEUR:eur(p.spend-p.held-p.estimated),estimatedEUR:eur(p.estimated),
    overSpendableEUR:eur(Math.max(0,p.spend-p.ceiling)),overTargetEUR:eur(Math.max(0,p.spend-p.target)),
    average:p.customers ? eur(p.spend)/p.customers : null,
    held:eur(p.held),left:eur(p.remaining)};
}

// Owner only. One row per activity and allowance. No identifiers, prompts or raw
// model names. Held, estimated and final charges are mutually exclusive amounts.
export async function costBreakdown(db: Db) {
  const { rows } = await db.query(`
    SELECT CASE WHEN model='computer' THEN 'computer'
                WHEN model='infrastructure' THEN 'infrastructure'
                WHEN model='provider-fee' THEN 'fees'
                WHEN video_id IS NOT NULL THEN 'video'
                WHEN model='openai:gpt-image-2.6-flare' THEN 'edit'
                WHEN background THEN 'background'
                WHEN pot='search' THEN 'search'
                WHEN model LIKE '%:%' THEN 'ai' ELSE 'other' END AS activity,
           CASE WHEN pot IN ('strong','instant','search','reserve') THEN pot ELSE 'other' END AS bucket,
           coalesce(sum(micros) FILTER (WHERE NOT held AND NOT estimated),0)::float8 / 1000000 AS booked,
           coalesce(sum(micros) FILTER (WHERE NOT held AND estimated),0)::float8 / 1000000 AS estimated,
           coalesce(sum(micros) FILTER (WHERE held),0)::float8 / 1000000 AS pending,
           coalesce(sum(input) FILTER (WHERE NOT held),0)::float8 AS fresh,
           coalesce(sum(cached) FILTER (WHERE NOT held),0)::float8 AS cached,
           coalesce(sum(output) FILTER (WHERE NOT held),0)::float8 AS output
    FROM charges WHERE paid
      AND at >= (date_trunc('month',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')
      AND at < ((date_trunc('month',now() AT TIME ZONE 'UTC')+interval '1 month') AT TIME ZONE 'UTC')
    GROUP BY 1,2 ORDER BY 1,2`);
  return rows;
}


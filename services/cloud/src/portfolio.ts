// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { modalSummary } from "./modal-budget";
import type { Db } from "./db";

// One currency throughout the ledger (micro USD). Require an explicit, conservative
// USD per EUR rate from the operator. No guessed exchange rate or remote lookups.
import { limits, flexibleRoom, distributeIdle, fairRoom, sharedRoom, targetEUR, safeAmount } from "./pool-policy";
export {targetEUR,spendFraction} from "./pool-policy";

export function pooling() {
  const mode = process.env.LUKAS_POOL_MODE ?? "off";
  if (mode === "off") return;
  const rate = Number(process.env.LUKAS_POOL_USD_PER_EUR);
  if (!["shadow","enforce","auto"].includes(mode) || !Number.isFinite(rate) || rate < 0.1 || rate > 10)
    throw Error("Set LUKAS_POOL_MODE and LUKAS_POOL_USD_PER_EUR on every worker");
  const prelaunch=mode==="auto" ? safeAmount(Number(process.env.LUKAS_POOL_PRELAUNCH_MICROS ?? 0)) : 0;
  return { rate, prelaunch, auto: mode === "auto", enforce: mode === "enforce" || mode === "auto" };
}

export async function rewardCount(db: Db, account: string) {
  const row = (await db.query<{n:number}>(`SELECT least(3,count(*))::int n FROM active_recommendations
    WHERE inviter=$1 OR newcomer=$1`,[account])).rows[0];
  return row.n;
}

// Publish interest before taking the global lock so other replicas see
// competing requests. Expiry is deliberately short and cannot create credit.
export async function registerDemand(db:Db,account:string,maximum:number,rate:number) {
  if(!Number.isSafeInteger(maximum) || maximum<=0) return;
  const r=await db.query(`INSERT INTO pool_waiters(account_id,until_at)
    SELECT a.id,clock_timestamp()+interval '30 seconds' FROM accounts a
    LEFT JOIN pool_live l ON l.account_id=a.id CROSS JOIN pool_cache c
    WHERE a.id=$1 AND a.stopped_at IS NULL AND
      $2::numeric+coalesce(l.own,0)>CASE WHEN c.dirty THEN floor(7200000*$3::numeric) ELSE floor(7200000*c.applied) END
    ON CONFLICT(account_id) DO UPDATE SET until_at=excluded.until_at
      WHERE pool_waiters.until_at<clock_timestamp()+interval '15 seconds'
    RETURNING account_id`,[account,maximum,rate]);
  // One short collection round only when first entering the shared tier.
  if(r.rowCount) await new Promise(resolve=>setTimeout(resolve,12));
}

export async function portfolio(db: Db, account:string, lockedReservation=false, timestamp?:string, paidPlan=true) {
  const config=pooling();
  if (!config) return;
  const hot=lockedReservation && !!timestamp;
  if(hot) {
    await db.query(`INSERT INTO pool_periods(month,rate)
      VALUES(date_trunc('month',$1::timestamptz AT TIME ZONE 'UTC')::date,$2)
      ON CONFLICT DO NOTHING`,[timestamp,config.rate]);
    await db.query(`SELECT pool_refresh($1::timestamptz,least(p.rate,$2::numeric,p.actual_rate))
      FROM pool_periods p WHERE month=date_trunc('month',$1::timestamptz AT TIME ZONE 'UTC')::date`,
      [timestamp,config.rate]);
  }
  // Reports never write. Warm admission reads the materialized balances
  // and active claimants without scanning a month of journal entries.
  const source=hot ? `
    facts AS (SELECT c.members customers,c.leaving exits,c.spent::float8 used,
       c.applied::float8 fx,c.kept::float8 kept,c.floor_amount::float8 floor_amount,
       coalesce(l.own,0)::float8 own,l.account_id IS NOT NULL member,l.starts,l.ends
       FROM pool_cache c LEFT JOIN pool_live l ON l.account_id=$1)
    ` : `
    buyers AS (
      SELECT b.*,l.used,l.opening,coalesce((SELECT sum(micros) FROM charges c WHERE c.paid AND NOT c.operator_computer
        AND c.account_id=b.account_id AND c.at>=b.starts AND c.at<b.ends),0) own
      FROM period CROSS JOIN LATERAL pool_members_at(t) b JOIN pool_lots l ON l.id=b.lot
    ), basis AS (SELECT least(period.current_rate,(SELECT min(opening) FROM buyers)) fx FROM period),
    protection AS (SELECT fx,ceil(floor(floor(8000000*fx)*9/10)*0.75) f FROM basis),
    facts AS (SELECT count(*)::int customers,count(*) FILTER(WHERE leaving)::int exits,
      coalesce(sum(used),0)::float8 used,(SELECT fx FROM protection)::float8 fx,
      coalesce(sum(greatest(0,(SELECT f FROM protection)-own)),0)::float8 kept,
      (SELECT f FROM protection)::float8 floor_amount,
      coalesce(max(own) FILTER(WHERE account_id=$1),0)::float8 own,
      count(*) FILTER(WHERE account_id=$1)>0 member,
      max(starts) FILTER(WHERE account_id=$1) starts,max(ends) FILTER(WHERE account_id=$1) ends FROM buyers)
    `;
  const {rows:[row]}=await db.query<{
    customers:number; exits:number; risk:number; spend:number; held:number; estimated:number;
    own:number; member:boolean; progress:number; activated:boolean; rate:number; original:number;
    prior:number; month:string; used:number; debt:number; kept:number; floor_amount:number;
    legacy:boolean; releasable:number; peers:number; shared:number; serviceRate:number;
  }>(`WITH moment AS (SELECT coalesce($2::timestamptz,now()) t),
    dates AS (SELECT t,date_trunc('month',t AT TIME ZONE 'UTC')::date m FROM moment),
    period AS (SELECT dates.*,coalesce(p.rate,$3::numeric) original,
       least(p.rate,$3::numeric,p.actual_rate) current_rate FROM dates LEFT JOIN pool_periods p ON p.month=m),
    ${source}
    SELECT customers,exits,used,kept,floor_amount,own,member,fx AS "serviceRate",
      m::text AS month,original::float8 original,current_rate::float8 rate,
      EXISTS(SELECT FROM pool_activation) activated,
      CASE WHEN customers=0 THEN EXISTS(SELECT FROM purchases WHERE environment='Production'
        AND revoked_at IS NULL AND expires_at>t AND
        (paid_transaction IS NULL OR paid_from IS NULL OR paid_until IS NULL)) ELSE false END legacy,
      (coalesce((SELECT sum(pending_delta) FROM pool_periods WHERE pending_delta>0),0)
       +coalesce((SELECT sum(amount) FROM pool_meter_gaps WHERE NOT operator_computer AND resolved_at IS NULL),0)
       +coalesce((SELECT sum(amount) FROM pool_risks WHERE NOT operator_computer AND cleared_by IS NULL),0))::float8 risk,
      coalesce((SELECT sum(amount) FROM pool_draws WHERE lot IS NULL),0)::float8 debt,
      CASE WHEN ends>starts THEN (extract(epoch from t-starts)/extract(epoch from ends-starts))::float8 ELSE 0 END progress,
      ${hot ? `0::float8 spend,0::float8 held,0::float8 estimated,0::float8 prior` : `
       coalesce((SELECT sum(spend) FROM pool_totals WHERE month=m),0)::float8 spend,
       coalesce((SELECT sum(held) FROM pool_totals WHERE month=m),0)::float8 held,
       coalesce((SELECT sum(estimated) FROM pool_totals WHERE month=m),0)::float8 estimated,
       coalesce((SELECT sum((held+estimated)/least(pp.rate,pp.actual_rate,$3::numeric))
         FROM pool_totals tot LEFT JOIN pool_periods pp USING(month)
         WHERE tot.month<m AND (held>0 OR estimated>0)),0)::float8 prior`},
       peers,shared,
       -- Only scan live service balances when the unprotected balance is
       -- tight. Each donor has its own service clock, including annual plans.
       -- Keep future protection and at least half the opening floor. A
       -- pending request, a new period or recent spending reduces the release.
       CASE WHEN member AND customers>1 AND exits=0 AND
         customers*floor(floor(8000000*fx)*9/10)-used-kept < 36000000*fx*greatest(1,peers)
       THEN (SELECT coalesce(sum(greatest(0,least(floor(elapsed.amount/2),
                   floor(elapsed.amount)-d.own))),0)::float8
             FROM ${hot ? "pool_live" : "buyers"} d
             CROSS JOIN LATERAL (SELECT facts.floor_amount::numeric *
               least(1::numeric,greatest(0::numeric,extract(epoch FROM period.t-d.starts) /
                 nullif(extract(epoch FROM d.ends-d.starts),0))) amount) elapsed
             WHERE d.account_id<>$1 AND d.own<facts.floor_amount
               AND d.starts<=period.t AND d.ends>period.t AND d.ends>d.starts
               AND NOT EXISTS(SELECT FROM pool_waiters w
                 WHERE w.account_id=d.account_id AND w.until_at>period.t))
       ELSE 0::float8 END AS releasable
    FROM period CROSS JOIN facts CROSS JOIN LATERAL (
     SELECT count(*)::int peers,coalesce(sum(greatest(0,a.own-facts.floor_amount)),0)::float8 shared
       FROM pool_waiters w JOIN pool_live a USING(account_id)
       WHERE w.until_at>period.t AND EXISTS(SELECT FROM pool_waiters me WHERE me.account_id=$1 AND me.until_at>period.t)
    ) q`,[account,timestamp??null,config.rate]);
  const waiting=config.auto && !row.activated && !row.customers && !row.legacy;
  const enforce=config.enforce;
  const bound=safeAmount(row.used+row.debt);
  // Known cancellations have already paid for this slot. Only a refund removes it.
  const c=limits(row.customers,0,row.serviceRate,row.risk,bound);
  const kept=Math.max(0,row.kept-(row.member?Math.max(0,row.floor_amount-row.own):0));
  let allocation=fairRoom(c,row.customers,row.progress,row.own,safeAmount(kept),row.member);
  if(row.member) allocation.room=sharedRoom(allocation.room,row.own,row.floor_amount,c.remaining,
    row.kept,row.peers,row.shared);
  if (enforce && !waiting && !row.legacy) allocation=distributeIdle(c,allocation,row);
  const flexible=paidPlan && enforce && !waiting && !row.legacy
    ? flexibleRoom(c,allocation,row) : {...allocation,released:0};
  allocation={room:flexible.room,extra:flexible.extra};
  const launchLeft=waiting ? Math.max(0,config.prelaunch-bound-row.risk) : 0;
  if(waiting) allocation.room=launchLeft;
  return {...config,...row,...c,...allocation,released:flexible.released,waiting,launchLeft,enforce,bound};
}

export async function budgetSummary(db:Db,account:string) {
  const p=await portfolio(db,account);
  const modal = await modalSummary(db);
  if (!p) return {mode:"off", ...(modal ? { modal } : {})};
  const funded=(value:number)=>value/1e6/p.serviceRate;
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
      (SELECT count(*)::int FROM pool_meter_gaps WHERE NOT operator_computer AND resolved_at IS NULL) gaps
    FROM coverage CROSS JOIN bounds CROSS JOIN LATERAL unnest(periods) AS ranges(span)`,[p.month]);
  return {...(modal ? { modal } : {}), mode:p.enforce?"enforce":"shadow", customers:p.customers, automatic:p.auto,
    conflicts:history.conflicts, meterGaps:history.gaps, paidMonths:history.months,
    bookedPerPaidMonthEUR:history.months>0?eur(p.spend-p.held-p.estimated)/history.months:null,
    activated:p.activated, waitingForBuyer:p.waiting, bufferEUR:funded(p.target-p.ordinary),
    serviceRate:p.serviceRate,serviceBoundEUR:funded(p.bound),unfundedEUR:funded(p.debt),
    prelaunchLeftEUR:eur(p.launchLeft),legacyBlocked:p.legacy,riskReductionEUR:funded(p.ordinary-p.ceiling),
    temporaryRoomFromProtectionEUR:funded(p.released),
    protectedRemainingEUR:funded(p.kept),discretionaryRemainingEUR:funded(Math.max(0,p.remaining-p.kept)),
    targetEUR,spendableEUR:funded(p.ceiling),rateUSDPerEUR:p.rate,initialRate:p.original,
    expectedExits:p.exits,riskEUR:eur(p.risk),priorOpenEUR:p.prior/1e6,
    bookedEUR:eur(p.spend-p.held-p.estimated),estimatedEUR:eur(p.estimated),
    overSpendableEUR:funded(Math.max(0,p.bound-p.ceiling)),overTargetEUR:funded(Math.max(0,p.bound-p.target)),
    average:p.customers ? eur(p.spend)/p.customers : null,
    held:eur(p.held),left:funded(p.remaining)};
}

// Owner only. One row per activity and allowance. No identifiers, prompts or raw
// model names. Held, estimated and final charges are mutually exclusive amounts.
export async function costBreakdown(db: Db) {
  const { rows } = await db.query(`
    SELECT CASE WHEN model IN ('speech-input','speech-output','live-audio','telephony','live-video','video-traffic','storage','background-service') THEN model
                WHEN model ILIKE '%:gpt-live-%' OR model ILIKE '%:gpt-realtime%' THEN 'live-audio'
                WHEN model ILIKE '%:whisper%' OR model ILIKE '%transcribe%' THEN 'speech-input'
                WHEN model ILIKE '%:tts-%' OR model ILIKE '%-tts' THEN 'speech-output'
                WHEN operator_computer THEN 'operator-computer'
                WHEN model='computer' THEN 'computer'
                WHEN model='infrastructure' THEN 'infrastructure'
                WHEN model='provider-fee' THEN 'fees'
                WHEN video_id IS NOT NULL THEN 'video'
                WHEN model='openai:gpt-image-2.6-flare' THEN 'edit'
                WHEN pot='search' THEN 'search'
                WHEN background THEN 'background'
                WHEN model LIKE '%:%' THEN 'ai' ELSE 'other' END AS activity,
           CASE WHEN pot IN ('strong','instant','search','reserve') THEN pot ELSE 'other' END AS bucket,
           coalesce(background,false) AS background,
           count(*)::int AS entries,
           coalesce(sum(micros),0)::text AS "boundMicros",
           coalesce(sum(micros) FILTER (WHERE NOT held AND NOT estimated),0)::float8 / 1000000 AS booked,
           coalesce(sum(micros) FILTER (WHERE NOT held AND estimated),0)::float8 / 1000000 AS estimated,
           coalesce(sum(micros) FILTER (WHERE held),0)::float8 / 1000000 AS pending,
           coalesce(sum(input) FILTER (WHERE NOT held),0)::float8 AS fresh,
           coalesce(sum(cached) FILTER (WHERE NOT held),0)::float8 AS cached,
           coalesce(sum(output) FILTER (WHERE NOT held),0)::float8 AS output
    FROM charges WHERE paid
      AND at >= (date_trunc('month',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')
      AND at < ((date_trunc('month',now() AT TIME ZONE 'UTC')+interval '1 month') AT TIME ZONE 'UTC')
    GROUP BY 1,2,3 ORDER BY 1,2,3`);
  return rows;
}

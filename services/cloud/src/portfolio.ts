// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { Db } from "./db";

// One currency throughout the ledger (micro USD). Require an explicit, conservative
// USD per EUR rate from the operator. No guessed exchange rate or remote lookups.
export const targetEUR = 8;
export const spendFraction = 0.90;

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

// No carry over to another UTC month. Count customers once across their devices,
// upgrades and renewals. All metered paid spend, including guests and open holds,
// comes out of the same budget. Never add a referral to the denominator.
export async function portfolio(db: Db, account: string, lockedReservation = false) {
  const config = pooling();
  if (!config) return;
  const {rows:[row]} = await db.query<{customers:number;spend:number;held:number;own:number;member:boolean;progress:number;activated:boolean}>(`
    WITH period AS (SELECT date_trunc('month',now() AT TIME ZONE 'UTC') AS start),
    buyers AS (SELECT DISTINCT account_id FROM purchases WHERE account_id IS NOT NULL AND environment='Production'
      AND expires_at>now() AND revoked_at IS NULL AND first_paid_at<=now()),
    totals AS (SELECT coalesce(sum(micros),0)::float8 spend,
      coalesce(sum(micros) FILTER (WHERE held),0)::float8 held,
      coalesce(sum(micros) FILTER (WHERE account_id=$1),0)::float8 own
      FROM charges,period WHERE paid AND at >= (period.start AT TIME ZONE 'UTC')
        AND at < ((period.start+interval '1 month') AT TIME ZONE 'UTC'))
    SELECT totals.*, (SELECT count(*)::int FROM buyers) customers,
      EXISTS(SELECT 1 FROM pool_activation) activated,
      EXISTS(SELECT 1 FROM buyers WHERE account_id=$1) member,
      (extract(epoch from ((now() AT TIME ZONE 'UTC')-period.start))/
       extract(epoch from (period.start+interval '1 month'-period.start)))::float8 progress
    FROM totals,period`,[account]);
  // Only a paid reservation under the global transaction lock may switch modes.
  // Reports and preflight reads never write. This latch survives UTC rollovers.
  const enforce = config.enforce && (!config.auto || row.activated || row.customers > 0);
  if (config.auto && lockedReservation && !row.activated && row.customers > 0) {
    await db.query("INSERT INTO pool_activation DEFAULT VALUES ON CONFLICT DO NOTHING");
  }
  const unit=Math.floor(targetEUR*1_000_000*config.rate);
  // Ten percent is held back for metering lag, retries and final machine charges.
  const ceiling=Math.floor(unit*row.customers*spendFraction);
  const remaining=Math.max(0,ceiling-row.spend);
  const base=Math.floor(unit*spendFraction);
  // Release unused funds gradually. Protect a declining share for each OTHER
  // subscriber, calculated on their actual spend, not their subscription tier.
  let room=remaining, extra=0;
  if (remaining && row.customers) {
    const floor=Math.ceil(base*0.75*(1-row.progress));
    const {rows:[protection]}=await db.query<{kept:number}>(`
      WITH buyers AS (SELECT DISTINCT account_id FROM purchases WHERE account_id IS NOT NULL AND environment='Production'
        AND expires_at>now() AND revoked_at IS NULL AND first_paid_at<=now() AND account_id<>$1)
      SELECT coalesce(sum(greatest(0,$2::bigint-coalesce(s.used,0))),0)::float8 kept
      FROM buyers b LEFT JOIN (SELECT account_id,sum(micros) used FROM charges
        WHERE paid AND at>=date_trunc('month',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
        GROUP BY account_id) s USING(account_id)`,[account,floor]);
    room=Math.max(0,remaining-protection.kept);
    if (row.member && row.customers>1) {
      // Only surplus above the remaining pro-rata pace buys extra strong usage.
      // Total allowance (including already consumed surplus) must not disappear twice.
      const surplus=Math.max(0,remaining-ceiling*(1-row.progress));
      extra=Math.floor(Math.min(base*0.5,surplus/row.customers+Math.max(0,row.own-base)));
      room=Math.min(room,Math.max(0,base+Math.floor(base*row.progress*1.5)+extra-row.own));
    }
  }
  return {...row, ...config, enforce, room, extra, remaining, ceiling};
}

export async function budgetSummary(db:Db,account:string) {
  const p=await portfolio(db,account);
  if (!p) return {mode:"off"};
  return {mode:p.enforce?"enforce":"shadow", customers:p.customers, automatic:p.auto,
    waitingForBuyer:p.auto && !p.enforce, bufferEUR:p.customers*targetEUR*(1-spendFraction),
    targetEUR, spendableEUR:p.ceiling/1e6/p.rate, rateUSDPerEUR:p.rate,
    overSpendableEUR:Math.max(0,p.spend-p.ceiling)/1e6/p.rate,
    average:p.customers ? p.spend/1e6/p.rate/p.customers : null,
    held:p.held/1e6/p.rate, left:p.remaining/1e6/p.rate};
}

// Owner only. One row per activity and allowance. No identifiers, prompts or raw
// model names. Held, estimated and final charges are mutually exclusive amounts.
export async function costBreakdown(db: Db) {
  const { rows } = await db.query(`
    SELECT CASE WHEN video_id IS NOT NULL THEN 'video'
                WHEN model='openai:gpt-image-2.6-flare' THEN 'edit'
                WHEN background THEN 'background'
                WHEN pot='search' THEN 'search' ELSE 'other' END AS activity,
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

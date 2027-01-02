// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * What a plan may use. The unit is what the models really cost (micro-USD), not a number of
 * messages: a short question takes little of the month, an hour of coding takes much.
 *
 * NOBODY MAY COST MORE THAN THEY BRING IN (docs/cloud-plans.md). Of 19.99 EUR a month, 14.28 EUR remain
 * after 19 % VAT and Apple's 15 %. Pro may cost 10 EUR of it and Max 16 EUR of 28.56 EUR, plus 1 EUR so that
 * short answers never stop. The limits are amounts of money, so a higher price means fewer answers, not a loss.
 *
 * A paid month has no locks by hour or week. It is divided so that it cannot be gone in one evening:
 *
 *   strong    the models for demanding work, and the computer. They may take what the other two leave.
 *   instant   the small model. Its share is safe from the strong ones, and it may use whatever is left.
 *   search    a number of web searches.
 *   reserve   after all that: half of it at once, the rest hour by hour until the month is over.
 */
import { createHash } from "node:crypto";
import { idleMicros, operatorComputers } from "./computer-budget";
import { finish } from "./settlement";
import type pg from "pg";
import { pooling, portfolio, registerDemand, rewardCount } from "./portfolio";
import { inTransaction, type Db } from "./db";

export type PlanName = "free" | "pro" | "max";
type Window = { micros: number; seconds: number };
export type Pot = "strong" | "instant" | "search" | "reserve";
type Month = { micros: number; /** Kept free for the small model. */ instant: number; searches: number; reserve: number; /** What planned jobs may take of it. */ background: number };
export type Plan = {
  name: PlanName;
  title: string;
  /** Free has a day and a week, a paid plan has a month. */
  windows?: { session: Window; week: Window };
  month?: Month;
  /** Turns at the same time, rounds of one turn, stored files. */
  turns: number;
  rounds: number;
  storage: number;
  messageFiles: number;
  /** Demanding tasks go to a premium model. */
  premium: boolean;
  /** Planned jobs at the same time. */
  jobs: number;
  /** A computer of one's own. */
  computer: boolean;
};
const DAY = 86_400, MB = 1024 * 1024;
/** One search at Brave, in micro-USD. */
const SEARCH = 5_000;
export const PLANS: Record<PlanName, Plan> = {
  free: { name: "free", title: "Free", windows: { session: { micros: 50_000, seconds: DAY }, week: { micros: 150_000, seconds: 7 * DAY } }, turns: 1, rounds: 4, storage: 50 * MB, messageFiles: 4 * MB, premium: false, jobs: 0, computer: false },
  pro: { name: "pro", title: "Pro", month: { micros: 10_600_000, instant: 2_100_000, searches: 300, reserve: 1_000_000, background: 3_000_000 }, turns: 3, rounds: 10, storage: 1024 * MB, messageFiles: 20 * MB, premium: true, jobs: 10, computer: true },
  max: { name: "max", title: "Max", month: { micros: 17_000_000, instant: 3_150_000, searches: 500, reserve: 1_000_000, background: 6_000_000 }, turns: 5, rounds: 14, storage: 5 * 1024 * MB, messageFiles: 20 * MB, premium: true, jobs: 25, computer: true },
};
/** Everything an account with this plan can cost in a month. */
export const ceiling = (plan: PlanName) => { const { month } = PLANS[plan]; return month ? month.micros + month.reserve : 0; };
/** What an invitation is worth when nobody named an amount: the part of a month that its days are. */
export const worth = (plan: PlanName, days: number) => Math.round(ceiling(plan) * Math.min(1, Math.max(0.35, days / 30)));
const strongest = (month: Month) => month.micros - month.instant - month.searches * SEARCH;
/** Part of the models for demanding work that a price takes, in percent. `part`: how much of a whole month the account has. */
export const percentOf = (plan: Plan, micros: number, part = 1) => micros / (strongest(plan.month!) * part) * 100;
/** From here on somebody has to say yes before the most expensive model works. */
export const ASKS_BELOW = 20;
/** How much more than Free, so that the app does not promise a number of its own. */
export const factor = (plan: Plan) => plan.month ? Math.round(plan.month.micros / (PLANS.free.windows!.week.micros * 365.25 / 12 / 7)) : 1;
const RANK: PlanName[] = ["free", "pro", "max"];
export const isPlan = (value: unknown): value is PlanName => RANK.includes(value as PlanName);
export const better = (a: PlanName, b: PlanName) => (RANK.indexOf(a) >= RANK.indexOf(b) ? a : b);

/** Product IDs in App Store Connect. The price lives there, not here. */
export const PRODUCTS: Record<string, PlanName> = {
  "digital.hareb.lukas.pro.month": "pro", "digital.hareb.lukas.pro.year": "pro",
  "digital.hareb.lukas.max.month": "max", "digital.hareb.lukas.max.year": "max",
};

export type WindowState = { leftPercent: number; resetsAt: string; seconds: number };
export type Standing = {
  plan: Plan; until?: Date;
  session?: WindowState; week?: WindowState;
  /** Of the strong models. `lastsUntil`: at this pace they are used up before the month is over. */
  month?: WindowState & { lastsUntil?: string };
  searches?: { left: number; total: number };
  /** Only the reserve is left. */
  saving: boolean;
  /** How much of the month of the plan the account has. More than 1 for an invitation with a larger amount. */
  part: number;
  /** What is left for each kind of work, in micro-USD. */
  left: Record<Pot | "background", number> & { paidRoom?:number };
  /** Set when nothing works right now, not even a short answer. */
  goesOnAt?: string;
  quota?: string;
  /** 50, 80 or 100: how much of the month is used, once each, for the person to hear about it. */
  news?: number;
};
type Found = { plan: Plan; invited?: true; temporary?: true; until?: Date; purchase?: string; /** An invitation can be worth less or more than the month of its plan. */ share: number };

/** The plan of this moment: the best of a grant, an invitation and a purchase that still run. */
export async function planOf(db: Db, account: string, grants: ReadonlyMap<string, PlanName>): Promise<Found> {
  const bought = await db.query<{ plan: PlanName; expires_at: Date; original_id: string }>(
    "SELECT plan, expires_at, original_id FROM purchases WHERE account_id=$1 AND revoked_at IS NULL AND expires_at>pool_now() ORDER BY plan='max' DESC, expires_at DESC LIMIT 1", [account]);
  let name: PlanName = bought.rows[0]?.plan ?? "free", until: Date | undefined = bought.rows[0]?.expires_at, purchase: string | undefined = bought.rows[0]?.original_id, share = 1;
  let redeemed = false;
  const invited = await db.query<{ plan: PlanName; ends_at: Date; redeemed_at: Date | null; days: number; micros: number | null }>(
    "SELECT plan, ends_at, redeemed_at, days, micros::float8 AS micros FROM invites WHERE account_id=$1 AND revoked_at IS NULL AND ends_at>pool_now() ORDER BY plan='max' DESC, ends_at DESC LIMIT 1", [account]);
  for (const { plan, ends_at, redeemed_at, days, micros } of invited.rows) if (plan !== name && better(plan, name) === plan) { name = plan; redeemed = !!redeemed_at; until = ends_at; purchase = undefined; share = (micros ?? worth(plan, days)) / ceiling(plan); }
  if (grants.size) {
    // Only an address that was proven counts, never a name somebody typed.
    const own = await db.query<{ subject: string }>("SELECT subject FROM identities WHERE account_id=$1 AND provider='email'", [account]);
    for (const { subject } of own.rows) {
      const granted = grants.get(subject);
      if (granted && better(granted, name) === granted && granted !== name) { name = granted; redeemed = false; until = undefined; purchase = undefined; share = 1; }
    }
  }
  // A temporary upgrade never replaces an equal or stronger entitlement.
  // Keep the verified identity bound to the original account throughout the grant.
  if (name !== "max") {
    const { rows: [trial] } = await db.query<{ plan: "pro" | "max"; ends_at: Date }>(
      `SELECT t.plan,t.ends_at FROM temporary_plans t JOIN identities i
         ON i.account_id=t.account_id AND i.provider='email' AND i.subject=t.email
       WHERE t.account_id=$1 AND t.revoked_at IS NULL AND t.ends_at>pool_now()
       ORDER BY t.plan='max' DESC,t.ends_at DESC LIMIT 1`, [account]);
    if (trial && trial.plan !== name && better(trial.plan,name) === trial.plan)
      return { plan: PLANS[trial.plan], until: trial.ends_at, share: 1, temporary: true };
  }
  return { plan: PLANS[name], share, ...(redeemed ? { invited: true as const } : {}), ...(until ? { until } : {}), ...(purchase ? { purchase } : {}) };
}

/**
 * Day, week and month start with the first question. `begin` opens them, and only `hold` does that, under
 * the lock of the account. Reading alone never starts one.
 */
export async function standing(db: Db, account: string, grants: ReadonlyMap<string, PlanName>, begin = false, lockedReservation = false, timestamp?:string): Promise<Standing> {
  return standingFor(db, account, await planOf(db, account, grants), begin, lockedReservation, timestamp);
}

// Only a redeemed, unexpired invitation or a verified temporary entitlement
// has an expiry without a purchase. Permanent grants and Free never qualify.
export function operatorEntitlement(found: Found) {
  return found.plan.computer && !!found.until && !found.purchase && !!(found.invited || found.temporary);
}

async function standingFor(db: Db, account: string, found: Found, begin: boolean,
    lockedReservation: boolean, timestamp?: string, independentOfPool = false): Promise<Standing> {
  const bonus = await rewardCount(db,account) * 0.05;
  const shared = !independentOfPool && pooling()?.enforce ? await portfolio(db,account,lockedReservation,timestamp,!!found.purchase) : undefined;
  const month = found.plan.month;
  const state = month
    ? await monthly(db,account,found,{...month,
        // Pool extras expand the flexible monthly amount (including strong).
        // Keep instant, search, background and emergency reserves distinct.
        micros:month.micros + Math.floor(month.instant*bonus) + (shared?.extra ?? 0),
        instant:month.instant + Math.floor(month.instant*bonus)},begin)
    : await windowed(db,account,found,begin,bonus);
  if (shared?.enforce) state.left.paidRoom=shared.room;
  return state;
}

const iso = (time: number) => new Date(time).toISOString();
const percent = (left: number, of: number) => Math.round((Math.max(0, left) / of) * 1000) / 10;

async function windowed(db: Db, account: string, { plan }: Found, begin: boolean, bonus:number): Promise<Standing> {
  const grow = (w:Window) => ({...w,micros:Math.round(w.micros*(1+bonus))});
  const session=grow(plan.windows!.session), week=grow(plan.windows!.week), sizes = [session.seconds, week.seconds];
  if (begin) await db.query(
    `UPDATE accounts SET session_start=CASE WHEN session_start+make_interval(secs=>$2)>pool_now() THEN session_start ELSE pool_now() END,
       week_start=CASE WHEN week_start+make_interval(secs=>$3)>pool_now() THEN week_start ELSE pool_now() END WHERE id=$1`, [account, ...sizes]);
  const { rows: [row] } = await db.query<{ now: Date; session: Date | null; week: Date | null; in_session: number; in_week: number }>(
    `SELECT pool_now() AS now, s.session, s.week,
       (SELECT coalesce(sum(micros),0)::float8 FROM charges c WHERE c.account_id=$1 AND c.plan='free' AND c.at>=s.session) AS in_session,
       (SELECT coalesce(sum(micros),0)::float8 FROM charges c WHERE c.account_id=$1 AND c.plan='free' AND c.at>=s.week) AS in_week
     FROM (SELECT CASE WHEN session_start+make_interval(secs=>$2)>pool_now() THEN session_start END AS session,
                  CASE WHEN week_start+make_interval(secs=>$3)>pool_now() THEN week_start END AS week FROM accounts WHERE id=$1) s`, [account, ...sizes]);
  const now = row?.now ?? new Date();
  const state = (window: Window, start: Date | null | undefined, left: number): WindowState => ({ leftPercent: percent(left, window.micros), seconds: window.seconds, resetsAt: iso((start ?? now).getTime() + window.seconds * 1000) });
  const today = session.micros - (row?.in_session ?? 0), thisWeek = week.micros - (row?.in_week ?? 0), left = Math.max(0, Math.min(today, thisWeek));
  const states = { session: state(session, row?.session, today), week: state(week, row?.week, thisWeek) };
  return { plan, ...states, saving: false, part: 1, left: { strong: 0, instant: left, search: left, reserve: 0, background: 0 },
    ...(left ? {} : { goesOnAt: (thisWeek <= 0 ? states.week : states.session).resetsAt }) };
}

/** A short answer needs about so much. With less, waiting is more honest than half a sentence. */
const SHORT = 1_000;

async function monthly(db: Db, account: string, { plan, until, purchase, share, temporary: trial }: Found, full: Month, begin: boolean): Promise<Standing> {
  const temporary = trial === true;
  // What was bought is found by the purchase: whoever deletes the account and restores the subscription goes on with
  // the same month. And whoever pays after an invitation starts a full one.
  const running = async () => (await db.query<Quota>(
    "SELECT id, before_id, warned, share::float8 AS share, starts_at, ends_at, pool_now() AS now FROM quotas WHERE plan=$2 AND is_temporary=$4 AND ends_at>pool_now() AND CASE WHEN $3::text IS NULL THEN account_id=$1 AND purchase IS NULL ELSE purchase=$3 END ORDER BY id DESC LIMIT 1", [account, plan.name, purchase ?? null, temporary])).rows[0];
  let quota = await running();
  if (begin) {
    if (quota) await db.query("UPDATE quotas SET account_id=$2, share=greatest(share,$3) WHERE id=$1", [quota.id, account, share]);
    // An invitation has one month and never a second, also when February is shorter than its days.
    // From Pro to Max in the middle of the month: what Pro has cost counts, or one payment would buy two months.
    else await db.query(`INSERT INTO quotas(account_id,plan,purchase,share,starts_at,ends_at,before_id,is_temporary) VALUES($1,$2,$3,$4,pool_now(),greatest(pool_now()+interval '1 month',$5),
      CASE WHEN $2='max' THEN (SELECT max(id) FROM quotas WHERE account_id=$1 AND plan='pro' AND ends_at>pool_now() AND is_temporary=$6 AND purchase IS NOT DISTINCT FROM $3) END,$6)`, [account, plan.name, purchase ?? null, share, purchase ? null : until ?? null, temporary]);
    quota = await running();
  }
  const part = Math.max(share, quota?.share ?? 0);
  const month: Month = { micros: full.micros * part, instant: full.instant * part, searches: Math.round(full.searches * part), reserve: full.reserve * part, background: full.background * part };
  const { rows: [spent] } = await db.query<{ total: number; strong: number; searches: number; reserve: number; first: Date | null; background: number }>(
    `SELECT coalesce(sum(micros) FILTER (WHERE pot<>'reserve'),0)::float8 AS total, coalesce(sum(micros) FILTER (WHERE pot='strong'),0)::float8 AS strong,
       (count(*) FILTER (WHERE pot='search'))::int AS searches, coalesce(sum(micros) FILTER (WHERE pot='reserve'),0)::float8 AS reserve,
       min(at) FILTER (WHERE pot='reserve') AS first, coalesce(sum(micros) FILTER (WHERE background),0)::float8 AS background FROM charges WHERE quota_id=ANY($1::bigint[])`,
    [quota ? [quota.id, quota.before_id].filter(Boolean) : []]);
  const now = (quota?.now ?? new Date()).getTime(), start = quota?.starts_at.getTime() ?? now, end = quota?.ends_at.getTime() ?? now + 365.25 / 12 * DAY * 1000;
  const total = Math.max(0, month.micros - spent.total), most = strongest(month), strong = Math.max(0, Math.min(total, most - spent.strong)), saving = total < SHORT;

  // The second half of the reserve comes back evenly between its first use and the end of the month.
  const half = month.reserve / 2, first = spent.first?.getTime() ?? now;
  const reserve = Math.max(0, half + half * Math.min(1, (now - first) / Math.max(1, end - first)) - spent.reserve);
  const waits = saving && reserve < SHORT ? Math.min(end, Math.max(now, first + (spent.reserve + SHORT - half) / half * (end - first))) : undefined;

  const used = 1 - strong / most, news = saving ? 100 : used >= 0.8 ? 80 : used >= 0.5 ? 50 : 0, days = (now - start) / (DAY * 1000), empty = now + (now - start) * (1 - used) / used;
  return {
    plan, ...(until ? { until } : {}), ...(quota ? { quota: quota.id } : {}), saving, part,
    ...(news > (quota?.warned ?? 0) ? { news } : {}),
    month: { leftPercent: percent(strong, most), resetsAt: iso(end), seconds: Math.round((end - start) / 1000), ...(days >= 1 && used >= 0.05 && strong > 0 && empty < end ? { lastsUntil: iso(empty) } : {}) },
    searches: { left: Math.max(0, month.searches - spent.searches), total: month.searches },
    left: { strong, instant: saving ? 0 : total, search: spent.searches < month.searches ? total : 0, reserve: saving ? reserve : 0, background: Math.max(0, Math.min(total, month.background - spent.background)) },
    ...(waits === undefined ? {} : { goesOnAt: iso(waits) }),
  };
}
type Quota = { id: string; before_id: string | null; warned: number; share: number; starts_at: Date; ends_at: Date; now: Date };

export type Charge = { videoId?: string; estimated?: boolean; model: string; micros: number; pot: Pot; /** Real money, not only a share of an own server. */ paid: boolean; input: number; cached: number; output: number; /** A planned job, not a question. */ background?: boolean };
/** `quota`: the month it belongs to. Without it, the one that runs now. */
export async function charge(db: Db, account: string, plan: PlanName | "own", item: Charge, quota?: string, temporary = false, operatorComputer = false): Promise<void> {
  if(!Number.isSafeInteger(Math.ceil(item.micros)) || item.micros<0) throw Error("Invalid charge");
  await db.query(`INSERT INTO charges(account_id,plan,model,micros,paid,input,cached,output,background,pot,quota_id,video_id,estimated,at,settled_at,operator_computer)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,coalesce($11::bigint,(SELECT max(id) FROM quotas WHERE account_id=$1 AND plan=$2 AND is_temporary=$14 AND ends_at>pool_now())),$12,$13,clock_timestamp(),clock_timestamp(),$15)`,
    [account, plan, item.model, Math.ceil(item.micros), item.paid, item.input, item.cached, item.output, !!item.background, item.pot, quota ?? null, item.videoId ?? null, !!item.estimated, temporary, operatorComputer]);
}

/** Sponsored research uses a search slot but no cash or pooled subscriber
 * credit. Commit before the call, once per logical lookup across helpers.
 * The operator grant is a separate, workspace-wide limit. */
export function countSponsoredSearch(pool: pg.Pool, account: string, grants: ReadonlyMap<string, PlanName>, background: boolean) {
  return inTransaction(pool, async client => {
    const active = await client.query("SELECT id FROM accounts WHERE id=$1 AND stopped_at IS NULL FOR NO KEY UPDATE", [account]);
    if (active.rowCount !== 1) throw new Halted("Stopped");
    await client.query("SELECT set_config('cloud.budget_at',clock_timestamp()::text,true)");
    const found = await planOf(client, account, grants);
    // Sponsored operations are independent of paidRoom. Reuse the actual
    // windows, purchase, invitations and temporary quota under the account lock.
    const state = await standingFor(client, account, found, true, false, undefined, true);
    if (state.saving || state.left.search <= 0 || (background && state.left.background <= 0)) return false;
    await charge(client,account,state.plan.name,{
      model:"web_search", pot:"search", micros:0, paid:false, input:0, cached:0, output:0, background,
    },state.quota,found.temporary);
    return true;
  });
}

/** Each warning reaches the person once, also when two questions cross the line together. */
export async function announce(db: Db, state: Standing): Promise<boolean> {
  return !!state.news && !!(await db.query("UPDATE quotas SET warned=$2 WHERE id=$1 AND warned<$2", [state.quota, state.news])).rowCount;
}

/** The emergency stop is on. Nothing may begin any more, whichever instance it was pressed in. */
export class Halted extends Error {}

/** What can run beside the questions of an account: planned jobs (jobs.ts) and one small call of the app. */
const ASIDE = 5;
/** So many small helpers of one answer work at the same time (chat.ts). */
export const HELPERS = 3;
// A duplicate is a receipt, never permission to send another request.
export class AttemptReplay extends Error {
  constructor(readonly reservation:string, readonly completed:boolean) { super("Attempt already admitted"); }
}
export type Wanted = {
  chatHolder?:string;
  attemptKey?:string;
  videoId?: string;
  requiresComputer?: boolean;
  /** Report the binding limit under the same lock as the admission decision. */
  onComputerLimit?: (kind: "monthly" | "shared") => void;
  model: string; pot: Exclude<Pot, "reserve">; background?: boolean;
  /** What it is expected to cost, and what it can cost at most. Without `most` the price is fixed. */
  micros: number; most?: number;
  /** Below this it is not worth starting. */
  least?: number;
  /** An own server costs no money. */
  free?: boolean;
  /** The last short answer of a work that is already paid for. It is written down, but never refused. */
  closing?: boolean;
};
/**
 * Money is taken BEFORE something that costs a fee is sent. The row counts like any other from the first
 * moment, so three searches at the same time cannot all spend the same last cent, in one process or in two.
 * What a planned job may still cost and the common pot of the free accounts are looked at under the same lock.
 * undefined: it does not fit any more, and nothing may be sent. The emergency stop throws.
 *
 * `settle` puts in what it really cost, `replace` the calls it became. Nobody calls either when the answer
 * never came: then the whole amount stays, because the provider may well have billed it.
 *
 * What a model answer costs is only known afterwards. While there is plenty, what is expected is taken. Once
 * everything that runs at the same time could together go over the limit, the most it can cost is taken, or
 * all that is left, and the answer must not become longer than that pays for (`Hold.micros`).
 */
export async function hold(pool: pg.Pool, account: string, grants: ReadonlyMap<string, PlanName>, freeDailyUsd: number, item: Wanted): Promise<Hold | undefined> {
  const strategy=pooling();
  const hash=(s:string)=>createHash("sha256").update(s).digest("hex");
  if(item.attemptKey!==undefined && (!item.attemptKey.trim() || item.attemptKey.length>1024))
    throw Error("Invalid attempt key");
  // IDE, chat and local skills all request a fixed-price computer hold.
  // A client cannot select a funding source or turn another cost into compute.
  const computer = item.requiresComputer === true;
  if (computer && (item.model !== "computer" || item.pot !== "strong" || item.free ||
      item.closing || item.most !== undefined || item.videoId || !(item.micros > 0)))
    throw Error("Invalid computer reservation");
  const key=(strategy?.enforce || computer) && item.attemptKey && hash(JSON.stringify([account.toLowerCase(),item.attemptKey]));
  const fingerprint=key && hash(JSON.stringify([item.model,item.pot,item.micros,item.most,item.least,
    !!item.background,!!item.free,!!item.closing,!!item.requiresComputer,item.videoId]));
  // A sponsored request is not a claimant on subscribers' idle credit.
  if(strategy?.enforce && !item.free && !(computer && operatorEntitlement(await planOf(pool,account,grants))))
    await registerDemand(pool,account,Math.ceil(Math.max(item.micros,item.most??0)),strategy.rate);
  return inTransaction(pool, async (client) => {
    if (!item.free) await client.query("SELECT pg_advisory_xact_lock(726513912)");
    const { rows: [person] } = await client.query<{ stopped: boolean }>("SELECT stopped_at IS NOT NULL AS stopped FROM accounts WHERE id=$1 FOR NO KEY UPDATE", [account]);
    if (!person || person.stopped) throw new Halted("Stopped");
    if(item.chatHolder && !(await client.query(
      "SELECT 1 FROM active_chats WHERE account_id=$1 AND holder=$2 AND NOT cancelled FOR UPDATE",
      [account,item.chatHolder])).rowCount)throw new Halted("Chat lease lost");
    if(key) {
      const known=(await client.query(`SELECT a.reservation,a.fingerprint,
        EXISTS(SELECT FROM pool_receipts r WHERE r.reservation=a.reservation) completed
        FROM pool_attempts a WHERE a.token=$1`,[key])).rows[0];
      if(known) {
        if(known.fingerprint!==fingerprint) throw Error("Attempt parameter conflict");
        throw new AttemptReplay(String(known.reservation),known.completed);
      }
    }
    // Global pool, account, then (if needed) the Free budget.
    const policy = pooling();
    const guarded = !item.free && policy?.enforce === true;
    const {rows:[{at}]}=await client.query<{at:string}>(`SELECT
      set_config('cloud.budget_at',clock_timestamp()::text,true) AS at`);
    const found = await planOf(client, account, grants);
    const operator = computer && operatorEntitlement(found);
    const { plan, left, saving, quota } = await standingFor(client, account, found, true, guarded, at, operator);
    // Never fall back to the other budget. Operators are capped even in off/shadow.
    const capped = guarded || operator;
    // A concurrent chat may have exhausted the month since the video preflight.
    if (item.videoId && saving) return;
    if (item.requiresComputer && !plan.computer) throw new Halted("Computer unavailable");
    if (item.requiresComputer && saving) {
      if (!item.onComputerLimit) throw new Halted("Computer unavailable");
      item.onComputerLimit("monthly");
      return;
    }
    const pot: Pot = saving && item.pot === "instant" ? "reserve" : item.pot;
    let room = item.background ? Math.min(left[item.pot], left.background) : left[pot];
    if (plan.name === "free" && !item.free) {
      await client.query("SELECT pg_advisory_xact_lock(726513903)");
      room = Math.min(room, freeDailyUsd * 1_000_000 - await freeSpent(client));
    }
    // computerReservation already includes idle time in enforce/auto.
    const expected = Math.ceil(item.micros) + (operator && !guarded ? idleMicros : 0), most = Math.max(expected, Math.ceil(item.most ?? 0)), short = room < most * (plan.turns + ASIDE) * (item.pot === "instant" && plan.month ? HELPERS : 1);
    // A closing reply may exceed a single plan as before, never the common fund.
    // Fixed-price requests must fit in full. Model calls also reduce their output cap.
    const fundingRoom = operator ? (await operatorComputers(client)).left : left.paidRoom ?? 0;
    const maximum = Math.floor(Math.min(item.closing ? Infinity : room, fundingRoom));
    const micros = capped ? (item.most ? Math.min(most, maximum) : most)
      : item.closing ? expected : item.most && short ? Math.floor(Math.min(most, room)) : expected;
    if (!Number.isSafeInteger(micros) || micros<=0 || !Number.isSafeInteger(most) || expected<0) return;
    if (item.requiresComputer && item.onComputerLimit && !item.most) {
      if (room < micros) { item.onComputerLimit("monthly"); return; }
      if (capped && maximum < micros) { item.onComputerLimit("shared"); return; }
    }
    if (capped && (micros>maximum || micros<(item.least ?? 0))) return;
    if (!item.closing && (micros <= 0 || room < micros || micros < (item.least ?? 0))) return;
    const { rows: [{ id }] } = await client.query<{ id: string }>("INSERT INTO charges(account_id,plan,model,micros,paid,input,cached,output,background,held,pot,quota_id,expected,video_id,at,operator_computer,chat_holder) VALUES($1,$2,$3,$4,$6,0,0,0,$5,true,$7,$8,$9,$10,pool_now(),$11,$12) RETURNING id",
      [account, plan.name, item.model, micros, !!item.background, !item.free, pot, quota ?? null, capped ? micros : Math.min(expected, micros), item.videoId ?? null, operator,item.chatHolder??null]);
    if(key) await client.query("INSERT INTO pool_attempts(token,fingerprint,reservation) VALUES($1,$2,$3)",[key,fingerprint,id]);
    return {
      attemptKey:item.attemptKey, micros, pot, limited: capped ? micros < most : !item.closing && !!item.most && short,
      id,model:item.model,capped,operatorComputer:operator,
      settle: real=>finish(pool,id,{real}),
      replace: items=>finish(pool,id,{items}),
    };
  });
}
export type Hold = { operatorComputer?:boolean; attemptKey?:string; id?:string; model?:string; capped?:boolean; micros: number; pot: Pot; /** The answer may cost no more than `micros`. */ limited: boolean; settle(real: number): Promise<void>; replace(items: Charge[]): Promise<void> };

/** All free accounts share one daily amount. It protects the operator from a flood of new accounts. */
export const freePotEmpty = async (db: Db, usd: number) => await freeSpent(db) >= usd * 1_000_000;
async function freeSpent(db: Db): Promise<number> {
  const { rows: [row] } = await db.query<{ spent: number }>(
    "SELECT coalesce(sum(micros),0)::float8 AS spent FROM charges WHERE plan='free' AND paid AND at>=date_trunc('day',pool_now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'");
  return row.spent;
}

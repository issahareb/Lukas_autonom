// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * What a plan may use. The unit is what the models really cost (micro-USD), not a number of
 * messages: a short question takes little of the week, an hour of coding takes much.
 *
 * Where the numbers come from (docs/cloud-plans.md): an average question of the personal Lukas
 * costs 2.2 US cents. Of 19.99 EUR a month, 14.28 EUR remain after 19 % VAT and Apple's 15 %. A
 * week of 3.00 USD costs at most 12.23 EUR a month, so even a fully used plan pays for itself.
 */
import type pg from "pg";
import { inTransaction, type Db } from "./db";

export type PlanName = "free" | "pro" | "max";
type Window = { micros: number; seconds: number };
export type Plan = {
  name: PlanName;
  title: string;
  session: Window;
  week: Window;
  /** Turns at the same time, rounds of one turn, stored files. */
  turns: number;
  rounds: number;
  storage: number;
  messageFiles: number;
  /** Demanding tasks go to a premium model. */
  premium: boolean;
  /** Planned jobs at the same time, and what they may cost in seven days. That is a part of the week, nothing on top. */
  jobs: number;
  background: number;
  /** A computer of one's own. What it costs comes out of the same windows. */
  computer: boolean;
};
const HOUR = 3600, MB = 1024 * 1024;
const windows = (session: number, week: number, hours = 5) => ({
  session: { micros: session, seconds: hours * HOUR }, week: { micros: week, seconds: 7 * 24 * HOUR },
});
export const PLANS: Record<PlanName, Plan> = {
  free: { name: "free", title: "Free", ...windows(50_000, 150_000, 24), turns: 1, rounds: 4, storage: 50 * MB, messageFiles: 4 * MB, premium: false, jobs: 0, background: 0, computer: false },
  pro: { name: "pro", title: "Pro", ...windows(1_000_000, 3_000_000), turns: 3, rounds: 10, storage: 1024 * MB, messageFiles: 20 * MB, premium: true, jobs: 10, background: 750_000, computer: true },
  max: { name: "max", title: "Max", ...windows(1_800_000, 5_400_000), turns: 5, rounds: 14, storage: 5 * 1024 * MB, messageFiles: 20 * MB, premium: true, jobs: 25, background: 1_350_000, computer: true },
};
const RANK: PlanName[] = ["free", "pro", "max"];
export const isPlan = (value: unknown): value is PlanName => RANK.includes(value as PlanName);
export const better = (a: PlanName, b: PlanName) => (RANK.indexOf(a) >= RANK.indexOf(b) ? a : b);

/** Product IDs in App Store Connect. The price lives there, not here. */
export const PRODUCTS: Record<string, PlanName> = {
  "digital.hareb.lukas.pro.month": "pro", "digital.hareb.lukas.pro.year": "pro",
  "digital.hareb.lukas.max.month": "max", "digital.hareb.lukas.max.year": "max",
};

export type WindowState = { leftPercent: number; resetsAt: string; seconds: number };
export type Standing = { plan: Plan; session: WindowState; week: WindowState; leftMicros: number; until?: Date };

/** The plan of this moment: the best of a grant, an invitation and a purchase that still run. */
export async function planOf(db: Db, account: string, grants: ReadonlyMap<string, PlanName>): Promise<{ plan: Plan; until?: Date }> {
  const bought = await db.query<{ plan: PlanName; expires_at: Date }>(
    "SELECT plan, expires_at FROM purchases WHERE account_id=$1 AND revoked_at IS NULL AND expires_at>now() ORDER BY plan='max' DESC, expires_at DESC LIMIT 1", [account]);
  let name: PlanName = bought.rows[0]?.plan ?? "free", until: Date | undefined = bought.rows[0]?.expires_at;
  const invited = await db.query<{ plan: PlanName; ends_at: Date }>(
    "SELECT plan, ends_at FROM invites WHERE account_id=$1 AND revoked_at IS NULL AND ends_at>now() ORDER BY plan='max' DESC, ends_at DESC LIMIT 1", [account]);
  for (const { plan, ends_at } of invited.rows) if (plan !== name && better(plan, name) === plan) { name = plan; until = ends_at; }
  if (grants.size) {
    // Only an address that was proven counts, never a name somebody typed.
    const own = await db.query<{ subject: string }>("SELECT subject FROM identities WHERE account_id=$1 AND provider='email'", [account]);
    for (const { subject } of own.rows) {
      const granted = grants.get(subject);
      if (granted && better(granted, name) === granted && granted !== name) { name = granted; until = undefined; }
    }
  }
  return { plan: PLANS[name], until };
}

/**
 * A window starts with the first question, not at midnight: whoever starts at noon has until five.
 * `begin` opens expired windows. Reading alone never starts one.
 */
export async function standing(db: Db, account: string, grants: ReadonlyMap<string, PlanName>, begin = false): Promise<Standing> {
  const { plan, until } = await planOf(db, account, grants);
  const sizes = [plan.session.seconds, plan.week.seconds];
  if (begin) await db.query(
    `UPDATE accounts SET session_start=CASE WHEN session_start+make_interval(secs=>$2)>now() THEN session_start ELSE now() END,
       week_start=CASE WHEN week_start+make_interval(secs=>$3)>now() THEN week_start ELSE now() END WHERE id=$1`, [account, ...sizes]);
  const { rows: [row] } = await db.query<{ now: Date; session: Date | null; week: Date | null; in_session: number; in_week: number }>(
    `SELECT now() AS now, s.session, s.week,
       (SELECT coalesce(sum(micros),0)::float8 FROM charges c WHERE c.account_id=$1 AND c.at>=s.session) AS in_session,
       (SELECT coalesce(sum(micros),0)::float8 FROM charges c WHERE c.account_id=$1 AND c.at>=s.week) AS in_week
     FROM (SELECT CASE WHEN session_start+make_interval(secs=>$2)>now() THEN session_start END AS session,
                  CASE WHEN week_start+make_interval(secs=>$3)>now() THEN week_start END AS week FROM accounts WHERE id=$1) s`, [account, ...sizes]);
  const now = row?.now ?? new Date();
  const state = (window: Window, start: Date | null | undefined, spent: number): WindowState & { left: number } => {
    const left = Math.max(0, window.micros - spent);
    return { left, leftPercent: Math.round((left / window.micros) * 1000) / 10, seconds: window.seconds,
      resetsAt: new Date((start ?? now).getTime() + window.seconds * 1000).toISOString() };
  };
  const { left: a, ...session } = state(plan.session, row?.session, row?.in_session ?? 0);
  const { left: b, ...week } = state(plan.week, row?.week, row?.in_week ?? 0);
  return { plan, session, week, leftMicros: Math.min(a, b), ...(until ? { until } : {}) };
}

export type Charge = { model: string; micros: number; /** Real money, not only a share of an own server. */ paid: boolean; input: number; cached: number; output: number; /** A planned job, not a question. */ background?: boolean };
export async function charge(db: Db, account: string, plan: PlanName, item: Charge): Promise<void> {
  await db.query("INSERT INTO charges(account_id,plan,model,micros,paid,input,cached,output,background) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)",
    [account, plan, item.model, Math.ceil(item.micros), item.paid, item.input, item.cached, item.output, !!item.background]);
}

/** The emergency stop is on. Nothing may begin any more, whichever instance it was pressed in. */
export class Halted extends Error {}

/**
 * Money is taken BEFORE something that costs a fee is sent. The row counts like any other from the first
 * moment, so three searches at the same time cannot all spend the same last cent, in one process or in two.
 * What a planned job may still cost and the common pot of the free accounts are looked at under the same lock.
 * undefined: it does not fit any more, and nothing may be sent. The emergency stop throws.
 *
 * `settle` puts in what it really cost, `replace` the calls it became. Nobody calls either when the answer
 * never came: then the whole amount stays, because the provider may well have billed it.
 *
 * What a model answer costs is only known afterwards. `upTo` therefore takes what is expected, or the rest
 * if less is left. Questions at the same moment share the window this way instead of each seeing all of it.
 */
export function hold(pool: pg.Pool, account: string, grants: ReadonlyMap<string, PlanName>, freeDailyUsd: number, item: { model: string; micros: number; background?: boolean; upTo?: boolean; /** An own server costs no money. */ free?: boolean }): Promise<Hold | undefined> {
  return inTransaction(pool, async (client) => {
    const { rows: [person] } = await client.query<{ stopped: boolean }>("SELECT stopped_at IS NOT NULL AS stopped FROM accounts WHERE id=$1 FOR NO KEY UPDATE", [account]);
    if (!person || person.stopped) throw new Halted("Stopped");
    const { plan, leftMicros } = await standing(client, account, grants);
    let room = item.background ? Math.min(leftMicros, plan.background - await backgroundSpent(client, account)) : leftMicros;
    if (plan.name === "free" && !item.free) {
      await client.query("SELECT pg_advisory_xact_lock(726513903)");
      room = Math.min(room, freeDailyUsd * 1_000_000 - await freeSpent(client));
    }
    const micros = item.upTo ? Math.floor(Math.min(item.micros, room)) : Math.ceil(item.micros);
    if (micros <= 0 || room < micros) return;
    const { rows: [{ id }] } = await client.query<{ id: string }>("INSERT INTO charges(account_id,plan,model,micros,paid,input,cached,output,background,held) VALUES($1,$2,$3,$4,$6,0,0,0,$5,true) RETURNING id",
      [account, plan.name, item.model, micros, !!item.background, !item.free]);
    return {
      micros,
      settle: async (real) => { await (real > 0 ? pool.query("UPDATE charges SET micros=$2, held=false WHERE id=$1", [id, Math.ceil(real)]) : pool.query("DELETE FROM charges WHERE id=$1", [id])); },
      replace: (items) => inTransaction(pool, async (own) => {
        await own.query("DELETE FROM charges WHERE id=$1", [id]);
        for (const one of items) await charge(own, account, plan.name, one);
      }),
    };
  });
}
export type Hold = { micros: number; settle(real: number): Promise<void>; replace(items: Charge[]): Promise<void> };

/** What planned jobs cost in the last seven days, in micro-USD. Counted back from now, so that it also holds for somebody who never writes. */
export async function backgroundSpent(db: Db, account: string): Promise<number> {
  return (await db.query<{ spent: number }>("SELECT coalesce(sum(micros),0)::float8 AS spent FROM charges WHERE account_id=$1 AND background AND at>now()-interval '7 days'", [account])).rows[0].spent;
}

/** All free accounts share one daily amount. It protects the operator from a flood of new accounts. */
export const freePotEmpty = async (db: Db, usd: number) => await freeSpent(db) >= usd * 1_000_000;
async function freeSpent(db: Db): Promise<number> {
  const { rows: [row] } = await db.query<{ spent: number }>(
    "SELECT coalesce(sum(micros),0)::float8 AS spent FROM charges WHERE plan='free' AND paid AND at>=date_trunc('day',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'");
  return row.spent;
}

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type pg from "pg";
import { inTransaction } from "./db";
import { better, planOf, type PlanName } from "./plans";
import { validId } from "./phone-requests";

type Grant = { id: string; email: string; plan: "pro" | "max"; until: Date };

export function grantInput(value: unknown) {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 4) return;
  const { email, plan, minutes, requestID } = value as Record<string, unknown>;
  if (typeof email !== "string" || email.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(email.trim()) ||
      (plan !== "pro" && plan !== "max") || !validId(requestID) ||
      typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 1 || minutes > 43200) return;
  return { email: email.trim().toLowerCase(), plan, minutes, requestID } as const;
}

export async function activeGrants(pool: pg.Pool) {
  return (await pool.query<Grant>(`SELECT t.id,t.email,t.plan,t.ends_at AS "until"
    FROM temporary_plans t JOIN identities i ON i.provider='email' AND i.subject=t.email AND i.account_id=t.account_id
    WHERE t.revoked_at IS NULL AND t.ends_at>pool_now() ORDER BY t.ends_at,t.id`)).rows;
}

/** One grant per account at a time. A retry can only return the original, still live grant. */
export async function grantPlan(pool: pg.Pool, grants: ReadonlyMap<string, PlanName>, owner: string,
    input: NonNullable<ReturnType<typeof grantInput>>) {
  const { email, plan, minutes, requestID } = input;
  return inTransaction(pool, async db => {
    const { rows: [account] } = await db.query<{ id: string }>(
      `SELECT a.id FROM accounts a JOIN identities i ON a.id=i.account_id
       WHERE i.provider='email' AND i.subject=$1 AND a.id<>$2
         AND a.stopped_at IS NULL AND a.guest_left IS NULL FOR UPDATE OF a,i`, [email,owner]);
    if (!account) return "unavailable" as const;
    const { rows: [current] } = await db.query<Grant & { same: boolean }>(
      `SELECT id,email,plan,ends_at AS "until", (id=$2 AND issued_by=$3 AND email=$4 AND plan=$5
         AND ends_at=created_at+make_interval(mins=>$6::int)) AS same
       FROM temporary_plans WHERE account_id=$1 AND revoked_at IS NULL AND ends_at>pool_now() FOR UPDATE`,
      [account.id,requestID,owner,email,plan,minutes]);
    if (current) {
      const { same, ...grant } = current;
      return same ? grant : "conflict" as const;
    }
    const existing = (await planOf(db,account.id,grants)).plan.name;
    if (better(existing,plan) === existing) return "conflict" as const;
    const { rows: [created] } = await db.query<Grant>(
      `INSERT INTO temporary_plans(id,account_id,issued_by,email,plan,created_at,ends_at)
       SELECT $1,$2,$3,$4,$5,start_at,start_at+make_interval(mins=>$6::int) FROM (SELECT pool_now() AS start_at) clock
       ON CONFLICT (id) DO NOTHING RETURNING id,email,plan,ends_at AS "until"`,
      [requestID,account.id,owner,email,plan,minutes]);
    return created ?? ("conflict" as const);
  });
}

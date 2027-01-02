// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { Db } from "./db";

export const modalities = ["background", "whisper", "embed", "ocr"] as const;
export type ModalTask = typeof modalities[number];
export type ModalOperation = ModalTask | "benchmark";
const MONTH = 30_000_000;
export const modalSchema = `
-- Only an operator may provision a cycle from Usage & Billing. No public
-- endpoint, balance inferred from time, or renewal by a replica on restart.
CREATE TABLE IF NOT EXISTS modal_cycles (
 starts timestamptz PRIMARY KEY, ends timestamptz NOT NULL,
 source text NOT NULL CHECK (source ~ '^[a-z0-9][a-z0-9-]{0,42}$'),
 confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 usage_limit_micros int NOT NULL CHECK (usage_limit_micros BETWEEN 1 AND 30000000),
 spend_limit_micros int NOT NULL CHECK (spend_limit_micros = 0),
 allowance_micros int NOT NULL CHECK (allowance_micros BETWEEN 0 AND usage_limit_micros),
 revoked_at timestamptz,
 CHECK (starts <= confirmed_at AND confirmed_at < ends),
 CHECK (ends-starts BETWEEN interval '27 days' AND interval '32 days'),
 EXCLUDE USING gist (tstzrange(starts,ends,'[)') WITH &&)
);
CREATE TABLE IF NOT EXISTS modal_receipts (
 id uuid PRIMARY KEY, cycle timestamptz NOT NULL REFERENCES modal_cycles(starts),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 account_id uuid REFERENCES accounts ON DELETE SET NULL,
 operation text NOT NULL CHECK(operation IN ('background','whisper','ocr','embed','benchmark')),
 bound_micros integer NOT NULL CHECK(bound_micros BETWEEN 1 AND 30000000),
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','completed','unknown')),
 finished_at timestamptz, scores jsonb CHECK(scores IS NULL OR operation='benchmark')
);
CREATE INDEX IF NOT EXISTS modal_receipts_cycle ON modal_receipts(cycle,operation);
CREATE INDEX IF NOT EXISTS modal_receipts_time ON modal_receipts(created_at);
CREATE TABLE IF NOT EXISTS modal_permissions (
 account_id uuid PRIMARY KEY REFERENCES accounts ON DELETE CASCADE,
 revision text NOT NULL, enabled text[] NOT NULL,
 changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(enabled <@ ARRAY['background','whisper','embed','ocr']::text[])
);
`;

// Integer upper estimates in micro-USD. Accrue the full envelope even on
// timeout or worker crash. The actual hard stop is Modal's zero spend limit.
// EU 1.15x. CPU 13.10/core/s, memory 2.22/GiB/s, T4 150/s. Include a cold
// start and idle tail for EVERY call. Never trust a worker-supplied cost.
export function modalBound(op: ModalOperation) {
  const hundredths = op === "embed" ? 1310 + 2 * 222 : 15000 + 2 * 1310 + 8 * 222;
  return Math.ceil(hundredths * (op === "embed" ? 60 : 180) * 115 / 10000);
}

export function modalSettings() {
  const { LUKAS_MODAL_MODE: mode, LUKAS_MODAL_SOURCE: source, LUKAS_MODAL_KEY: key,
    LUKAS_MODAL_SECRET: secret } = process.env;
  if (mode !== "credits-only" || !source || !/^[a-z0-9](?:[a-z0-9-]{0,41}[a-z0-9])?$/.test(source)
    || source.includes("--") || !key || !secret || !/^[!-~]{8,256}$/.test(key) || !/^[!-~]{16,512}$/.test(secret)) return;
  return { source, key, secret };
}

type Credit = { starts: Date; ends: Date; allowance: number; bound: number; utc: number; active: boolean };
// Admission uses the provider billing cycle AND the UTC calendar month,
// even when the provider's renewal date is different. No account multiplier.
export async function modalRoom(db: Db, source: string, lock = false) {
  if (lock) await db.query("SELECT pg_advisory_xact_lock(726513947)");
  const { rows: [row] } = await db.query<Credit>(`
    WITH t AS (SELECT clock_timestamp() AS at)
    SELECT starts, ends, allowance_micros AS allowance,
      (source=$1 AND revoked_at IS NULL AND spend_limit_micros=0 AND usage_limit_micros<=$2
        AND confirmed_at<=t.at AND ends>t.at+interval '4 minutes'
        AND (date_trunc('month',t.at AT TIME ZONE 'UTC')+interval '1 month') AT TIME ZONE 'UTC'
              > t.at + interval '4 minutes') AS active,
      (SELECT coalesce(sum(bound_micros),0)::int FROM modal_receipts WHERE cycle=c.starts) AS bound,
      (SELECT coalesce(sum(bound_micros),0)::int FROM modal_receipts
         WHERE created_at >= date_trunc('month',t.at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') AS utc
    FROM modal_cycles c CROSS JOIN t WHERE starts<=t.at AND t.at<ends
    ${lock ? "FOR UPDATE OF c" : ""}`, [source, MONTH]);
  if (!row) return;
  return { ...row, left: row.active ? Math.max(0, Math.min(row.allowance - row.bound, MONTH - row.utc)) : 0 };
}

// Operator view only. These amounts are neither bills nor proven savings.
// In particular they can never increase pooled cash, prelaunch or PC money.
export async function modalSummary(db: Db) {
  const settings = modalSettings();
  const room = await modalRoom(db, settings?.source ?? "");
  if (!room && !settings) return;
  const byOperation = room ? (await db.query<{
    operation: ModalOperation; completed: number; pending: number; unknown: number; boundMicros: number;
  }>(`SELECT operation, sum(bound_micros)::int AS "boundMicros",
      count(*) FILTER(WHERE state='completed')::int AS completed,
      count(*) FILTER(WHERE state='pending')::int AS pending,
      count(*) FILTER(WHERE state='unknown')::int AS unknown
    FROM modal_receipts WHERE cycle=$1 GROUP BY operation ORDER BY operation`, [room.starts])).rows : [];
  const lastBenchmark = room ? (await db.query(
    `SELECT scores FROM modal_receipts WHERE operation='benchmark' AND scores IS NOT NULL AND cycle=$1
      ORDER BY finished_at DESC LIMIT 1`, [room.starts])).rows[0]?.scores : undefined;
  return { lastBenchmark, active: !!settings && !!room?.active && room.left >= modalBound("embed"),
    cycleEnd: room?.ends.toISOString(), allowanceMicros: room?.allowance ?? 0,
    boundMicros: room?.bound ?? 0, leftMicros: settings ? room?.left ?? 0 : 0,
    canBenchmark: !!settings && (room?.left ?? 0) >= modalBound("benchmark"),
    paidPoolDebitMicros: 0, byOperation };
}

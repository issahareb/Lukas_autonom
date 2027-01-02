// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { Db } from "./db";

export const modalities = ["background", "whisper", "embed", "ocr"] as const;
export type ModalTask = typeof modalities[number];
export type ModalOperation = ModalTask | "benchmark";
const MONTH = 30_000_000;
export const modalSchema = `
-- One ledger per UTC month across the entire installation. Persist on first
-- reservation only. The local ceiling is never a claim about a live balance.
CREATE TABLE IF NOT EXISTS modal_cycles (
 starts timestamptz PRIMARY KEY, ends timestamptz NOT NULL,
 source text NOT NULL CHECK (source ~ '^[a-z0-9][a-z0-9-]{0,42}$'),
 opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 usage_limit_micros int NOT NULL CHECK (usage_limit_micros BETWEEN 1 AND 30000000),
 spend_limit_micros int NOT NULL CHECK (spend_limit_micros = 0),
 allowance_micros int NOT NULL CHECK (allowance_micros BETWEEN 0 AND usage_limit_micros),
 revoked_at timestamptz,
 CHECK (starts <= opened_at AND opened_at < ends),
 CHECK (ends-starts BETWEEN interval '27 days' AND interval '32 days'),
 EXCLUDE USING gist (tstzrange(starts,ends,'[)') WITH &&)
);
ALTER TABLE modal_cycles ADD COLUMN IF NOT EXISTS exhausted_at timestamptz;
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
  // Bind the one-time zero-spend deployment policy to this exact workspace.
  // A token alone or a different workspace must not enable automatic billing.
  if (mode !== "credits-only" || !source || process.env.LUKAS_MODAL_ZERO_SPEND_SOURCE !== source ||
       !/^[a-z0-9](?:[a-z0-9-]{0,41}[a-z0-9])?$/.test(source)
    || source.includes("--") || !key || !secret || !/^[!-~]{8,256}$/.test(key) || !/^[!-~]{16,512}$/.test(secret)) return;
  return { source, key, secret };
}

// Use the database clock after acquiring the lock. UTC constructors avoid
// local time zones, DST, 30-day arithmetic and last-day-of-month drift.
export function modalMonth(now: Date) {
  const year = now.getUTCFullYear(), month = now.getUTCMonth();
  const starts = new Date(Date.UTC(year, month, 1));
  const ends = new Date(Date.UTC(year, month + 1, 1));
  return { starts, ends, closing: ends.getTime() - now.getTime() <= 240_000 };
}

type Credit = { source: string | null; allowance: number | null; bound: number; usable: boolean; stopped: boolean };

// Read-only previews must also see next month's allowance before any call has
// run. Never require a background cron, a client request to renew, or a new
// operator entry. A disabled workspace gets no virtual allowance.
export async function modalRoom(db: Db, source: string, authorizeReservation?: () => Promise<boolean>) {
  if (authorizeReservation) {
    await db.query("SELECT pg_advisory_xact_lock(726513947)");
    if (!await authorizeReservation()) return;
  }
  const { rows: [{ at }] } = await db.query<{ at: Date }>("SELECT clock_timestamp() AS at");
  const { starts, ends, closing } = modalMonth(at);
  const configured = !!source && modalSettings()?.source === source;
  const { rows: [row] } = await db.query<Credit>(`
    SELECT c.source, c.allowance_micros AS allowance,
      (c.starts=$1 AND c.ends=$2 AND c.revoked_at IS NULL AND c.exhausted_at IS NULL
        AND c.spend_limit_micros=0 AND c.usage_limit_micros<=$3) AS usable,
      EXISTS(SELECT FROM modal_cycles WHERE revoked_at IS NOT NULL) AS stopped,
      (SELECT coalesce(sum(bound_micros),0)::int FROM modal_receipts
         WHERE created_at >= $1 AND created_at < $2) AS bound
    FROM (SELECT 1) seed LEFT JOIN modal_cycles c ON c.starts < $2 AND c.ends > $1
    ORDER BY c.starts LIMIT 1`, [starts, ends, MONTH]);
  if (!row.source && !configured) return;
  // Overlaps with an older, non-calendar allowance or a source mismatch fail
  // closed. A deliberate stop survives rollover, a provider 402 only this month.
  const active = configured && !closing && !row.stopped &&
    (!row.source || (row.source === source && row.usable));
  const allowance = Math.min(row.allowance ?? MONTH, MONTH);
  const left = active ? Math.max(0, allowance - row.bound) : 0;
  if (authorizeReservation && left && !row.source) {
    const created = await db.query(`INSERT INTO modal_cycles
      (starts,ends,source,usage_limit_micros,spend_limit_micros,allowance_micros)
      SELECT $1,$2,$3,$4,0,$4 WHERE clock_timestamp() >= $1::timestamptz
        AND clock_timestamp() < $2::timestamptz - interval '4 minutes'
      ON CONFLICT DO NOTHING`, [starts, ends, source, MONTH]);
    if (!created.rowCount) return;
  }
  return { starts, ends, allowance, bound: row.bound, active, left };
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

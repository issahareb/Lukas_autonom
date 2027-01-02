// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { Db } from "./db";
import { safeAmount } from "./pool-policy";

export const COMPUTER_MINUTE = 4_000;
export const IDLE = 3 * 60;
export const idleMicros = IDLE / 60 * COMPUTER_MINUTE;

// One operator allowance across all replicas and accounts, never per code.
// No unused customer capacity, prelaunch credit or plan upgrades fund it.
const ceiling = 5_000_000;
export function computerCap() {
  const value = process.env.LUKAS_CLOUD_TEST_COMPUTER_MICROS ?? String(ceiling);
  if (!/^(0|[1-9][0-9]{0,6})$/.test(value) || Number(value) > ceiling)
    throw Error("Set LUKAS_CLOUD_TEST_COMPUTER_MICROS to 0..5000000");
  return Number(value);
}

// Admission reads under the same advisory lock as settlement and reconciliation.
// A previous month's unconfirmed work still consumes room. Settled usage stays
// in the service month even if the invitation, identity or account is gone.
export async function operatorComputers(db: Db) {
  const limit = computerCap();
  const { rows: [row] } = await db.query<{ booked:number; pending:number; risk:number }>(`
    WITH period AS (SELECT date_trunc('month',pool_now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' lo)
    SELECT coalesce(sum(micros) FILTER (WHERE NOT held AND NOT estimated),0)::float8 booked,
           coalesce(sum(micros) FILTER (WHERE held OR estimated),0)::float8 pending,
           (coalesce((SELECT sum(amount) FROM pool_meter_gaps WHERE operator_computer AND resolved_at IS NULL),0)
            +coalesce((SELECT sum(amount) FROM pool_risks WHERE operator_computer AND cleared_by IS NULL),0))::float8 risk
      FROM charges CROSS JOIN period
      WHERE operator_computer AND (at>=lo OR held OR estimated)`);
  const bound = safeAmount(row.booked + row.pending + row.risk);
  return { limit, ...row, left: Math.max(0, limit - bound) };
}

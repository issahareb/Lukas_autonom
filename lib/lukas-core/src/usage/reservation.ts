// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import { usageReservationMessages as localizedCopy } from "../locales/de.ts";
import { planCharge } from "./goal-budget.ts";
import { debitDelegationHold } from "./delegation-budget.ts";
import { holdReceipt, type CaptureHold } from "./hold-receipt.ts";

export class AttemptBudgetDenied extends Error {}

export type AttemptLimit = { account: string; maximumMicros: number };

/**
 * Optional operator-provisioned spending envelope shared across processes.
 * Reserve the entire approved per-request worst case, including on ambiguous
 * failures. Never trust a model, response or caller to refund this money.
 */
export async function reserveModelAttempt(route: { provider: string; model: string }, maxOutput: number, limit?: AttemptLimit, capture?: CaptureHold): Promise<void> {
  const account = process.env.LUKAS_SPEND_ACCOUNT ?? limit?.account;
  if (limit && (!account || account !== limit.account || !Number.isSafeInteger(limit.maximumMicros) || limit.maximumMicros <= 0))
    throw Error("Invalid per-attempt limit");
  // A narrower bound cannot opt a child out of its existing hold.
  if (await debitDelegationHold(route, maxOutput, capture, limit?.maximumMicros)) return;
  const plan = planCharge(false);
  // A concurrent route price change must never raise the approved amount.
  const ceiling = limit ? " AND r.maximum_microusd <= $" + (5 + plan.params.length) + "::bigint" : "";
  if (account === undefined) return;
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(account) || !Number.isSafeInteger(maxOutput) || maxOutput < 1)
    throw Error(localizedCopy.reserveModelAttemptInvalidBudgetConfiguration);
  const { pool } = await import("@workspace/db");
  // A single statement debits and records the attempt or rolls both back.
  // PostgreSQL rechecks the available balance after waiting for a row lock.
  const result = await pool.query(
    `WITH debit AS (
       UPDATE lukas_spend_accounts a
          SET reserved_microusd = a.reserved_microusd + r.maximum_microusd
         FROM lukas_spend_routes r
        WHERE a.id = $1 AND r.account_id = a.id AND r.provider = $2 AND r.model = $3
          AND r.max_output_tokens >= $4 AND a.active AND a.expires_at > clock_timestamp()
          AND r.maximum_microusd <= a.limit_microusd - a.reserved_microusd${ceiling}
       RETURNING a.id, r.maximum_microusd
     )
     INSERT INTO lukas_spend_attempts(account_id, provider, model, reserved_microusd${plan.column})
     SELECT id, $2, $3, maximum_microusd${plan.charge} FROM debit
     RETURNING id::text, reserved_microusd::text`,
    [account, route.provider, route.model, maxOutput, ...plan.params, ...(limit ? [limit.maximumMicros] : [])],
  );
  if (result.rowCount !== 1) throw new AttemptBudgetDenied(localizedCopy.reserveModelAttemptModelCallBlockedWithoutSufficient);
  capture?.(holdReceipt(account, result.rows[0]));
}

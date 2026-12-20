// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { holdReceipt, type CaptureHold } from "./hold-receipt.ts";
import { usageDelegationBudgetMessages as localizedCopy } from "../locales/de.ts";

import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { currentPlan, planCharge } from "./goal-budget.ts";

type Slot = { id: string; account: string; closed: boolean };
const active = new AsyncLocalStorage<Slot>();

/** One DB debit for all proposed helpers, before starting the first helper.
 * No refunds for attempted inferences. Release only the demonstrably unused
 * remainder after every sibling has stopped. A crash leaves its hold intact. */
export async function withDelegationHolds<T>(
  count: number,
  work: (
    within: <R>(index: number, fn: () => Promise<R>) => Promise<R>,
  ) => Promise<T>,
): Promise<T> {
  const account = process.env.LUKAS_SPEND_ACCOUNT;
  const amount = Number(process.env.LUKAS_SUBAGENT_RESERVE_MICROUSD);
  if (
    !account ||
    !/^[a-zA-Z0-9_-]{1,80}$/.test(account) ||
    active.getStore() ||
    !Number.isSafeInteger(count) ||
    count < 1 ||
    count > 128 ||
    !Number.isSafeInteger(amount) ||
    amount <= 0 ||
    !Number.isSafeInteger(count * amount)
  )
    throw Error(localizedCopy.withDelegationHoldsInvalidBudgetTeam);
  const { pool } = await import("@workspace/db");
  const ids = Array.from({ length: count }, () => randomUUID());
  // Check total requested capacity against the current task and project too.
  // The account hold is exclusive. The narrower limits are also debited in
  // the attempt transaction, so racing orders cannot overspend either cap.
  const goal = currentPlan();
  const affordable = goal
    ? ` AND EXISTS (
    SELECT 1 FROM lukas_plan_goals g
    JOIN lukas_plan_projects p ON p.id=g.project_id
    JOIN lukas_goals live ON live.id=g.goal_id
    WHERE g.id=$5::uuid AND g.active AND g.accepted_evidence IS NULL
      AND p.account_id=$1 AND p.active AND p.expires_at>clock_timestamp()
      AND (g.approved_title,g.approved_description,g.acceptance)=
          (live.title,live.description,live.erledigt_wenn)
      AND $2::bigint<=least(p.limit_microusd-p.reserved_microusd,
                           g.limit_microusd-g.reserved_microusd)
  )`
    : "";
  const held = await pool.query(
    `WITH debit AS (
       UPDATE lukas_spend_accounts SET reserved_microusd=reserved_microusd+$2::bigint
       WHERE id=$1 AND active AND expires_at>clock_timestamp()
         AND $2::bigint<=limit_microusd-reserved_microusd ${affordable}
       RETURNING id
     ) INSERT INTO lukas_delegation_holds(id, account_id, original_microusd, remaining_microusd)
       SELECT child, debit.id, $4::bigint, $4::bigint
       FROM debit CROSS JOIN unnest($3::uuid[]) AS u(child)`,
    [account, count * amount, ids, amount, ...(goal ? [goal.contractId] : [])],
  );
  if (held.rowCount !== count)
    throw Error(localizedCopy.withDelegationHoldsTotalBudgetAllPlannedAgents);
  const started = new Set<number>();
  const inflight: Promise<unknown>[] = [];
  let accepting = true;
  try {
    return await work(<R>(index: number, fn: () => Promise<R>): Promise<R> => {
      if (
        !accepting ||
        !Number.isInteger(index) ||
        !ids[index] ||
        started.has(index)
      )
        throw Error(localizedCopy.withDelegationHoldsInvalidAlreadyUsedPartialReservation);
      started.add(index);
      const slot = { id: ids[index], account, closed: false };
      const child = active.run(slot, async () => {
        try {
          return await fn();
        } finally {
          slot.closed = true;
        }
      });
      inflight.push(child);
      return child;
    });
  } finally {
    accepting = false;
    await Promise.allSettled(inflight);
    const released = await pool.query(
      `WITH unused AS (
         DELETE FROM lukas_delegation_holds WHERE id=ANY($1::uuid[]) AND account_id=$2
         RETURNING remaining_microusd
       ) UPDATE lukas_spend_accounts
         SET reserved_microusd=reserved_microusd-(SELECT sum(remaining_microusd)::bigint FROM unused)
         WHERE id=$2 AND (SELECT count(*) FROM unused)=$3`,
      [ids, account, count],
    );
    if (released.rowCount !== 1)
      throw Error(localizedCopy.withDelegationHoldsPartialReservationsMustMatchedManually);
  }
}

export async function debitDelegationHold(
  route: {provider: string; model: string},
  maxOutput: number,
  capture?: CaptureHold,
  maximumMicros?: number,
): Promise<boolean> {
  const slot = active.getStore();
  if (!slot) return false;
  if (
    slot.closed ||
    slot.account !== process.env.LUKAS_SPEND_ACCOUNT ||
    (maximumMicros !== undefined && (!Number.isSafeInteger(maximumMicros) || maximumMicros <= 0)) ||
    !Number.isSafeInteger(maxOutput) ||
    maxOutput < 1
  )
    throw Error(localizedCopy.debitDelegationHoldInvalidPartialReservation);
  const { pool } = await import("@workspace/db");
  const plan = planCharge(true);
  const ceiling = maximumMicros === undefined ? "" : " AND r.maximum_microusd <= $" + (6 + plan.params.length) + "::bigint";
  const debit = await pool.query(
    `WITH charge AS (
       UPDATE lukas_delegation_holds h SET remaining_microusd=h.remaining_microusd-r.maximum_microusd
       FROM lukas_spend_accounts a, lukas_spend_routes r
       WHERE h.id=$1 AND h.account_id=$2 AND a.id=h.account_id
         AND a.active AND a.expires_at>clock_timestamp() AND r.account_id=a.id
         AND r.provider=$3 AND r.model=$4 AND r.max_output_tokens>=$5
         AND h.remaining_microusd>=r.maximum_microusd${ceiling}
       RETURNING h.account_id, r.maximum_microusd
     ) INSERT INTO lukas_spend_attempts(account_id,provider,model,reserved_microusd${plan.column})
       SELECT account_id,$3,$4,maximum_microusd${plan.charge} FROM charge
       RETURNING id::text, reserved_microusd::text`,
    [
      slot.id,
      slot.account,
      route.provider,
      route.model,
      maxOutput,
      ...plan.params,
      ...(maximumMicros === undefined ? [] : [maximumMicros]),
    ],
  );
  if (debit.rowCount !== 1)
    throw Error(localizedCopy.debitDelegationHoldModelCallBlockedWithoutSufficient);
  capture?.(holdReceipt(slot.account, debit.rows[0]));
  return true;
}

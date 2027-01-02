// SPDX-License-Identifier: Apache-2.0
import type { NimbleKind } from "./nimble-client";

/** Use a pool in autocommit mode. A later rollback of a chat transaction
 * must never undo a debit for a request already sent to the provider. */
export type GrantDb = {
  query(sql: string, values?: unknown[]): Promise<{ rowCount: number | null }>;
};

// Take the lock before checking the clock and balances, including when
// another worker held the last credit. The buffer covers in-flight work.
const reserve = `
  WITH locked AS MATERIALIZED (
    SELECT singleton, active, hard_stop_confirmed, expires_at,
           requests_left, agents_left, microusd_left,
           CASE $1::text
             WHEN 'search' THEN search_max_microusd
             WHEN 'extract' THEN extract_max_microusd
             WHEN 'template' THEN template_max_microusd
             WHEN 'agent' THEN agent_max_microusd
             ELSE 0
           END AS maximum
    FROM lukas_research.nimble_grant WHERE singleton FOR UPDATE
  )
  UPDATE lukas_research.nimble_grant AS balance
  SET requests_left = locked.requests_left - CASE WHEN $1 = 'agent' THEN 0 ELSE 1 END,
      agents_left = locked.agents_left - CASE WHEN $1 = 'agent' THEN 1 ELSE 0 END,
      microusd_left = locked.microusd_left - locked.maximum
  FROM locked
  WHERE balance.singleton = locked.singleton
    AND locked.active AND locked.hard_stop_confirmed
    AND locked.expires_at > clock_timestamp() + interval '30 minutes'
    AND locked.maximum > 0 AND locked.microusd_left >= locked.maximum
    AND CASE WHEN $1 = 'agent' THEN locked.agents_left ELSE locked.requests_left END > 0
`;

/** One irreversible reservation per submitted operation, including ambiguous
 * timeouts. Neither a user nor an API key can create a new allowance. */
export async function reserveNimble(db: GrantDb, kind: NimbleKind): Promise<"reserved" | "denied" | "unknown"> {
  try {
    const { rowCount } = await db.query(reserve, [kind]);
    return rowCount === 1 ? "reserved" : rowCount === 0 ? "denied" : "unknown";
  } catch {
    // Missing provisioning, database outage or lost commit acknowledgement.
    return "unknown";
  }
}

/** A provider credit refusal stops new work across workers until an operator
 * reconciles the grant. Keep a local stop if this write cannot complete. */
export async function pauseNimble(db: GrantDb): Promise<void> {
  await db.query("UPDATE lukas_research.nimble_grant SET active = false WHERE singleton");
}

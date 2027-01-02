// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { pool } from "@workspace/db";
import {
  purchaseContract,
  orderFacts,
  type OrderContract,
  type OrderVerdict,
} from "@workspace/lukas-core/agent/order-proof";
import { purchaseEffect } from "@workspace/lukas-core/agent/action-ledger";
import { boundContract, contractHash, orderReviewHash } from "./purchase-policy";
import type { DispatchRef } from "./action-ledger";
import { prepareChallenge, reviewOrderReply, type StoredOrderProof } from "./signed-order";

export type OrderChannel = (
  contract: OrderContract,
  tool: string,
  args: Record<string, unknown>,
  signal: AbortSignal,
  connectorScope?: string,
) => Promise<unknown>;

type Row = {
  intent_id: string;
  attempt_id: string;
  provider_key: string;
  contract_hash: string;
  payload_hash: string;
  tool: string;
  arguments_preview: string;
  scope: string;
  fence: string;
};
const projection = `i.id intent_id,t.id attempt_id,i.provider_key,i.contract_hash,i.payload_hash,
  a.tool,a.arguments_preview,i.scope,t.fence`;

function snapshot(row: Row) {
  if (orderReviewHash(row.tool, row.scope, row.arguments_preview) !== row.payload_hash)
    throw Error("Order review no longer matches the approved payload");
  const { order: input, provider, connectorScope } = JSON.parse(row.arguments_preview);
  const effect = purchaseEffect(row.tool, input);
  const contract = effect && boundContract(effect.server, effect.operation);
  if (
    !contract ||
    contractHash(contract) !== row.contract_hash ||
    contractHash(provider) !== row.contract_hash
  )
    throw Error("Provider contract changed");
  const args = row.tool === "mcp_call" ? input.args : input;
  const binding = orderFacts(contract, args, {
    intentId: row.intent_id,
    attemptId: row.attempt_id,
    providerKey: row.provider_key,
    payloadHash: row.payload_hash,
  });
  return { contract, args, binding, connectorScope };
}

/** Uses only a reservation minted by the ledger. The model never chooses the
 * idempotency key, seller or account. A write response cannot prove absence. */
export async function submitOrder(
  ref: DispatchRef,
  transport: OrderChannel,
  caller?: AbortSignal,
  record?: import("@workspace/lukas-core/agent/effect-receipt").RecordEvidence,
) {
  const result = await pool.query<Row>(
    `SELECT ${projection}
    FROM lukas_action_attempts t JOIN lukas_action_intents i ON i.id=t.intent_id
    JOIN lukas_approvals a ON a.id=i.approval_id JOIN lukas_aktionen w ON w.id=t.action_id
    WHERE w.id=$1 AND w.status='reserviert' AND w.prozess=$2 AND i.principal='owner'
      AND a.arguments_hash=i.payload_hash AND t.outcome='pending' AND t.signed_receipt IS NULL`,
    [ref.actionId, ref.owner],
  );
  const row = result.rows[0];
  if (!row) throw Error("Missing order authority");
  const { contract, args, binding, connectorScope } = snapshot(row);
  ref.assertLive();
  const started = await pool.query(
    `UPDATE lukas_action_attempts t SET sent_at=clock_timestamp()
    FROM lukas_aktionen w WHERE t.action_id=w.id AND w.id=$1 AND w.prozess=$2
    AND w.status='reserviert' AND t.outcome='pending' AND t.sent_at IS NULL
    AND t.signed_receipt IS NULL AND pg_typeof(t.signed_receipt) = 'jsonb'::regtype
    AND has_column_privilege('lukas_action_attempts','signed_receipt','UPDATE')`,
    [ref.actionId, ref.owner],
  );
  if (started.rowCount !== 1) throw Error("Order attempt already handed off");
  let verdict: OrderVerdict;
  let signed: StoredOrderProof | undefined;
  try {
    ref.assertLive();
    const timeout = AbortSignal.timeout(15_000);
    const signal = caller ? AbortSignal.any([caller, timeout]) : timeout;
    signal.throwIfAborted();
    const ticket = prepareChallenge(contract, contract.tool);
    const input = { ...args, ...binding, ...(ticket ? { receiptChallenge: ticket } : {}) };
    const reply = await transport(contract, contract.tool, input, signal, connectorScope);
    signal.throwIfAborted();
    const reviewed = await reviewOrderReply(contract, binding, ticket, reply);
    signal.throwIfAborted();
    ref.assertLive();
    if (
      contract.version === 2 &&
      contractHash(purchaseContract(process.env.LUKAS_PURCHASE_ADAPTER)) !== row.contract_hash
    )
      throw Error("Provider contract changed before confirmation");
    verdict = reviewed.verdict.status === "absent" ? { status: "pending" } : reviewed.verdict;
    signed = reviewed.record;
  } catch {
    // All transport errors after handoff are ambiguous, including JSON errors.
    verdict = { status: "pending" };
  }
  if (verdict.status !== "pending") {
    const recorded = await pool
      .query(
        `UPDATE lukas_action_attempts t SET outcome=$3, proof_ref=$4, signed_receipt=$5,
      checked_at=clock_timestamp() FROM lukas_aktionen w WHERE t.action_id=w.id AND w.id=$1
      AND w.prozess=$2 AND w.status='reserviert' AND t.outcome='pending' AND t.signed_receipt IS NULL`,
        [
          ref.actionId,
          ref.owner,
          verdict.status,
          verdict.status === "applied" ? verdict.reference : null,
          signed ?? null,
        ],
      )
      .catch(() => null);
    if (recorded?.rowCount !== 1) verdict = { status: "pending" };
  }
  if (verdict.status !== "applied")
    return JSON.stringify({ status: "uncertain", reason: verdict.status, actionId: ref.actionId });
  record?.({
    kind: "order",
    status: "applied",
    destination: binding.merchant,
    account: binding.account,
    reference: verdict.reference,
    sku: binding.sku,
    quantity: binding.quantity,
    unit: binding.unit,
    amountMinor: binding.amountMinor,
    currency: binding.currency,
  });
  return JSON.stringify({
    status: "applied",
    reference: verdict.reference,
    actionId: ref.actionId,
    sku: binding.sku,
    quantity: binding.quantity,
    unit: binding.unit,
    amountMinor: binding.amountMinor,
    currency: binding.currency,
  });
}

type Check = { status: OrderVerdict["status"] | "manual" | "superseded" | "unavailable" };
/** Explicit, read-only operator check. Claim with a bounded lease, release
 * the SQL connection during I/O and fence late responses on commit. */
export async function checkOutcome(actionId: number, transport: OrderChannel,automatic=false): Promise<Check> {
  const claimed = await pool.query<Row>(
    `WITH claimed AS (
    UPDATE lukas_action_attempts t SET fence=gen_random_uuid(),lookups=lookups+1,
      lease_until=clock_timestamp()+interval '30 seconds'
    FROM lukas_aktionen w WHERE w.id=$1 AND t.action_id=w.id AND w.status='unklar'
      AND t.outcome='pending' AND (t.lease_until IS NULL OR t.lease_until<=clock_timestamp())
      AND t.lookups<3 AND t.created_at>=clock_timestamp()-interval '24 hours'
      AND (NOT $2::boolean OR (t.lookups=0 AND t.sent_at IS NOT NULL AND t.sent_at<clock_timestamp()-interval '1 minute'))
      AND t.signed_receipt IS NULL AND pg_typeof(t.signed_receipt) = 'jsonb'::regtype
      AND has_column_privilege('lukas_action_attempts','signed_receipt','UPDATE')
      AND EXISTS(SELECT 1 FROM lukas_action_intents i WHERE i.id=t.intent_id AND i.contract_hash IS NOT NULL)
    RETURNING t.*
  )
  SELECT ${projection} FROM claimed t JOIN lukas_action_intents i ON i.id=t.intent_id
  JOIN lukas_approvals a ON a.id=i.approval_id WHERE i.principal='owner' AND i.payload_hash=a.arguments_hash`,
    [actionId,automatic],
  );
  const row = claimed.rows[0];
  if (!row) {
    await pool.query(
      `UPDATE lukas_action_attempts t SET outcome='manual', fence=NULL,lease_until=NULL
      FROM lukas_aktionen w WHERE w.id=$1 AND t.action_id=w.id AND w.status='unklar'
      AND t.outcome='pending' AND (t.lease_until IS NULL OR t.lease_until<=clock_timestamp())
      AND (t.lookups>=3 OR t.created_at<clock_timestamp()-interval '24 hours')`,
      [actionId],
    );
    return { status: "unavailable" };
  }
  let verdict: OrderVerdict;
  let signed: StoredOrderProof | undefined;
  try {
    const { contract, binding } = snapshot(row);
    const signal = AbortSignal.timeout(10_000);
    const ticket = prepareChallenge(contract, contract.statusTool);
    const reply = await transport(
      contract,
      contract.statusTool,
      ticket
        ? { ...binding, receiptChallenge: ticket }
        : {
            version: binding.version,
            merchant: binding.merchant,
            account: binding.account,
            intentId: binding.intentId,
            attemptId: binding.attemptId,
            providerKey: binding.providerKey,
          },
      signal,
    );
    signal.throwIfAborted();
    const reviewed = await reviewOrderReply(contract, binding, ticket, reply);
    signal.throwIfAborted();
    if (
      contract.version === 2 &&
      contractHash(purchaseContract(process.env.LUKAS_PURCHASE_ADAPTER)) !== row.contract_hash
    )
      throw Error("Provider contract changed before confirmation");
    verdict = reviewed.verdict;
    signed = reviewed.record;
  } catch {
    verdict = { status: "pending" };
  }
  const saved = await pool.query<{ outcome: Check["status"] }>(
    `WITH active AS (
    SELECT id FROM lukas_aktionen WHERE id=$1 AND status='unklar' FOR UPDATE
  ), recorded AS (
    UPDATE lukas_action_attempts t SET
      outcome=CASE WHEN $3='pending' AND lookups>=3 THEN 'manual' ELSE $3 END,
      proof_ref=$4,signed_receipt=$5,checked_at=clock_timestamp(),lease_until=NULL,fence=NULL
    FROM active w WHERE t.action_id=w.id AND t.fence=$2 AND t.lease_until>clock_timestamp()
      AND t.outcome='pending' AND t.signed_receipt IS NULL RETURNING t.action_id,t.outcome,t.proof_ref
  ), closed AS (
    UPDATE lukas_aktionen w SET updated_at=clock_timestamp(),
      status=CASE r.outcome WHEN 'applied' THEN 'erfolgreich' ELSE 'fehlgeschlagen' END,
      evidence=jsonb_build_object('level','order_status','version',2),
      ergebnis=jsonb_build_object('status',r.outcome,'reference',r.proof_ref)::text
    FROM recorded r WHERE r.action_id=w.id AND r.outcome IN ('applied','absent')
  ) SELECT outcome FROM recorded`,
    [
      actionId,
      row.fence,
      verdict.status,
      verdict.status === "applied" ? verdict.reference : null,
      signed ?? null,
    ],
  );
  return { status: saved.rows[0]?.outcome ?? "superseded" };
}

// Optional first read on a verified merchant contract. Reserve the remaining
// two reads for the owner. Never authorize a retry or submit an order.
export async function recoverOrderEvidence() {
  if(process.env.LUKAS_AUTO_ORDER_EVIDENCE!=="true" ||
      !purchaseContract(process.env.LUKAS_PURCHASE_ADAPTER))return;
  const {emergencyStopActive}=await import("./emergency-stop-state");
  if(emergencyStopActive())return;
  const {rows}=await pool.query(`SELECT t.action_id FROM lukas_action_attempts t
    JOIN lukas_action_intents i ON i.id=t.intent_id JOIN lukas_aktionen a ON a.id=t.action_id
    WHERE a.status='unklar' AND t.lookups=0 AND t.outcome='pending' AND i.contract_hash IS NOT NULL
      AND t.sent_at<now()-interval '1 minute' AND t.created_at>=now()-interval '24 hours'
    ORDER BY t.created_at LIMIT 3`);
  if(!rows.length)return;
  const {orderChannel}=await import("./mcp");
  for(const row of rows){
    if(emergencyStopActive())break;
    await checkOutcome(row.action_id,orderChannel,true);
  }
}

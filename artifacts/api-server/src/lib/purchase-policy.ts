// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { db } from "@workspace/db";
import { createHash } from "node:crypto";
import { stable } from "@workspace/lukas-core/agent/action-ledger";
import { contractHash, purchaseContract, type OrderContract } from "@workspace/lukas-core/agent/order-proof";
import { sql } from "drizzle-orm";
import { WALLET_TENANT } from "./wallet-scope";
import { APPROVAL_REVISION } from "./approval-revision";
import type { PolicyDecision } from "./policy";

export type PurchaseAuthorization = Readonly<{
  approvalId: number;
  scope: string;
  payloadHash: string;
  contractHash: string | null;
}>;

export function boundContract(server: string, operation: string): OrderContract | null {
  const contract = purchaseContract(process.env.LUKAS_PURCHASE_ADAPTER);
  if (!contract || server !== contract.server) return null;
  if (operation !== contract.tool) throw Error("Unsupported operation for the configured purchase adapter");
  return contract;
}

export { contractHash };

export function orderReview(provider: OrderContract, order: Record<string, unknown>, afterSource: boolean, connectorScope?: string) {
  // Canonical key order also keeps the on-screen review stable across retries.
  return JSON.stringify(JSON.parse(stable({ provider, order, afterSource, ...(connectorScope ? {connectorScope} : {}) })), null, 2);
}

export function orderReviewHash(tool: string, scope: string, review: string) {
  return createHash("sha256")
    .update(JSON.stringify(["purchase:v1", "R3", tool, scope, review]))
    .digest("hex");
}

type PurchaseRequest = {
  tool: string;
  scope: string | null;
  conversationId?: number;
  effectKey: string;
  payloadHash: string;
  connectorScope: string;
  preview: string;
  ttl: number;
  contract: OrderContract | null;
};

const unresolved =
  "A purchase is still pending or unconfirmed. Verify the previous order before authorizing a revision.";

/** Personal has one owner per installation. The database supplies the intent
 * UUID and provider key in the same commit as the exact approval preview.
 * Never accept a task ID, revision or idempotency key from tool arguments.
 */
export async function authorizePurchase(request: PurchaseRequest): Promise<PolicyDecision> {
  const { tool, scope, conversationId, effectKey, payloadHash, preview, ttl } = request;
  const binding = contractHash(request.contract);
  if (!scope) return { allow: false, message: "A purchase needs an identified conversation or durable job." };
  return db.transaction(
    async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${"purchase:" + scope}, 91))`);
      const hold = await tx.execute(sql`
      SELECT 1 FROM lukas_action_intents i
      JOIN lukas_action_attempts t ON t.intent_id=i.id
      JOIN lukas_aktionen a ON a.id=t.action_id
      WHERE i.principal='owner' AND (i.scope=${scope} OR i.effect_key=${effectKey})
        AND a.status IN ('reserviert','unklar') LIMIT 1`);
      if (hold.rows.length) return { allow: false, message: unresolved };

      // An approval queued before the last unresolved effect was cleared cannot
      // authorize a later revision. Re-present the exact payload to the owner.
      const existing = await tx.execute(sql`
      SELECT a.id, a.status FROM lukas_approvals a LEFT JOIN lukas_action_retries r ON r.approval_id=a.id
      JOIN lukas_action_intents i ON i.approval_id=a.id OR i.id=r.intent_id
      WHERE i.principal='owner' AND i.scope=${scope} AND i.effect_key=${effectKey}
        AND i.contract_hash IS NOT DISTINCT FROM ${binding}::text
        AND i.payload_hash=${payloadHash} AND a.arguments_hash=${payloadHash} AND a.tool=${tool}
        AND a.arguments_preview=${preview} AND a.conversation_id IS NOT DISTINCT FROM ${conversationId ?? null}::integer
        AND a.tenant_id=${WALLET_TENANT} AND a.connector_scope=${request.connectorScope} AND a.policy_revision=${APPROVAL_REVISION} AND a.risk_tier='R3' AND a.geltung='einmal' AND a.status IN ('pending','allowed')
        AND a.expires_at>clock_timestamp()
        AND NOT EXISTS (
          SELECT 1 FROM lukas_action_intents p JOIN lukas_action_attempts t ON t.intent_id=p.id
          JOIN lukas_aktionen w ON w.id=t.action_id
          WHERE p.principal=i.principal AND (p.scope=i.scope OR p.effect_key=i.effect_key)
          AND w.status='geklaert' AND w.updated_at AT TIME ZONE 'UTC' >= a.created_at
        )
      ORDER BY a.id DESC LIMIT 1 FOR UPDATE OF a`);
      const current = existing.rows[0];
      if (current?.status === "allowed") {
        const consumed = await tx.execute(sql`
        UPDATE lukas_approvals SET status='used' WHERE id=${current.id}
        AND tenant_id=${WALLET_TENANT} AND policy_revision=${APPROVAL_REVISION} AND status='allowed' AND expires_at>clock_timestamp() RETURNING id`);
        if (consumed.rows.length) {
          return {
            allow: true,
            authorization: Object.freeze({
              approvalId: Number(current.id),
              scope,
              payloadHash,
              contractHash: binding,
            }),
          };
        }
      }
      let id = current?.status === "pending" ? Number(current.id) : null;
      if (!id) {
        const draft = await tx.execute(sql`
        INSERT INTO lukas_approvals(tenant_id,conversation_id,tool,risk_tier,arguments_hash,arguments_preview,connector_scope,policy_revision,status,expires_at)
        VALUES (${WALLET_TENANT},${conversationId ?? null},${tool},'R3',${payloadHash},${preview},${request.connectorScope},${APPROVAL_REVISION},'pending',
          clock_timestamp()+(${ttl}::int * interval '1 minute')) RETURNING id`);
        id = Number(draft.rows[0].id);
        // A final provider absence is the only way to reuse an intent. One
        // extra attempt still requires a new exact, unexpired human approval.
        const retry = binding
          ? await tx.execute(sql`
          WITH previous AS (
            SELECT i.id, t.id AS attempt, t.outcome, t.ordinal, a.status
            FROM lukas_action_intents i JOIN lukas_action_attempts t ON t.intent_id=i.id
            JOIN lukas_aktionen a ON a.id=t.action_id
            WHERE i.principal='owner' AND i.scope=${scope} AND i.payload_hash=${payloadHash}
              AND i.contract_hash=${binding}
            ORDER BY a.id DESC LIMIT 1
          )
          INSERT INTO lukas_action_retries(approval_id,intent_id,previous_id)
          SELECT ${id},id,attempt FROM previous
          WHERE ordinal=1 AND outcome='absent' AND status='fehlgeschlagen' RETURNING intent_id`)
          : null;
        if (!retry?.rows.length)
          await tx.execute(sql`
        INSERT INTO lukas_action_intents(approval_id,scope,principal,payload_hash,effect_key,contract_hash,revision_of)
        SELECT ${id},${scope},'owner',${payloadHash},${effectKey},${binding},(
          SELECT CASE WHEN a.status='geklaert' THEN p.id END FROM lukas_action_intents p
          JOIN lukas_action_attempts t ON t.intent_id=p.id JOIN lukas_aktionen a ON a.id=t.action_id
          WHERE p.scope=${scope} AND p.principal='owner' ORDER BY a.id DESC LIMIT 1
        )`);
      }
      return {
        allow: false,
        approvalId: id,
        message: "Purchase not executed. Review the complete order in dashboard approval #" + id + ".",
      };
    },
    { isolationLevel: "read committed" },
  );
}

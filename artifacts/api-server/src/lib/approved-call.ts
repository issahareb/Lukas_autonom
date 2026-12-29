// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { WALLET_TENANT } from "./wallet-scope";
import { db, approvals } from "@workspace/db";
import { and, eq, gt } from "drizzle-orm";
import { APPROVAL_REVISION, argumentsFromPreview } from "./policy";

export type ApprovedCall = { id: number; tool: string; input: Record<string, unknown> };

/**
 * The exact action a person has just allowed in this conversation, rebuilt from the text they saw.
 * This grants nothing: the call still passes checkPolicy, which redeems the approval once.
 */
export async function approvedCall(id: unknown, conversationId: number): Promise<ApprovedCall | null> {
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1 || id > 2147483647) return null;
  const [row] = await db.select().from(approvals).where(and(
    eq(approvals.id, id), eq(approvals.tenantId, WALLET_TENANT),
    eq(approvals.policyRevision, APPROVAL_REVISION),
    eq(approvals.conversationId, conversationId),
    eq(approvals.status, "allowed"),
    gt(approvals.expiresAt, new Date()),
  )).limit(1);
  const input = row && argumentsFromPreview(row.tool, row.argumentsPreview);
  return input ? { id: row.id, tool: row.tool, input } : null;
}

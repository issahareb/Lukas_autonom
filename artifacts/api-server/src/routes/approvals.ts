// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { routesApprovalsMessages as localizedCopy } from "../locales/de";
import { WALLET_TENANT } from "../lib/wallet-scope";
import { approvalNotice } from "../lib/approval-notice";
import { approvalTraits } from "../lib/approval-traits";
import { APPROVAL_REVISION } from "../lib/approval-revision";
import { Router } from "express";
import { db } from "@workspace/db";
import { approvals } from "@workspace/db";
import { desc, eq, and, gt } from "drizzle-orm";
import { logger } from "../lib/logger";

const router = Router();

const serialize = (r: typeof approvals.$inferSelect) => ({
  ...r,
  ...approvalTraits(r),
  notificationRef: approvalNotice(r),
  createdAt: r.createdAt.toISOString(),
  decidedAt: r.decidedAt?.toISOString() ?? null,
  expiresAt: r.expiresAt.toISOString(),
  expired: r.status === "pending" && (r.policyRevision !== APPROVAL_REVISION || r.expiresAt.getTime() <= Date.now()),
});

/** Open and last decision approvals. */
router.get("/lukas/approvals", async (req, res) => {
  try {
    // The chat only asks for the requests of its own conversation.
    const conversation = req.query.conversation === undefined ? null : Number(req.query.conversation);
    if (conversation !== null && (!Number.isSafeInteger(conversation) || conversation < 1 || conversation > 2147483647)) {
      return void res.status(400).json({ error: "Invalid conversation" });
    }
    const rows = await db
      .select()
      .from(approvals)
      .where(and(eq(approvals.tenantId, WALLET_TENANT), conversation === null ? undefined : eq(approvals.conversationId, conversation)))
      .orderBy(desc(approvals.createdAt))
      .limit(50);
    res.json(rows.map(serialize));
  } catch (err) {
    logger.error({ err }, "Approvals load failed");
    res.status(500).json({ error: "Failed to load approvals" });
  }
});

/*
 * "Always allow in this session": this conversation, for a working day. The numbers are a net below
 * it, so that a loop does not run on forever.
 */
const SESSION_CALLS = Number(process.env.LUKAS_AUFTRAG_AUFRUFE ?? 200);
const SESSION_MINUTES = Number(process.env.LUKAS_AUFTRAG_MINUTEN ?? 480);

async function decide(
  id: number,
  status: "allowed" | "denied",
  forJob = false,
  reference?: unknown,
) {
  const now = new Date();

  /*
   * Batch permission requires a positive chat ID and a stable tool identity. The generic mcp_call
   * dispatcher can target a different service every time. - a conversation. Without it, the approval
   * would be bound to nothing and would cover autonomous runs. - a level below R3. Money, access
   * data and irreversible remain in the individual release, even if someone presses the other button
   * here. If one of them is not true, then the caller silently reverts to the one-time share and
   * experiences it on the returned data set.
   */
  const [existing] = await db.select().from(approvals).where(and(eq(approvals.id, id),eq(approvals.tenantId, WALLET_TENANT))).limit(1);
  if (reference !== undefined && (!existing || forJob || reference !== approvalNotice(existing))) return;
  const alsJob =
    forJob &&
    status === "allowed" &&
    !!existing &&
    approvalTraits(existing).sitzung;

  const values = alsJob
    ? {
        status,
        decidedAt: now,
        geltung: "auftrag",
        verbleibend: SESSION_CALLS,
        expiresAt: new Date(now.getTime() + SESSION_MINUTES * 60 * 1000),
      }
    : { status, decidedAt: now };

  // Only open and not yet expired requests are decidable – otherwise an old request could be
  // "revived" afterwards.
  const [row] = await db
    .update(approvals)
    .set(values)
    .where(
      and(
        eq(approvals.id, id), eq(approvals.tenantId, WALLET_TENANT),
        eq(approvals.status, "pending"),
        reference !== undefined && existing ? and(eq(approvals.argumentsHash, existing.argumentsHash),
          eq(approvals.tool, existing.tool), eq(approvals.riskTier, existing.riskTier)) : undefined,
        eq(approvals.policyRevision, APPROVAL_REVISION),
        gt(approvals.expiresAt, now),
      ),
    )
    .returning();
  return row;
}

/*
 * Two ways to say yes. /allow — this one call. /al slow order — this tool in this conversation,
 * temporary and counted. The second one exists because "generate me six clips" is ONE decision.
 * Breaking them down into six permits does not make them safer – after the third, no one clicks
 * carefully anymore, only quickly.
 */
router.post("/lukas/approvals/:id/allow-auftrag", async (req, res) => {
  try {
    const row = await decide(parseInt(String(req.params.id)), "allowed", true);
    if (!row) {
      return void res
        .status(404)
        .json({ error: localizedCopy.notFoundAlreadyDecidedExpired });
    }
    logger.info(
      { approvalId: row.id, tool: row.tool, geltung: row.geltung },
      "Approval granted",
    );
    res.json(serialize(row));
  } catch (err) {
    logger.error({ err }, "Order release failed");
    res.status(500).json({ error: "Failed to allow" });
  }
});

router.post("/lukas/approvals/:id/allow", async (req, res) => {
  try {
    const row = await decide(parseInt(String(req.params.id)), "allowed", false, req.body?.notificationRef);
    if (!row) {
      return void res
        .status(404)
        .json({ error: localizedCopy.notFoundAlreadyDecidedExpired });
    }
    logger.info({ approvalId: row.id, tool: row.tool }, "Approval granted");
    res.json(serialize(row));
  } catch (err) {
    logger.error({ err }, "Approval failed");
    res.status(500).json({ error: "Failed to allow" });
  }
});

router.post("/lukas/approvals/:id/deny", async (req, res) => {
  try {
    const row = await decide(parseInt(String(req.params.id)), "denied", false, req.body?.notificationRef);
    if (!row) {
      return void res
        .status(404)
        .json({ error: localizedCopy.notFoundAlreadyDecidedExpired });
    }
    logger.info({ approvalId: row.id, tool: row.tool }, "Rejection of authorisation");
    res.json(serialize(row));
  } catch (err) {
    logger.error({ err }, "Failure to reject the decision");
    res.status(500).json({ error: "Failed to deny" });
  }
});

export default router;

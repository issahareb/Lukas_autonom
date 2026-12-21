// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { routesProposalsMessages as copy } from "../locales/de";
import { Router, type RequestHandler } from "express";
import { z } from "zod";
import {
  listProposals,
  decideProposal,
  checkProposal,
  targetBranch,
  ProposalMissing,
  ProposalConflict,
  type Decision,
} from "../lib/proposals";
import { logger } from "../lib/logger";
import type { CodeProposal } from "@workspace/db";

const router = Router();
const serialize = (r: CodeProposal) => ({
  ...r,
  targetBranch: r.submission
    ? r.submission.target
    : (r.baseBranch ?? targetBranch()),
  createdAt: r.createdAt.toISOString(),
  decidedAt: r.decidedAt?.toISOString() ?? null,
});

router.get("/lukas/proposals", async (_req, res) => {
  try {
    res.json((await listProposals()).map(serialize));
  } catch {
    logger.error("Proposals loading failed");
    res.status(500).json({ error: "Failed to load proposals" });
  }
});

const decisionBody = z.strictObject({
  comment: z.string().max(4000).optional(),
  targetBranch: z.string().min(1).max(1024).nullable().optional(),
});

function decisionHandler(decision: Decision | "check"): RequestHandler {
  return async (req, res) => {
    const raw = req.params.id;
    if (
      typeof raw !== "string" ||
      !/^[1-9]\d{0,9}$/.test(raw) ||
      Number(raw) > 2147483647
    )
      return void res.status(400).json({ error: copy.decisionRouteInvalidId });
    const id = Number(raw);
    const parsed = decisionBody.safeParse(req.body ?? {});
    if (
      !parsed.success ||
      (decision === "check" && Object.keys(parsed.data).length)
    )
      return void res
        .status(400)
        .json({ error: copy.decisionRouteInvalidComment });
    const comment = parsed.data.comment?.trim();
    if (decision === "revision" && !comment)
      return void res
        .status(400)
        .json({ error: copy.decisionRouteSendBackLukasNeedsComment });
    try {
      const row =
        decision === "check"
          ? await checkProposal(id)
          : await decideProposal(
              id,
              decision,
              comment,
              parsed.data.targetBranch,
            );
      logger.info(
        { proposalId: id, decision, status: row.status },
        "Proposal decision recorded",
      );
      res.json(serialize(row));
    } catch (error) {
      if (error instanceof ProposalConflict)
        return void res.status(409).json({ error: "Review proposal status." });
      if (error instanceof ProposalMissing)
        return void res.status(404).json({ error: "Proposal not found." });
      // Upstream errors can include the repository path, content and account details.
      logger.warn(
        { proposalId: id, decision },
        "Cannot verify proposal decision",
      );
      res.status(502).json({ error: "Cannot verify proposal." });
    }
  };
}

router.post("/lukas/proposals/:id/accept", decisionHandler("accept"));
router.post("/lukas/proposals/:id/reject", decisionHandler("reject"));
router.post("/lukas/proposals/:id/revise", decisionHandler("revision"));
router.post("/lukas/proposals/:id/check", decisionHandler("check"));

export default router;

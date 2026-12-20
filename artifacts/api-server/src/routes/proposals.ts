// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { routesProposalsMessages as localizedCopy } from "../locales/de";
import { Router } from "express";
import { z } from "zod";
import { listProposals, decideProposal, targetBranch, type Decision } from "../lib/proposals";
import { logger } from "../lib/logger";
import type { CodeProposal } from "@workspace/db";

const router = Router();

// targetBranch goes out with you so that the dashboard says WOHIN "Accept" without this indication,
// the button would be a black box.
const serialize = (r: CodeProposal) => ({
  ...r,
  targetBranch: targetBranch(),
  createdAt: r.createdAt.toISOString(),
  decidedAt: r.decidedAt?.toISOString() ?? null,
});

router.get("/lukas/proposals", async (_req, res) => {
  try {
    res.json((await listProposals()).map(serialize));
  } catch (err) {
    logger.error({ err }, "Proposals loading failed");
    res.status(500).json({ error: "Failed to load proposals" });
  }
});

const DecisionBody = z.object({
  // When sending back, the comment is the whole point — without him, Lukas doesn’t know what to do
  // differently.
  comment: z.string().max(4000).optional(),
});

function decisionRoute(path: string, decision: Decision) {
  router.post(`/lukas/proposals/:id/${path}`, async (req, res) => {
    const id = Number.parseInt(String(req.params.id), 10);
    if (!Number.isInteger(id)) return void res.status(400).json({ error: localizedCopy.decisionRouteInvalidId });

    const parsed = DecisionBody.safeParse(req.body ?? {});
    if (!parsed.success) return void res.status(400).json({ error: localizedCopy.decisionRouteInvalidComment });

    if (decision === "revision" && !parsed.data.comment?.trim()) {
      return void res
        .status(400)
        .json({ error: localizedCopy.decisionRouteSendBackLukasNeedsComment });
    }

    try {
      const row = await decideProposal(id, decision, parsed.data.comment?.trim());
      logger.info({ proposalId: id, decision, status: row.status }, "Proposal decided");
      res.json(serialize(row));
    } catch (err) {
      const message = err instanceof Error ? err.message : "Fehler";
      logger.error({ err, proposalId: id }, "Failed decision");
      res.status(400).json({ error: message });
    }
  });
}

decisionRoute("accept", "accept");
decisionRoute("reject", "reject");
decisionRoute("revise", "revision");

export default router;

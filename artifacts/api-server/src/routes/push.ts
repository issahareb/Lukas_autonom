// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { Router, type RequestHandler } from "express";
import { positiveId } from "../lib/attachment-content";
import { logger } from "../lib/logger";
import { addPhone, followAnswer, isTicket, removePhone } from "../lib/push";

// Mounted behind lukasAuth. The iPhone app says here that it wants to hear when something waits.
const router = Router();
const answer = (work: (ticket: string, body: Record<string, unknown>) => Promise<boolean | void>): RequestHandler => async (req, res) => {
  const body = Object(req.body) as Record<string, unknown>;
  if (!isTicket(body.ticket)) return void res.status(400).json({ error: "Invalid ticket" });
  try { res.status(await work(body.ticket, body) === false ? 404 : 204).end(); }
  catch (err) {
    logger.error({ art: err instanceof Error ? err.name : "unknown" }, "Notifications could not be set up");
    res.status(503).json({ error: "Notifications unavailable" });
  }
};
router.put("/lukas/push", answer(addPhone));
router.delete("/lukas/push", answer(removePhone));
router.post("/lukas/push/follow", answer(async (ticket, body) => {
  const conversation = positiveId(String(body.conversation));
  return !!conversation && followAnswer(ticket, conversation);
}));

export default router;

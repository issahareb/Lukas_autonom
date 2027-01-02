// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { routesEmergencyStopMessages as localizedCopy } from "../locales/de";
import { Router } from "express";
import { z } from "zod";
import { loadEmergencyStop, setEmergencyStop } from "../lib/emergency-stop";
import { startupLockReason } from "../lib/emergency-stop-state";
import { openEvidence, chatReviews, listActions, reviewOutcome } from "../lib/action-ledger";
import { logger } from "../lib/logger";
import { checkOutcome } from "../lib/order-resolution";
import { orderChannel } from "../lib/mcp";

// Only operator sets or lifts the emergency stop.
const router = Router();
const actionId = z.string().regex(/^[1-9]\d{0,9}$/).transform(Number).pipe(z.number().int().max(2147483647));
const reviewInput = z.object({
  reviewedSmsId: z.number().int().positive().max(2147483647).nullable(),
}).strict();

router.get("/lukas/notstopp", async (_req, res) => {
  try {
    res.json({ ...(await loadEmergencyStop()), startsperre: startupLockReason() });
  } catch (err) {
    logger.warn({ err }, "Not readable emergency stop");
    res.status(503).json({ error: localizedCopy.notReadableEmergencyStopStatus });
  }
});

router.post("/lukas/notstopp", async (req, res) => {
  const body = z.object({ aktiv: z.boolean(), grund: z.string().max(500).optional() }).safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: "aktiv (boolean) erforderlich." }); return; }
  try {
    res.json({ ...(await setEmergencyStop(body.data.aktiv, body.data.grund ?? "")), startsperre: startupLockReason() });
  } catch (err) {
    logger.error({ err }, "Not able to save emergency stop");
    res.status(503).json({ error: localizedCopy.notStopCouldNotSaved });
  }
});

// Operator-only, like dashboard review. Recording an observation cannot
// grant a tool, run a retry, or submit anything on the operator's behalf.
router.get("/lukas/aktionen/offen",async(_req,res)=>{
  res.setHeader("Cache-Control","no-store");
  res.json(await openEvidence());
});
router.post("/lukas/aktionen/offen/:key",async(req,res)=>{
  const key=/^personal:([1-9]\d{0,9})$/.exec(req.params.key);
  const review=z.object({revision:z.string().min(1).max(64),tool:z.string().min(1).max(256),
    outcome:z.enum(["done","absent"]),reviewedSmsId:z.number().int().positive().nullable().optional()}).strict().safeParse(req.body);
  if(!key || Number(key[1])>2147483647 || !review.success ||
     (review.data.tool==="send_sms")!==(review.data.reviewedSmsId!==undefined)){
    res.status(400).json({error:localizedCopy.badReview});return;
  }
  const {reviewedSmsId,...choice}=review.data;
  if(await reviewOutcome(Number(key[1]),reviewedSmsId,{...choice,conversation:null})!=="reviewed"){
    res.status(409).json({error:localizedCopy.reviewConflict});return;
  }
  res.json({id:req.params.key,outcome:choice.outcome});
});

router.get("/lukas/aktionen/chat/:conversation", async (req, res) => {
  const chat = actionId.safeParse(req.params.conversation);
  res.setHeader("Cache-Control", "no-store");
  if (!chat.success) { res.status(400).json({ error: localizedCopy.invalidId }); return; }
  res.json(await chatReviews(chat.data));
});

router.post("/lukas/aktionen/chat/:conversation/:id", async (req, res) => {
  const chat = actionId.safeParse(req.params.conversation), id = actionId.safeParse(req.params.id);
  const review = z.object({
    revision: z.string().min(1).max(64), tool: z.string().min(1).max(256),
    outcome: z.enum(["done", "absent"]), reviewedSmsId: z.number().int().positive().max(2147483647).nullable().optional(),
  }).strict().safeParse(req.body);
  if (!chat.success || !id.success || !review.success ||
      (review.data.tool === "send_sms") !== (review.data.reviewedSmsId !== undefined)) {
    res.status(400).json({ error: localizedCopy.badReview }); return;
  }
  const { reviewedSmsId, ...choice } = review.data;
  const outcome = await reviewOutcome(id.data, reviewedSmsId, { ...choice, conversation: chat.data });
  if (outcome !== "reviewed") { res.status(409).json({error: localizedCopy.reviewConflict}); return; }
  res.json({ id: id.data, conversation: chat.data, outcome: choice.outcome });
});

router.get("/lukas/aktionen", async (req, res) => {
  const q = z.object({
    status: z.enum(["reserviert", "erfolgreich", "fehlgeschlagen", "unklar", "geklaert"]).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  }).safeParse(req.query);
  if (!q.success) { res.status(400).json({ error: localizedCopy.invalidFilter }); return; }
  res.setHeader("Cache-Control", "no-store");
  res.json(await listActions(q.data.status, q.data.limit));
});

router.post("/lukas/aktionen/:id/check-status", async (req, res) => {
  const id = actionId.safeParse(req.params.id);
  if (!id.success) { res.status(400).json({error:localizedCopy.invalidId}); return; }
  if ((await loadEmergencyStop()).aktiv) { res.status(409).json({status:"stopped"}); return; }
  res.json(await checkOutcome(id.data,orderChannel));
});

router.post("/lukas/aktionen/:id/geklaert", async (req, res) => {
  const id = actionId.safeParse(req.params.id);
  if (!id.success) { res.status(400).json({ error: localizedCopy.invalidId }); return; }
  const outcome = await reviewOutcome(id.data);
  if (outcome === "conflict") { res.status(409).json({ error: localizedCopy.reviewConflict }); return; }
  if (outcome === "missing") { res.status(404).json({ error: localizedCopy.noUnclearActionId }); return; }
  res.json({ ok: true });
});

router.post("/lukas/aktionen/:id/review-sms", async (req, res) => {
  const id = actionId.safeParse(req.params.id);
  const body = reviewInput.safeParse(req.body);
  if (!id.success) { res.status(400).json({ error: localizedCopy.invalidId }); return; }
  if (!body.success) { res.status(400).json({ error: localizedCopy.badReview }); return; }
  const outcome = await reviewOutcome(id.data, body.data.reviewedSmsId);
  if (outcome === "conflict") {
    res.status(409).json({ error: localizedCopy.reviewConflict });
    return;
  }
  if (outcome === "missing") { res.status(404).json({ error: localizedCopy.noUnclearActionId }); return; }
  res.json({ ok: true });
});

export default router;

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { routesEmergencyStopMessages as localizedCopy } from "../locales/de";
import { Router } from "express";
import { z } from "zod";
import { ladeNotstopp as loadEmergencyStop, setzeNotstopp as setEmergencyStop } from "../lib/emergency-stop";
import { startsperreGrund as startupLockReason } from "../lib/emergency-stop-state";
import { listeAktionen as listActions, klaereAktion as clarifyAction } from "../lib/action-ledger";
import { logger } from "../lib/logger";
import { checkOutcome } from "../lib/order-resolution";
import { orderChannel } from "../lib/mcp";

// Only operator sets or lifts the emergency stop.
const router = Router();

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

router.get("/lukas/aktionen", async (req, res) => {
  const q = z.object({
    status: z.enum(["reserviert", "erfolgreich", "fehlgeschlagen", "unklar", "geklaert"]).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  }).safeParse(req.query);
  if (!q.success) { res.status(400).json({ error: localizedCopy.invalidFilter }); return; }
  res.json(await listActions(q.data.status, q.data.limit));
});

router.post("/lukas/aktionen/:id/check-status", async (req, res) => {
  const id = z.coerce.number().int().positive().max(2147483647).safeParse(req.params.id);
  if (!id.success) { res.status(400).json({error:localizedCopy.invalidId}); return; }
  if ((await loadEmergencyStop()).aktiv) { res.status(409).json({status:"stopped"}); return; }
  res.json(await checkOutcome(id.data,orderChannel));
});

router.post("/lukas/aktionen/:id/geklaert", async (req, res) => {
  const id = z.coerce.number().int().positive().safeParse(req.params.id);
  if (!id.success) { res.status(400).json({ error: localizedCopy.invalidId }); return; }
  if (!(await clarifyAction(id.data))) { res.status(404).json({ error: localizedCopy.noUnclearActionId }); return; }
  res.json({ ok: true });
});

export default router;

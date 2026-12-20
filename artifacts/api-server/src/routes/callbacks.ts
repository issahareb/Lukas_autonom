// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { routesCallbacksMessages as localizedCopy } from "../locales/de";
import { Router } from "express";
const router = Router();
// These routes share the existing private telephone API authentication.
router.get("/lukas/telefon/rueckrufe", async (_req, res) => {
  res.set("Cache-Control", "no-store");
  try { const { rueckrufStatus: callbackStatus } = await import("../lib/callbacks"); res.json(await callbackStatus()); }
  catch { res.status(503).json({ error: localizedCopy.recallStatusNotAvailable }); }
});
router.post("/lukas/telefon/rueckrufe/:id/stornieren", async (req, res) => {
  res.set("Cache-Control", "no-store");
  try { const { storniereRueckruf: cancelCallback } = await import("../lib/callbacks"); res.json(await cancelCallback(String(req.params.id))); }
  catch { res.status(409).json({ error: localizedCopy.recallNotCancelledCheckStatus }); }
});
export default router;

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { Router } from "express";
import { z } from "zod";
import { routesUsageCardMessages as localizedCopy } from "../locales/de";
import { logger } from "../lib/logger";
import { enterCredit, isCreditAccount, startOfDay, usageCard } from "../lib/usage-card";

// Mounted behind lukasAuth. Entering a balance changes what is shown, never what Lukas may spend.
const router = Router();
const input = z.strictObject({ usd: z.number().finite().min(0).max(1_000_000) });

router.get("/lukas/limits", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const since = startOfDay(req.query.since);
  if (!since) return void res.status(400).json({ error: localizedCopy.badTime });
  try { res.json(await usageCard(since)); }
  catch (err) { logger.warn({ err }, "Usage card not readable"); res.status(503).json({ error: localizedCopy.notReadable }); }
});

router.put("/lukas/limits/credit/:account", async (req, res) => {
  const body = input.safeParse(req.body);
  if (!isCreditAccount(req.params.account) || !body.success) return void res.status(400).json({ error: localizedCopy.invalid });
  try { await enterCredit(req.params.account, body.data.usd); res.json({ ok: true }); }
  catch (err) { logger.warn({ err }, "Balance not saved"); res.status(503).json({ error: localizedCopy.notSaved }); }
});

export default router;

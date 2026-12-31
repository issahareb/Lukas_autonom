// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { Router } from "express";
import { z } from "zod";
import { BudgetInputError, MAXIMUM_MONTHLY_TOKENS, MAXIMUM_MONTHLY_USD } from "@workspace/lukas-core/usage/work-budget";
import { routesWorkBudgetMessages as localizedCopy } from "../locales/de";
import { logger } from "../lib/logger";
import { changeWorkBudget, workBudgetOverview } from "../lib/work-budget";

// Mounted behind lukasAuth. This is the only place where the amount changes.
const router = Router();
const price = z.number().finite().min(0).max(10_000);
const input = z.strictObject({
  monthlyUsd: z.number().finite().min(0).max(MAXIMUM_MONTHLY_USD).nullable(),
  dailyUsd: z.number().finite().min(0).max(MAXIMUM_MONTHLY_USD).nullable().optional(),
  monthlyTokens: z.number().int().min(0).max(MAXIMUM_MONTHLY_TOKENS).nullable().optional(),
  rates: z.record(z.string().regex(/^[a-z]+:\S{1,200}$/), z.strictObject({ inputUsd: price, outputUsd: price })).optional(),
});

router.get("/lukas/work-budget", async (_req, res) => {
  res.set("Cache-Control", "no-store");
  try { res.json(await workBudgetOverview()); }
  catch (err) { logger.warn({ err }, "Work budget not readable"); res.status(503).json({ error: localizedCopy.notReadable }); }
});

router.put("/lukas/work-budget", async (req, res) => {
  const body = input.safeParse(req.body);
  if (!body.success || Object.keys(body.data.rates ?? {}).length > 100) {
    res.status(400).json({ error: localizedCopy.invalid });
    return;
  }
  try { res.json(await changeWorkBudget(body.data)); }
  catch (err) {
    if (err instanceof BudgetInputError) { res.status(400).json({ error: localizedCopy.invalid }); return; }
    logger.warn({ err }, "Work budget not saved");
    res.status(503).json({ error: localizedCopy.notSaved });
  }
});

export default router;

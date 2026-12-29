// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { Router, type RequestHandler } from "express";
import type { z } from "zod";
import { routesBrowserViewMessages as localizedCopy } from "../locales/de";
import { browserServiceConfigured } from "../lib/browser-service";
import { browserView, controlInput, resolveInput, takeoverInput, watchInput } from "../lib/browser-view";
import { logger } from "../lib/logger";
import { WalletError } from "../lib/wallet";

// Mounted behind lukasAuth. For the person at the dashboard only; Lukas has no tool that leads here.
const router = Router();

const relay = (operation: "watch" | "takeover" | "control", input: z.ZodType): RequestHandler => async (req, res) => {
  res.set("Cache-Control", "no-store");
  if (!browserServiceConfigured()) return void res.status(404).json({ error: localizedCopy.notSetUp });
  const body = input.safeParse(req.body);
  if (!body.success) return void res.status(400).json({ error: localizedCopy.invalid });
  try {
    const view = await browserView(operation, operation === "control" ? await resolveInput(body.data as z.infer<typeof controlInput>) : body.data);
    // Who had the wheel is worth a line. What was typed is not.
    if (operation === "takeover") logger.info({ an: (body.data as { an: boolean }).an }, "Browser takeover changed");
    res.json(view);
  } catch (err) {
    if (err instanceof WalletError) return void res.status(err.status).json({ error: err.message });
    res.status(503).json({ error: localizedCopy.unavailable });
  }
};
router.post("/lukas/browser/sicht", relay("watch", watchInput));
router.post("/lukas/browser/uebernahme", relay("takeover", takeoverInput));
router.post("/lukas/browser/eingabe", relay("control", controlInput));

export default router;

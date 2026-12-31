// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { Router } from "express";
import { z } from "zod";
import { googleProblem, googleText } from "@workspace/lukas-core/agent/google-text";
import { routesGoogleResearchMessages as localizedCopy } from "../locales/de";
import { GoogleResearchError, googleResearch, googleRights } from "../lib/google-research";

// Mounted behind lukasAuth. For the person at the dashboard only; Lukas has no tool that leads here.
const router = Router();
const input = z.object({ frage: z.string().max(2000), sprache: z.enum(["de", "en"]).default("de") }).strict();
const STATUS = { off: 404, stopped: 409, busy: 429, refused: 502, unclear: 502 } as const;
/** One at a time. A second tap must not become a second bill. */
let running = false;

router.get("/lukas/google", (_req, res) => { res.set("Cache-Control", "no-store").json(googleRights()); });
router.post("/lukas/google", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const body = input.safeParse(req.body);
  if (!body.success || googleProblem(body.data.frage, req.hostname)) return void res.status(400).json({ error: localizedCopy.invalid });
  if (running) return void res.status(409).json({ error: localizedCopy.running });
  running = true;
  const stop = new AbortController();
  res.on("close", () => { if (!res.writableEnded) stop.abort(); });
  try {
    res.json(await googleResearch(googleText(body.data.frage), body.data.sprache, AbortSignal.any([stop.signal, AbortSignal.timeout(60_000)])));
  } catch (error) {
    const kind = error instanceof GoogleResearchError ? error.kind : "unclear";
    res.status(STATUS[kind]).json({ error: localizedCopy[kind] });
  } finally { running = false; }
});

export default router;

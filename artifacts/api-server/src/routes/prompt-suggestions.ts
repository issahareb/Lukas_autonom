// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { Router } from "express";
import { db, mcpServers, pool } from "@workspace/db";
import { desc } from "drizzle-orm";
import { logger } from "../lib/logger";
import { pluginUse } from "../lib/plugin-use";
import { promptSuggestions } from "../lib/prompt-suggestions";

// Mounted behind lukasAuth. Reads only.
const router = Router();

router.get("/lukas/prompt-suggestions", async (_req, res) => {
  res.set("Cache-Control", "no-store");
  try { res.json(await promptSuggestions(pool, () => db.select().from(mcpServers).orderBy(desc(mcpServers.id)))); }
  catch (err) { logger.warn({ err }, "Prompt suggestions not readable"); res.status(503).json({ error: "Prompt suggestions unavailable" }); }
});

router.get("/lukas/plugin-use", async (_req, res) => {
  res.set("Cache-Control", "no-store");
  try { res.json(await pluginUse(pool, () => db.select().from(mcpServers))); }
  catch (err) { logger.warn({ err }, "Plugin use not readable"); res.status(503).json({ error: "Plugin use unavailable" }); }
});

export default router;

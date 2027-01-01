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

// Personal only, behind lukasAuth. A separate request keeps the rest of
// the home feed independent of slow or unavailable mail providers.
router.get("/lukas/home/unread-mail", async (_req, res) => {
  res.set("Cache-Control", "private, no-store");
  if (!process.env.LUKAS_API_TOKEN?.trim()) return void res.sendStatus(401);
  try {
    const { homeUnread } = await import("../lib/email");
    res.json({ unread: await homeUnread() });
  } catch {
    res.json({ unread: null });
  }
});

router.get("/lukas/plugin-use", async (_req, res) => {
  res.set("Cache-Control", "no-store");
  try { res.json(await pluginUse(pool, () => db.select().from(mcpServers))); }
  catch (err) { logger.warn({ err }, "Plugin use not readable"); res.status(503).json({ error: "Plugin use unavailable" }); }
});

export default router;

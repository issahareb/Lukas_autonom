// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { db, mcpServers, pool } from "@workspace/db";
import { desc } from "drizzle-orm";
import { logger } from "../lib/logger";
import { pluginUse } from "../lib/plugin-use";
import { promptSuggestions } from "../lib/prompt-suggestions";

// Mounted behind lukasAuth. Reads only.
const router = Router();
// This is a single-owner Personal instance. A shared key covers all of its
// authenticated devices, even through a proxy. Mail has its own smaller budget.
const feedLimit = rateLimit({ windowMs: 60_000, limit: 90, keyGenerator: () => "owner",
  standardHeaders: "draft-7", legacyHeaders: false, message: { code: "FEED_RATE", error: "Too many requests. Try again shortly." } });
const mailLimit = rateLimit({ windowMs: 60_000, limit: 12, keyGenerator: () => "owner",
  standardHeaders: "draft-7", legacyHeaders: false, message: { code: "MAIL_RATE", error: "Too many requests. Try again shortly." } });

router.get("/lukas/prompt-suggestions", feedLimit, async (_req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    const feed = await promptSuggestions(pool, () => db.select().from(mcpServers).orderBy(desc(mcpServers.id)));
    if (process.env.LUKAS_ISOLATED_WORKSPACE !== "workspace" && process.env.LUKAS_API_TOKEN?.trim()) {
      const connected = await pool.query("SELECT 1 FROM lukas_personal_plugins WHERE id='gmail' AND secret IS NOT NULL").catch(() => null);
      if (connected?.rows.length) return void res.json({ ...feed, suggestions: [...feed.suggestions.slice(0, 7), { kind: "gmail", subject: "" }] });
    }
    res.json(feed);
  }
  catch (err) { logger.warn({ err }, "Prompt suggestions not readable"); res.status(503).json({ error: "Prompt suggestions unavailable" }); }
});

// Personal only, behind lukasAuth. A separate request keeps the rest of
// the home feed independent of slow or unavailable mail providers.
router.get("/lukas/home/unread-mail", mailLimit, async (_req, res) => {
  res.set("Cache-Control", "private, no-store");
  if (!process.env.LUKAS_API_TOKEN?.trim()) return void res.sendStatus(401);
  try {
    const { marketplace } = await import("../plugins/runtime");
    const gmail = await marketplace.unreadGmail().catch(() => null);
    if (gmail !== null) return void res.json({ unread: gmail, source: "gmail" });
    const { homeUnread } = await import("../lib/email");
    res.json({ unread: await homeUnread() });
  } catch {
    res.json({ unread: null });
  }
});

router.get("/lukas/plugin-use", feedLimit, async (_req, res) => {
  res.set("Cache-Control", "no-store");
  try { res.json(await pluginUse(pool, () => db.select().from(mcpServers))); }
  catch (err) { logger.warn({ err }, "Plugin use not readable"); res.status(503).json({ error: "Plugin use unavailable" }); }
});

export default router;

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { Router, type Request } from "express";
import { libLearningMessages as english } from "../locales/en";
import { libLearningMessages as german } from "../locales/de";
import { z } from "zod";
import { privateKnowledgeAllowed } from "@workspace/lukas-core/agent/knowledge-privacy";
import { listReplyCorrections, setCorrectionRecall } from "../lib/learning";

const router = Router();
const copy = (req: Request) => req.acceptsLanguages("de", "en") === "en" ? english : german;
const change = z.object({
  mode: z.enum(["recent", "topic", "paused"]),
  revision: z.number().int().min(0).max(2147483646),
}).strict();

router.get("/lukas/reply-corrections", async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  if (!privateKnowledgeAllowed()) return void res.sendStatus(403);
  try {
    res.json(await listReplyCorrections());
  } catch {
    res.status(503).json({ error: copy(req).readFailed });
  }
});

router.patch("/lukas/reply-corrections/:id", async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  if (!privateKnowledgeAllowed()) return void res.sendStatus(403);
  const input = change.safeParse(req.body);
  const id = Number(req.params.id);
  if (!/^[1-9]\d{0,9}$/.test(req.params.id) || id > 2147483647 || !input.success) {
    return void res.status(400).json({ error: copy(req).invalidScope });
  }
  try {
    const updated = await setCorrectionRecall(id, input.data.mode, input.data.revision);
    if (!updated) return void res.status(409).json({ error: copy(req).reloadCorrection });
    res.json(updated);
  } catch {
    res.status(503).json({ error: copy(req).writeFailed });
  }
});

export default router;

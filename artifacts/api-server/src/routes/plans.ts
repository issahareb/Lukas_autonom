// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { Router } from "express";
import { z } from "zod";
import { legeDauerauftragAn as createRecurringJobAn, listeDauerauftraege as listRecurringJobs, setzeDauerauftragAktiv as setRecurringJobActive } from "../lib/schedule";
import { listeSkills as listSkills, setzeSkillStatus as setSkillStatus } from "../lib/skills";
import { skillImportieren as skillImport, skillPflege as skillMaintain } from "../lib/skill-learning";
import { logger } from "../lib/logger";

// Mounted behind lukasAuth: standing orders and skills only manages Operator.
const router = Router();

router.get("/lukas/dauerauftraege", async (_req, res) => {
  try { res.json(await listRecurringJobs()); }
  catch (err) { logger.warn({ err }, "Standing orders not legible"); res.status(503).json({ error: "Daueraufträge nicht lesbar." }); }
});

router.post("/lukas/dauerauftraege", async (req, res) => {
  const body = z.object({
    titel: z.string().min(1).max(120),
    auftrag: z.string().min(1).max(2000),
    plan: z.object({ art: z.string(), zeit: z.string().optional(), tage: z.array(z.number().int()).optional(), minuten: z.number().int().optional() }),
    zeitzone: z.string().max(64).optional(),
  }).safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: "titel, auftrag und plan erforderlich." }); return; }
  try { res.status(201).json(await createRecurringJobAn(body.data)); }
  catch (err) {
    if (err instanceof RangeError) { res.status(400).json({ error: err.message }); return; }
    logger.warn({ err }, "Standing order not created"); res.status(503).json({ error: "Dauerauftrag nicht angelegt." });
  }
});

router.post("/lukas/dauerauftraege/:id/aktiv", async (req, res) => {
  const id = Number(req.params.id);
  const body = z.object({ aktiv: z.boolean() }).safeParse(req.body);
  if (!Number.isInteger(id) || id <= 0 || !body.success) { res.status(400).json({ error: "id und aktiv (boolean) erforderlich." }); return; }
  const ok = await setRecurringJobActive(id, body.data.aktiv);
  if (!ok) { res.status(404).json({ error: "Dauerauftrag nicht gefunden." }); return; }
  res.json({ id, aktiv: body.data.aktiv });
});

router.get("/lukas/skills", async (_req, res) => {
  try { res.json(await listSkills()); }
  catch (err) { logger.warn({ err }, "Skills not readable"); res.status(503).json({ error: "Skills nicht lesbar." }); }
});

router.post("/lukas/skills/:id/status", async (req, res) => {
  const id = Number(req.params.id);
  const body = z.object({ status: z.enum(["entwurf", "probe", "aktiv", "archiviert"]) }).safeParse(req.body);
  if (!Number.isInteger(id) || id <= 0 || !body.success) { res.status(400).json({ error: "id und status (entwurf|probe|aktiv|archiviert) erforderlich." }); return; }
  const ok = await setSkillStatus(id, body.data.status);
  if (!ok) { res.status(404).json({ error: "Skill nicht gefunden." }); return; }
  res.json({ id, status: body.data.status });
});

router.post("/lukas/skills/import", async (req, res) => {
  const body = z.object({ url: z.string().max(2000).optional(), text: z.string().max(40000).optional() })
    .refine((b) => Boolean(b.url?.trim() || b.text?.trim()), "url oder text erforderlich").safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: "url oder text (SKILL.md) erforderlich." }); return; }
  try { res.json({ meldung: await skillImport(body.data) }); }
  catch (err) {
    if (err instanceof RangeError) { res.status(400).json({ error: err.message }); return; }
    logger.warn({ err }, "Skill import failed"); res.status(502).json({ error: "Import fehlgeschlagen." });
  }
});

/** Initiate learning now (otherwise daily in consolidation). */
router.post("/lukas/skills/lernen", async (_req, res) => {
  try { res.json(await skillMaintain()); }
  catch (err) { logger.warn({ err }, "Skill-care failed"); res.status(503).json({ error: "Skill-Pflege fehlgeschlagen." }); }
});

export default router;

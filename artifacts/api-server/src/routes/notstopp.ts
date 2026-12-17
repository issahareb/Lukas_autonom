// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { Router } from "express";
import { z } from "zod";
import { ladeNotstopp, setzeNotstopp } from "../lib/notstopp";
import { startsperreGrund } from "../lib/notstopp-zustand";
import { listeAktionen, klaereAktion } from "../lib/aktionsbuch";
import { logger } from "../lib/logger";

// Hinter lukasAuth gemountet. Nur Betreiber setzt oder hebt den Not-Stopp auf.
const router = Router();

router.get("/lukas/notstopp", async (_req, res) => {
  try {
    res.json({ ...(await ladeNotstopp()), startsperre: startsperreGrund() });
  } catch (err) {
    logger.warn({ err }, "Not-Stopp nicht lesbar");
    res.status(503).json({ error: "Not-Stopp-Status nicht lesbar." });
  }
});

router.post("/lukas/notstopp", async (req, res) => {
  const body = z.object({ aktiv: z.boolean(), grund: z.string().max(500).optional() }).safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: "aktiv (boolean) erforderlich." }); return; }
  try {
    res.json({ ...(await setzeNotstopp(body.data.aktiv, body.data.grund ?? "")), startsperre: startsperreGrund() });
  } catch (err) {
    logger.error({ err }, "Not-Stopp konnte nicht gespeichert werden");
    res.status(503).json({ error: "Not-Stopp konnte nicht gespeichert werden." });
  }
});

router.get("/lukas/aktionen", async (req, res) => {
  const q = z.object({
    status: z.enum(["reserviert", "erfolgreich", "fehlgeschlagen", "unklar", "geklaert"]).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  }).safeParse(req.query);
  if (!q.success) { res.status(400).json({ error: "Ungültiger Filter." }); return; }
  res.json(await listeAktionen(q.data.status, q.data.limit));
});

router.post("/lukas/aktionen/:id/geklaert", async (req, res) => {
  const id = z.coerce.number().int().positive().safeParse(req.params.id);
  if (!id.success) { res.status(400).json({ error: "Ungültige ID." }); return; }
  if (!(await klaereAktion(id.data))) { res.status(404).json({ error: "Keine unklare Aktion mit dieser ID." }); return; }
  res.json({ ok: true });
});

export default router;

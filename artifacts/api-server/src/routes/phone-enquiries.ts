// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { routesPhoneEnquiriesMessages as localizedCopy } from "../locales/de";
import { Router } from "express";
import { pool } from "@workspace/db";
import { z } from "zod";
import { telefonNummer as phoneNumber } from "../lib/phone-number";
import { logger } from "../lib/logger";

const router = Router();
// Mounted only after lukasAuth, never on the signed public telephone webhook router.
router.get("/telefon/anfragen", async (req, res) => {
  const query = z.object({
    status: z.enum(["neu", "in_bearbeitung", "erledigt", "archiviert"]).optional(),
    q: z.string().max(200).optional(),
    offset: z.coerce.number().int().min(0).max(100000).default(0),
  }).safeParse(req.query);
  if (!query.success) { res.status(400).json({ error: localizedCopy.invalidFilter }); return; }
  const { status, q, offset } = query.data;
  // User text is a parameter; wildcard characters are escaped for literal searching.
  const search = q ? `%${q.replace(/[\\%_]/g, "\\$&")}%` : null;
  const where = "NOT EXISTS (SELECT 1 FROM lukas_phone_inbox_settings WHERE id=1 AND personal_number=nummer) AND ($1::text IS NULL OR status=$1) AND ($2::text IS NULL OR concat_ws(' ',nummer,zusammenfassung,details) ILIKE $2)";
  try {
    const [result, count] = await Promise.all([
      pool.query(`SELECT id, nummer, status, kategorie, zusammenfassung, details, weitergabe, auswertung,
        notiz, email_status, beendet_am, created_at, updated_at FROM lukas_telefon_anfragen
        WHERE ${where} ORDER BY created_at DESC, id DESC LIMIT 50 OFFSET $3`, [status ?? null, search, offset]),
      pool.query(`SELECT count(*)::int AS total FROM lukas_telefon_anfragen WHERE ${where}`, [status ?? null, search]),
    ]);
    res.setHeader("Cache-Control", "no-store");
    res.json({ rows: result.rows.map(row => ({ ...row, details: JSON.parse(row.details) })), total: count.rows[0].total });
  } catch { res.status(500).json({ error: localizedCopy.phoneRequestsCouldNotLoaded }); }
});
router.get("/telefon/anfragen/personal-number", async (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const { rows } = await pool.query("SELECT personal_number FROM lukas_phone_inbox_settings WHERE id=1");
    res.json({ number: rows[0]?.personal_number ? "+" + rows[0].personal_number : null });
  } catch { res.status(500).json({ error: "Cannot load phone settings." }); }
});

router.put("/telefon/anfragen/personal-number", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const input = z.object({ number: z.string().trim().max(48).regex(/^\+?[0-9][0-9 ()/.-]*$/).nullable() }).strict().safeParse(req.body);
  if (!input.success) return void res.status(400).json({ error: "Invalid number." });
  const number = input.data.number === null ? null : phoneNumber(input.data.number);
  if (number === "") return void res.status(400).json({ error: "Invalid number." });
  try {
    await pool.query(`INSERT INTO lukas_phone_inbox_settings(id,personal_number) VALUES(1,$1)
      ON CONFLICT(id) DO UPDATE SET personal_number=EXCLUDED.personal_number`, [number]);
    res.json({ number: number ? "+" + number : null });
  } catch { res.status(500).json({ error: "Cannot save phone settings." }); }
});

router.post("/telefon/anfragen/batch", async (req, res) => {
  const input = z.object({
    ids: z.array(z.number().int().positive().max(2147483647)).min(1).max(50),
    action: z.enum(["complete", "delete"]),
  }).strict().safeParse(req.body);
  if (!input.success || new Set(input.data.ids).size !== input.data.ids.length) {
    return void res.status(400).json({ error: "Invalid selection." });
  }
  const { action, ids } = input.data;
  // Lock in a consistent order. If a row disappeared, became private or is
  // still processing, leave the entire selection untouched.
  const operation = action === "delete"
    ? "DELETE FROM lukas_telefon_anfragen"
    : "UPDATE lukas_telefon_anfragen SET status='erledigt', updated_at=now()";
  try {
    const result = await pool.query(`WITH selected AS (
      SELECT id FROM lukas_telefon_anfragen WHERE id=ANY($1::int[])
        AND email_status <> 'sendet'
        AND (auswertung <> 'laeuft' OR updated_at < now() - interval '3 minutes')
        AND NOT EXISTS (SELECT 1 FROM lukas_phone_inbox_settings WHERE id=1 AND personal_number=nummer)
      ORDER BY id FOR UPDATE
    ) ${operation} WHERE id IN (SELECT id FROM selected)
      AND (SELECT count(*) FROM selected)=cardinality($1::int[]) RETURNING id`, [ids]);
    if (result.rowCount !== ids.length) return void res.status(409).json({ error: "Refresh your selection." });
    res.json({ changed: result.rowCount });
  } catch { res.status(500).json({ error: "Cannot update inquiries." }); }
});

router.patch("/telefon/anfragen/:id", async (req, res) => {
  const id = Number(req.params.id);
  const body = z.object({ status: z.enum(["neu", "in_bearbeitung", "erledigt", "archiviert"]).optional(), notiz: z.string().max(5000).optional() }).strict().safeParse(req.body);
  if (!Number.isSafeInteger(id) || id < 1 || !body.success || Object.keys(body.data).length === 0) {
    res.status(400).json({ error: localizedCopy.invalidAmendment }); return;
  }
  try {
    const result = await pool.query(`UPDATE lukas_telefon_anfragen SET status=COALESCE($2,status), notiz=COALESCE($3,notiz), updated_at=now() WHERE id=$1 AND NOT EXISTS (SELECT 1 FROM lukas_phone_inbox_settings WHERE id=1 AND personal_number=nummer) RETURNING id`, [id, body.data.status ?? null, body.data.notiz ?? null]);
    if (!result.rowCount) { res.status(404).json({ error: localizedCopy.noRequestFound }); return; }
    res.json({ ok: true });
  } catch { logger.warn({ phase: "enquiry_update_failed" }, "Phone request could not be updated"); res.status(500).json({ error: localizedCopy.changeNotSaved }); }
});
export default router;

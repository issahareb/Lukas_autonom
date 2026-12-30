// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { pool } from "@workspace/db";
import { z } from "zod";
import { libReadNoticesMessages as localizedCopy } from "../locales/de";

/*
 * Lukas writes notices, and the operator asks about them in the chat. Without this he did not know
 * his own daily report and had to ask for a screenshot of it.
 */
const COLUMNS = `id, betreff, text, status, dringend, antwort, created_at AS erstellt_am, erledigt_at AS erledigt_am`;
type Row = { id: number; betreff: string; text: string; status: string; dringend: boolean; antwort: string | null; erstellt_am: Date; erledigt_am: Date | null };

const OLD_REPORT = /website-antworten \d|\d website replies/i;
const legend = (rows: Row[]) => rows.some(row => OLD_REPORT.test(row.text)) ? { begriffe: localizedCopy.legend } : {};
const cut = (text: string, limit: number) => text.length > limit ? text.slice(0, limit) + " …" : text;

const filter = z.object({
  id: z.number().int().min(1).max(2147483647).optional(),
  suche: z.string().max(120).optional(),
  status: z.enum(["alle", "offen"]).default("alle"),
  limit: z.number().int().min(1).max(20).default(5),
}).strict();

/** Read-only. Reading a notice never resolves it. */
export async function readNotices(input: Record<string, unknown> = {}): Promise<string> {
  const f = filter.parse(input);
  if (f.id) {
    const { rows } = await pool.query<Row>(`SELECT ${COLUMNS} FROM lukas_meldungen WHERE id=$1`, [f.id]);
    if (!rows[0]) throw new Error(localizedCopy.unknown(String(f.id)));
    return JSON.stringify({ meldungen: [{ ...rows[0], text: cut(rows[0].text, 12000) }], ...legend(rows), hinweis: localizedCopy.hint });
  }
  const search = f.suche?.replace(/\s+/g, " ").trim() || null;
  const matches = `($1::text='alle' OR status='offen') AND ($2::text IS NULL
    OR strpos(lower(regexp_replace(betreff || ' ' || text, '\\s+', ' ', 'g')), lower($2)) > 0)`;
  const [counts, page] = await Promise.all([
    pool.query<{ gesamt: number; offen: number }>(
      `SELECT count(*)::int AS gesamt, count(*) FILTER (WHERE status='offen')::int AS offen FROM lukas_meldungen WHERE ${matches}`, [f.status, search]),
    pool.query<Row>(`SELECT ${COLUMNS} FROM lukas_meldungen WHERE ${matches} ORDER BY created_at DESC, id DESC LIMIT $3`, [f.status, search, f.limit]),
  ]);
  return JSON.stringify({ ...counts.rows[0], meldungen: page.rows.map(row => ({ ...row, text: cut(row.text, 2500) })),
    ...legend(page.rows), hinweis: localizedCopy.hint });
}

export async function noticeExists(id: number): Promise<boolean> {
  return (await pool.query("SELECT 1 FROM lukas_meldungen WHERE id=$1", [id])).rowCount === 1;
}

/** Subjects for the conversation view. */
export async function noticeSubjects(ids: number[]): Promise<Map<number, string>> {
  if (!ids.length) return new Map();
  const { rows } = await pool.query<{ id: number; betreff: string }>("SELECT id, betreff FROM lukas_meldungen WHERE id = ANY($1::int[])", [ids]);
  return new Map(rows.map(row => [row.id, row.betreff]));
}

/**
 * What a question about a notice adds for the model. It stays apart from the stored message, so the
 * words of a notice never count as something the operator wrote.
 */
export async function noticeContext(messages: { noticeId: number | null }[]): Promise<(message: { noticeId: number | null }) => string> {
  const ids = [...new Set(messages.flatMap(message => message.noticeId ?? []))];
  if (!ids.length) return () => "";
  const { rows } = await pool.query<Row>(`SELECT ${COLUMNS} FROM lukas_meldungen WHERE id = ANY($1::int[])`, [ids]);
  const known = new Map(rows.map(row => [row.id, row]));
  return ({ noticeId }) => {
    if (!noticeId) return "";
    const row = known.get(noticeId);
    if (!row) return localizedCopy.gone(String(noticeId));
    return localizedCopy.question(String(noticeId))
      + JSON.stringify({ ...row, text: cut(row.text, 12000), ...legend([row]), hinweis: localizedCopy.hint });
  };
}

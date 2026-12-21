// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { sql } from "drizzle-orm";

/** Both sides must match the archived report, including its locale and day.
 * The alias names are fixed here. This fragment has no request parameters. */
export const storedReport = `m.text=r.text
  AND ((m.betreff='Tagesbericht ' || to_char(r.tag,'DD.MM.YYYY')
    AND split_part(m.text, chr(10), 1)='Tagesbericht für ' || to_char(r.tag,'DD.MM.YYYY'))
    OR (m.betreff='Daily report ' || to_char(r.tag,'YYYY-MM-DD')
    AND split_part(m.text, chr(10), 1)='Daily report for ' || to_char(r.tag,'YYYY-MM-DD')))`;

/** Run inside the same statement as a normal reply, confirmation, merge
 * or handoff. A stale client cannot turn a system notice into an instruction. */
export function ordinaryNotice() {
  return sql.raw(`(
    NOT EXISTS (SELECT 1 FROM lukas_sms s WHERE s.delivery_notice_id=lukas_meldungen.id)
    AND NOT EXISTS (
      SELECT 1 FROM lukas_meldungen m JOIN lukas_tagesberichte r ON ${storedReport}
      WHERE m.id=lukas_meldungen.id
    )
  )`);
}

export class NoticeUnavailable extends Error {}

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from "node:crypto";
import { libSmsMessages as de } from "../locales/de";
import { libSmsMessages as en } from "../locales/en";
import { notificationTransaction } from "./notification-transaction";
import { parseIncomingSms } from "./sms";
import { validSmsReference } from "./sms-report";

// Keep a sender's spelling for display. Compare international numbers with
// or without a '+' consistently, and preserve non-numeric sender IDs.
function identity(value: string) {
  return /^\+?[1-9]\d{7,14}$/.test(value) ? value.replace(/^\+/, "") : value;
}

/** Only for a token-checked inbound callback. ClickSend's message_id identifies
 * this reply. original_message_id can be the same across several different
 * replies. The token grants no authority to the message text or sender. */
export async function recordInboundSms(raw: Record<string, unknown>) {
  const reference = raw.message_id;
  if (!validSmsReference(reference)) throw new Error("Missing inbound reference");
  const { number, body, text, to } = parseIncomingSms(raw);
  if (!number || !text) return;
  // Include the complete body before truncation, so conflicting callbacks
  // cannot silently suppress a different message. Never reuse an outbound ID.
  const key =
    "inbound:v1:" +
    createHash("sha256")
      .update(JSON.stringify([reference, identity(number), identity(to), body]))
      .digest("hex");
  await notificationTransaction(async (client) => {
    // Every writer observes the previous commit after taking this per-key
    // lock. Releasing it on rollback allows the same callback to be retried.
    await client.query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [key]);
    const prior = await client.query(
      "SELECT id FROM lukas_sms WHERE fingerabdruck=$1 AND richtung='rein' LIMIT 1",
      [key],
    );
    if (prior.rowCount === 1) return;

    const digits = number.replace(/\D/g, "").replace(/^00/, "");
    const blocked = await client.query(
      "SELECT id FROM lukas_telefon_nummern WHERE nummer IN ($1,$2) AND stufe='gesperrt' LIMIT 1",
      [digits, "+" + digits],
    );
    const message = await client.query<{ id: number }>(
      `INSERT INTO lukas_sms (richtung, nummer, text, quelle, status, fingerabdruck)
       VALUES ('rein',$1,$2,'antwort','empfangen',$3) RETURNING id`,
      [number, text, key],
    );
    const id = message.rows[0]?.id;
    if (message.rowCount !== 1 || !Number.isSafeInteger(id) || id < 1) throw new Error("Missing inbound SMS");
    const subject = "SMS #" + id;
    const copy = process.env.LUKAS_DAILY_REPORT_LANGUAGE?.trim().toLowerCase() === "en" ? en : de;
    let noticeId: number | null = null;
    if (blocked.rowCount === 0) {
      // The private owner UI gets the text from the SMS row. Store only a
      // generic, non-urgent notice outside the phone history.
      const notice = await client.query<{ id: number }>(
        "INSERT INTO lukas_meldungen (betreff,text,dringend) VALUES ($1,$2,false) RETURNING id",
        [subject, copy.inboundReview],
      );
      noticeId = notice.rows[0]?.id;
      if (notice.rowCount !== 1 || !Number.isSafeInteger(noticeId) || noticeId < 1)
        throw new Error("Missing inbound SMS notice");
      const link = await client.query(
        "UPDATE lukas_sms SET delivery_notice_id=$1 WHERE id=$2 AND delivery_notice_id IS NULL",
        [noticeId, id],
      );
      if (link.rowCount !== 1) throw new Error("Missing inbound SMS link");
    }
    const saved = await client.query(
      `SELECT s.id FROM lukas_sms s LEFT JOIN lukas_meldungen m ON m.id=s.delivery_notice_id
       WHERE s.id=$1 AND s.richtung='rein' AND s.nummer=$2 AND s.text=$3 AND s.fingerabdruck=$4
         AND s.quelle='antwort' AND s.status='empfangen' AND s.anbieter_id IS NULL AND s.action_id IS NULL
         AND s.delivery_state IS NULL AND s.delivery_code IS NULL AND s.delivery_at IS NULL
         AND s.delivery_checked_at IS NULL AND s.delivery_signal IS NULL
         AND s.delivery_notice_id IS NOT DISTINCT FROM $5::integer
         AND ($5::integer IS NULL OR (m.id=$5 AND m.betreff=$6 AND m.text=$7 AND NOT m.dringend
           AND m.status='offen' AND NOT m.gelesen AND m.antwort IS NULL AND m.erledigt_at IS NULL
           AND m.alarmiert_at IS NULL))`,
      [id, number, text, key, noticeId, subject, copy.inboundReview],
    );
    if (saved.rowCount !== 1) throw new Error("Unconfirmed inbound SMS");
  });
}

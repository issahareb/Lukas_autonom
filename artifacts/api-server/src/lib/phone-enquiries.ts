// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libPhoneEnquiriesMessages as localizedCopy } from "../locales/de";
import { phoneNumber } from "./phone-number";
import { pool } from "@workspace/db";
import { callLukasModel } from "./ai/model-client";
import { directRoute } from "./ai/model-router";
import { PhoneEnquiry, enquirySummarySchema, type EnquirySummary } from "./ai/phone-enquiry";
import { sendEmail } from "./email";
import { logger } from "./logger";
import { profileNow } from "./operator";
import { requesterName } from "./sales";

const EXTRACTION = localizedCopy.extractionCreateGermanConversationNoteClient;

/*
 * The note is rewritten every few seconds while the call grows. As one JSON object its end moved each
 * time, so the provider stored the whole transcript again and never read it. As lines, the finished
 * ones no longer change; only the last, open line is new. It stays ONE message: separate ones could
 * lose the beginning of a long call in the context window.
 */
const FRAGMENTS_PER_LINE = 10;
export function transcriptLines(transcript: string): string {
  const { fragments, ...rest } = JSON.parse(transcript) as { fragments: unknown[] };
  const lines: string[] = [];
  let start = 0;
  for (; fragments.length - start > FRAGMENTS_PER_LINE; start += FRAGMENTS_PER_LINE) {
    lines.push(JSON.stringify({ fragments: fragments.slice(start, start + FRAGMENTS_PER_LINE) }));
  }
  return [...lines, JSON.stringify({ fragments: fragments.slice(start), ...rest })].join("\n");
}

export async function preparePhoneEnquiry(sessionId: string, number: string, contextId: string | undefined, acknowledge: (message: string) => void): Promise<PhoneEnquiry | undefined> {
  // Server-supplied identity only. SIP/session IDs never come from model output.
  // Filter before buffering any transcript or requesting a summary. Caller ID
  // is a display preference, never authentication or a grant of tool access.
  const inserted = await pool.query(`INSERT INTO lukas_telefon_anfragen(session_id, kontext_id, nummer)
    SELECT $1,$2,$3::text WHERE NOT EXISTS (
      SELECT 1 FROM lukas_phone_inbox_settings WHERE id=1 AND personal_number=$3 AND $3<>''
    ) ON CONFLICT (session_id) DO NOTHING RETURNING id`, [sessionId, contextId ?? null, phoneNumber(number)]);
  if (inserted.rowCount !== 1) return undefined;
  return new PhoneEnquiry({
    async summarize(transcript) {
      const speech = JSON.parse(transcript) as { fragments: { role: string }[] };
      // No model may infer an intent from a greeting, silence or an empty call.
      if (!speech.fragments.some(part => part.role === "user")) {
        return enquirySummarySchema.parse({ kategorie: "unklar", weitergabe: "offen",
          zusammenfassung: localizedCopy.zusammenfassungNoStatementsMadeInterlocutorAre,
          name: "", unternehmen: "", leistungen: "", wuensche: "", website: "", zeitrahmen: "", budget: "", rueckruf: "", email: "", offeneFragen: "Anliegen unbekannt." });
      }
      // Own key per call for models before GPT-5.6; newer ones find the finished lines by themselves.
      const result = await callLukasModel({ quelle: "telefon", route: directRoute("fast"), cacheKey: `lukas-telefon-notiz-${sessionId}`,
        messages: [{ role: "system", content: EXTRACTION }, { role: "user", content: transcriptLines(transcript) }], growingText: true,
        tools: [], maxTokens: 2200, signal: AbortSignal.timeout(25000) });
      return enquirySummarySchema.parse(JSON.parse(result.content.replace(/^\s*```(?:json)?\s*/, "").replace(/\s*```\s*$/, "")));
    },
    async save(summary: EnquirySummary, revision, complete) {
      const { kategorie: category, weitergabe: transmission, zusammenfassung: summaryValue, ...details } = summary;
      // Owner-visible notes cover all call categories. Email still requires consent.
      // An explicit refusal also removes previously saved content on the next write.
      const retain = transmission !== "abgelehnt";
      const saved = await pool.query(`UPDATE lukas_telefon_anfragen SET kategorie=$2, weitergabe=$3, zusammenfassung=$4,
        details=$5, revision=$6, auswertung=$7, beendet_am=CASE WHEN $8 THEN now() ELSE beendet_am END, updated_at=now()
        WHERE session_id=$1 AND revision <= $6`,
      [sessionId, category, transmission, retain ? summaryValue : "", retain ? JSON.stringify(details) : "{}", revision, complete ? "fertig" : "laeuft", complete]);
      if (saved.rowCount !== 1) throw new Error(localizedCopy.savePreparePhoneRequestNotStored);
    },
    async failed(complete) {
      await pool.query(`UPDATE lukas_telefon_anfragen SET auswertung='fehler', beendet_am=CASE WHEN $2 THEN now() ELSE beendet_am END, updated_at=now() WHERE session_id=$1`, [sessionId, complete]);
      logger.warn({ phase: "enquiry_summary_failed" }, "Telephone request: evaluation failed; call metadata remains visible");
    },
    async finish() {
      // Fixed, owner-authorized destination. Callers/model cannot change recipient or trigger arbitrary email.
      const claimed = await pool.query(`UPDATE lukas_telefon_anfragen SET email_status='sendet'
        WHERE session_id=$1 AND email_status='ausstehend' AND kategorie='anfrage' AND weitergabe='erlaubt' AND auswertung='fertig'
        AND NOT EXISTS (SELECT 1 FROM lukas_phone_inbox_settings WHERE id=1 AND personal_number=nummer)
        RETURNING id, nummer, created_at, zusammenfassung, details`, [sessionId]);
      const row = claimed.rows[0];
      if (!row) return;
      try {
        const fields = JSON.parse(row.details) as Record<string, string>;
        // Fixed recipient, never from the model or caller: LUKAS_ANFRAGEN_EMAIL, otherwise the contact address in the profile.
        const recipient = process.env.LUKAS_ANFRAGEN_EMAIL?.trim() || profileNow()?.kontaktEmail?.trim();
        if (!recipient) throw new Error(localizedCopy.finishPreparePhoneNoAddressRecipientRequestsSet);
        const dashboard = process.env.LUKAS_PUBLIC_URL?.trim().replace(/\/$/, "");
        await sendEmail(recipient, localizedCopy.finishPreparePhonePhoneRequest(`${row.id}`, `${requesterName()}`),
          localizedCopy.finishPreparePhoneNewTelephoneRequestCallNumber(`${new Date(row.created_at).toLocaleString("de-DE", { timeZone: "Europe/Berlin" })}`, `${row.nummer ? "+" + row.nummer : localizedCopy.withheld}`, `${row.zusammenfassung}`) +
          Object.entries(fields).filter(([, value]) => value).map(([key, value]) => `${key}: ${value}`).join("\n") +
          (dashboard ? `\n\nDashboard: ${dashboard}/telefonanfragen` : "") + localizedCopy.finishPreparePhoneAutomaticCallNotePleaseCheck);
        await pool.query("UPDATE lukas_telefon_anfragen SET email_status='akzeptiert', updated_at=now() WHERE session_id=$1", [sessionId]);
      } catch {
        await pool.query("UPDATE lukas_telefon_anfragen SET email_status='fehler', updated_at=now() WHERE session_id=$1", [sessionId]);
        logger.warn({ phase: "enquiry_mail_failed" }, "Phone request saved in dashboard; email not confirmed");
      }
    },
  }, acknowledge);
}

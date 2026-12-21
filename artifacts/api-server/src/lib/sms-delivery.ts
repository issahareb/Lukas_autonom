// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from "node:crypto";
import { readSmsResponse } from "./sms-gateway";
import type { PoolClient } from "pg";
import { pool } from "@workspace/db";
import { displaySmsReceipt, isSmsRefusal } from "@workspace/lukas-core/sms";
import { closeAutomaticNotice, notificationTransaction as transaction } from "./notification-transaction";
import { libSmsMessages as en } from "../locales/en";
import { libSmsMessages as de } from "../locales/de";
import { deliveryTransition, parseSmsReport, validSmsReference, type SentMessage } from "./sms-report";

type Lookup = "recorded" | "unchanged" | "no-report" | "ineligible" | "unavailable";
type Notification = { reference: string; correlation?: unknown; recipient?: unknown };
type Work = { current: Promise<Lookup>; queued?: Promise<Lookup>; following: boolean };
const active = new Map<string, Work>();
function signalOf(reference: string) {
  return createHash("sha256").update(reference).digest("hex");
}
const columns = `id, nummer, quelle, anbieter_id, created_at, delivery_state, delivery_code,
  delivery_at, delivery_checked_at, delivery_notice_id, richtung, status, statement_timestamp() AS checked_now`;
type Row = SentMessage & { checked_now: Date; richtung: string; status: string; delivery_checked_at: Date | null };
type NoticeSource = Pick<Row, "id" | "status" | "delivery_notice_id">;

function savedFields(row: Row) {
  return {
    createdAt: row.created_at,
    deliveryAt: row.delivery_at,
    deliveryCheckedAt: row.delivery_checked_at,
    deliveryState: row.delivery_state,
    deliveryCode: row.delivery_code,
  };
}

function storedStatus(row: Row, shared = false) {
  return displaySmsReceipt(shared ? null : row.anbieter_id, savedFields(row), row.checked_now.getTime());
}

/** Set only for new acknowledgements. Invalid or absent settings keep
 * reminders off, including after a restart. No provider polling is involved. */
export function smsReportReminderMinutes(): number | null {
  const value = process.env.LUKAS_SMS_REPORT_REMINDER_MINUTES?.trim();
  if (!value || !/^[1-9]\d{0,4}$/.test(value)) return null;
  const minutes = Number(value);
  return minutes >= 5 && minutes <= 10_080 ? minutes : null;
}

export function receiptToken(): string | null {
  const token = process.env.LUKAS_CLICKSEND_RECEIPT_TOKEN?.trim();
  if (!token || !/^[A-Za-z0-9_-]{32,128}$/.test(token)) return null;
  if (
    [
      process.env.LUKAS_API_TOKEN,
      process.env.LUKAS_CLICKSEND_WEBHOOK_TOKEN,
      process.env.CLICKSEND_API_KEY,
    ].some((other) => other?.trim() === token)
  )
    return null;
  return token;
}

/** Call with the SMS row locked. Do not copy private text, addresses, IDs
 * from the provider or raw errors into dashboard and optional alarm emails. */
async function alert(client: PoolClient, row: NoticeSource, kind: "problem" | "changed" | "reminder" = "problem"): Promise<number> {
  const subject = `SMS #${row.id}`;
  if (row.delivery_notice_id != null) {
    if (kind !== "changed") return row.delivery_notice_id;
    // Keep an open notice linked to the latest state. An acknowledgement
    // applies to the earlier issue only. Never erase that decision.
    const existing = await client.query(
      `SELECT id FROM lukas_meldungen WHERE id=$1 AND status='offen' AND dringend
       AND NOT gelesen AND antwort IS NULL AND erledigt_at IS NULL
       AND betreff=$2 AND text IN ($3,$4) FOR UPDATE`,
      [row.delivery_notice_id, subject, de.deliveryReview, en.deliveryReview],
    );
    if (existing.rowCount === 1) return row.delivery_notice_id;
  }
  const copy = process.env.LUKAS_DAILY_REPORT_LANGUAGE?.trim().toLowerCase() === "en" ? en : de;
  // Silence alone stays in the dashboard. Only actual problems can enter
  // the existing urgent email queue.
  const urgent = kind !== "reminder";
  const text = urgent ? copy.deliveryReview : copy.deliveryReminder;
  const inserted = await client.query<{ id: number }>(
    "INSERT INTO lukas_meldungen (betreff, text, dringend) VALUES ($1,$2,$3) RETURNING id",
    [subject, text, urgent],
  );
  const id = inserted.rows[0]?.id;
  if (inserted.rowCount !== 1 || !Number.isSafeInteger(id) || id < 1)
    throw new Error("Unconfirmed SMS notice");
  const linked = await client.query(
    `UPDATE lukas_sms SET delivery_notice_id=$1
     WHERE id=$2 AND delivery_notice_id IS NOT DISTINCT FROM $3 RETURNING id`,
    [id, row.id, row.delivery_notice_id],
  );
  if (linked.rowCount !== 1) throw new Error("Unconfirmed SMS notice link");
  const saved = await client.query(
    `SELECT m.id FROM lukas_sms s JOIN lukas_meldungen m ON m.id=s.delivery_notice_id
     WHERE s.id=$1 AND s.richtung='raus' AND s.status=$2 AND m.id=$3 AND m.betreff=$4
       AND m.text=$5 AND m.dringend=$6 AND m.status='offen' AND NOT m.gelesen
       AND m.antwort IS NULL AND m.alarmiert_at IS NULL AND m.erledigt_at IS NULL`,
    [row.id, row.status, id, subject, text, urgent],
  );
  if (saved.rowCount !== 1) throw new Error("Unexpected SMS notice contents");
  return id;
}

export async function alertSmsProblem(id: number) {
  await transaction(async (client) => {
    const { rows } = await client.query<Row>(
      `SELECT ${columns} FROM lukas_sms
      WHERE id=$1 AND richtung='raus' AND status NOT IN ('SUCCESS','offen') FOR UPDATE`,
      [id],
    );
    if (rows[0]) await alert(client, rows[0]);
  });
}

/** The existing ledger sweep also repairs missing links after a notification
 * outage. Look only at bound submissions. A read alert stays linked, so a
 * later sweep will never reopen it. Nothing here contacts the gateway. */
export async function recoverSmsAlerts() {
  // The current setting enables the sweep. The individual message owns its
  // delay so a shorter setting cannot bring older deadlines forward.
  const reminders = smsReportReminderMinutes() !== null;
  // Bound this pass to messages already present. Release row locks between
  // batches and keep moving even when every alert in a batch fails.
  const ceiling = (await pool.query<{ id: number | null }>("SELECT max(id) AS id FROM lukas_sms")).rows[0].id;
  let after = 0;
  let created = 0;
  let failed = 0;
  while (ceiling != null && after < ceiling) {
    const batch = await transaction(async (client) => {
      const { rows } = await client.query<NoticeSource & { reminder: boolean }>(
        `SELECT s.id, s.status, s.delivery_notice_id, a.status='erfolgreich' AS reminder
         FROM lukas_sms s JOIN lukas_aktionen a ON a.id=s.action_id
         WHERE s.id > $1 AND s.id <= $2 AND a.werkzeug='send_sms'
           AND s.richtung='raus' AND s.delivery_notice_id IS NULL
           AND (a.status='unklar'
             OR (a.status='fehlgeschlagen' AND s.status NOT IN ('SUCCESS','offen'))
             OR ($3::boolean AND a.status='erfolgreich' AND s.status='SUCCESS'
               AND s.delivery_reminder_minutes BETWEEN 5 AND 10080
               AND (s.delivery_state IS NULL OR s.delivery_state='pending')
               AND s.created_at <= statement_timestamp() - s.delivery_reminder_minutes * interval '1 minute'))
         ORDER BY s.id LIMIT 100 FOR UPDATE OF s, a SKIP LOCKED`,
        [after, ceiling, reminders],
      );
      let errors = 0;
      for (const row of rows) {
        await client.query("SAVEPOINT before_sms_notice");
        try {
          await alert(client, row, row.reminder ? "reminder" : "problem");
        } catch {
          await client.query("ROLLBACK TO SAVEPOINT before_sms_notice");
          errors++;
        }
        await client.query("RELEASE SAVEPOINT before_sms_notice");
      }
      return { size: rows.length, last: rows.at(-1)?.id, errors };
    });
    created += batch.size - batch.errors;
    failed += batch.errors;
    if (batch.size < 100 || batch.last == null) break;
    after = batch.last;
  }
  return { created, failed };
}

/** Matching title text is insufficient. Only attach links backed by the row
 * that created the notice, including for messages outside the last 50. */
export async function smsLinks<T extends { id: number; dringend: boolean; betreff: string; text: string }>(
  notices: T[],
) {
  const isReminder = (m: T) => !m.dringend && (m.text === de.deliveryReminder || m.text === en.deliveryReminder);
  const candidates = notices.filter(
    (m) =>
      /^SMS #[1-9]\d*$/.test(m.betreff) &&
      (m.dringend
        ? m.text === de.deliveryReview || m.text === en.deliveryReview
        : m.text === de.inboundReview || m.text === en.inboundReview || isReminder(m)),
  );
  if (!candidates.length) return notices;
  const { rows } = await pool.query<Row & { shared: boolean; reminder: boolean; incoming: string | null }>(
    `SELECT ${columns}, CASE WHEN s.richtung='rein' AND s.quelle='antwort'
       AND s.status='empfangen' AND s.fingerabdruck LIKE 'inbound:v1:%' THEN s.text END AS incoming,
     s.delivery_reminder_minutes IS NOT NULL AS reminder,
     EXISTS (
       SELECT 1 FROM lukas_sms other WHERE other.anbieter_id=s.anbieter_id AND other.id<>s.id
     ) AS shared FROM lukas_sms s WHERE delivery_notice_id=ANY($1::int[])`,
    [candidates.map((m) => m.id)],
  );
  return notices.map((m) => {
    const sms =
      candidates.includes(m) &&
      rows.find((row) => row.delivery_notice_id === m.id && m.betreff === `SMS #${row.id}`);
    if (!sms) return m;
    if (!m.dringend && !isReminder(m) && sms.incoming != null)
      return { ...m, smsId: sms.id, smsStatus: "incoming", text: sms.nummer + "\n" + sms.incoming };
    if (sms.richtung !== "raus") return m;
    if (!m.dringend && (!isReminder(m) || !sms.reminder || sms.status !== "SUCCESS")) return m;
    if (!m.dringend) {
      const current = storedStatus(sms, sms.shared);
      const waiting = !sms.shared && validSmsReference(sms.anbieter_id);
      return { ...m, smsId: sms.id, smsStatus: current ?? (waiting ? "pending" : "unconfirmed") };
    }
    const smsStatus =
      sms.status !== "SUCCESS"
        ? isSmsRefusal(sms.status, sms.anbieter_id != null, savedFields(sms))
          ? "rejected"
          : "uncertain"
        : storedStatus(sms, sms.shared);
    return { ...m, smsId: sms.id, smsStatus };
  });
}

const linkedNotice = `m.betreff='SMS #' || s.id::text AND (
  (s.richtung='raus' AND m.dringend AND m.text IN ($2,$3)) OR
  (s.richtung='raus' AND s.status='SUCCESS' AND s.delivery_reminder_minutes IS NOT NULL
    AND NOT m.dringend AND m.text IN ($6,$7)) OR
  (s.richtung='rein' AND s.quelle='antwort' AND s.status='empfangen'
    AND s.fingerabdruck LIKE 'inbound:v1:%' AND NOT m.dringend AND m.text IN ($4,$5)))`;

export async function markSmsAlertRead(id: number) {
  return transaction((client) => closeSmsNotice(client, id));
}

async function closeSmsNotice(client: PoolClient, id: number, onlyReminderFor?: number) {
  const binding = [id, de.deliveryReview, en.deliveryReview, de.inboundReview, en.inboundReview,
    de.deliveryReminder, en.deliveryReminder];
  const source = await client.query<{ sms: number; text: string }>(
    `SELECT s.id AS sms, m.text FROM lukas_sms s JOIN lukas_meldungen m ON m.id=s.delivery_notice_id
     WHERE m.id=$1 AND m.status='offen' AND ${linkedNotice}
       AND ($8::int IS NULL OR (s.id=$8 AND NOT m.dringend AND m.text IN ($6,$7)))
       AND NOT m.gelesen AND m.antwort IS NULL AND m.erledigt_at IS NULL FOR UPDATE OF s, m`,
    [...binding, onlyReminderFor ?? null],
  );
  if (source.rowCount !== 1) return false;
  const { sms, text } = source.rows[0];
  await closeAutomaticNotice(client, id);
  const verified = await client.query(
    `SELECT m.id FROM lukas_sms s JOIN lukas_meldungen m ON m.id=s.delivery_notice_id
     WHERE m.id=$1 AND s.id=$8 AND m.text=$9 AND ${linkedNotice}
       AND m.status='erledigt' AND m.gelesen
       AND m.antwort IS NULL AND m.erledigt_at=transaction_timestamp()`,
    [...binding, sms, text],
  );
  if (verified.rowCount !== 1) throw new Error("Unexpected SMS acknowledgement");
  return true;
}

/** Never choose the first of several historical matches. Only look up a
 * successful outbound submission. An uncertain dispatch stays in the ledger. */
async function findAccepted(reference: string, client?: PoolClient): Promise<Row | undefined> {
  const { rows } = await (client ?? pool).query<Row>(
    `SELECT ${columns} FROM lukas_sms WHERE anbieter_id=$1 ORDER BY id LIMIT 2${client ? " FOR UPDATE" : ""}`,
    [reference],
  );
  return rows.length === 1 && rows[0].richtung === "raus" && rows[0].status === "SUCCESS"
    ? rows[0]
    : undefined;
}

async function refresh(sent: Row): Promise<Lookup> {
  const user = process.env.CLICKSEND_USERNAME?.trim();
  const key = process.env.CLICKSEND_API_KEY?.trim();
  if (!user || !key) return "unavailable";
  // A webhook supplies a hint, never a URL, destination, status or credential.
  const result = await fetch(
    `https://rest.clicksend.com/v3/sms/receipts/${encodeURIComponent(sent.anbieter_id)}`,
    {
      method: "GET",
      headers: {
        Authorization: `Basic ${Buffer.from(`${user}:${key}`).toString("base64")}`,
        Accept: "application/json",
      },
      redirect: "error",
      signal: AbortSignal.timeout(6000),
    },
  );
  if (result.status !== 200) {
    await result.body?.cancel().catch(() => {});
    return result.status === 404 ? "no-report" : "unavailable";
  }
  const report = parseSmsReport(await readSmsResponse(result), sent);
  if (!report) return "unavailable";

  // Never wait on the network inside a DB transaction. Recheck the binding
  // under lock, then persist the observation and its alert together.
  return transaction<Lookup>(async (client) => {
    const current = await findAccepted(sent.anbieter_id, client);
    if (
      !current ||
      current.id !== sent.id ||
      current.nummer !== sent.nummer ||
      current.quelle !== sent.quelle ||
      current.created_at.getTime() !== sent.created_at.getTime()
    )
      return "ineligible";
    // A verified, identical receipt can repair missing timestamps. A stale
    // callback or an opposite terminal receipt still follows the transition rules.
    const repair = (report.state === "delivered" || report.state === "failed") &&
      current.delivery_state === report.state && current.delivery_code === report.code &&
      current.delivery_at?.getTime() === report.at.getTime() && storedStatus(current) === "unconfirmed";
    const next = repair ? report.state : deliveryTransition(current, report);
    if (!next) return "unchanged";
    const update = await client.query(
      `UPDATE lukas_sms SET delivery_state=$2, delivery_code=$3, delivery_at=$4, delivery_checked_at=now()
       WHERE id=$1 RETURNING id`,
      [sent.id, next, report.code, report.at],
    );
    if (update.rowCount !== 1) throw new Error("Unconfirmed delivery update");
    // Retire only a linked reminder. A late failure gets its own ID so a
    // delayed tap on the earlier reminder cannot acknowledge that failure.
    if (current.delivery_notice_id != null && next !== "pending" &&
        (current.delivery_state == null || current.delivery_state === "pending")) {
      await closeSmsNotice(client, current.delivery_notice_id, current.id);
    }
    const noticeId =
      next === "failed" || next === "unconfirmed" || next === "conflict"
        ? await alert(client, current, next !== current.delivery_state ? "changed" : "problem")
        : current.delivery_notice_id;
    // Read back after *both* writes. RETURNING alone cannot detect a later
    // change to this row while the notice is linked.
    const saved = await client.query(
      `SELECT id FROM lukas_sms WHERE id=$1 AND status='SUCCESS' AND richtung='raus'
       AND nummer=$2 AND quelle=$3 AND anbieter_id=$4 AND delivery_state=$5
       AND delivery_code=$6 AND delivery_at=$7 AND delivery_checked_at=transaction_timestamp()
       AND delivery_notice_id IS NOT DISTINCT FROM $8`,
      [sent.id, sent.nummer, sent.quelle, sent.anbieter_id, next, report.code, report.at, noticeId],
    );
    if (saved.rowCount !== 1) throw new Error("Unexpected SMS delivery record");
    return "recorded";
  });
}

/** The URL job may run on another process while the sender still waits for
 * ClickSend. Retain one digest per open submission. Do not copy any report
 * data or guess a submission when the signal is ambiguous. */
async function deferEarly(hint: Notification): Promise<boolean> {
  const { reference, correlation, recipient } = hint;
  if (
    correlation != null &&
    (typeof correlation !== "string" || !/^(?:dashboard|lukas)-[1-9]\d{0,9}$/.test(correlation))
  )
    return false;
  if (recipient != null && (typeof recipient !== "string" || !/^\+?[1-9]\d{7,14}$/.test(recipient)))
    return false;
  const to = typeof recipient === "string" ? "+" + recipient.replace(/^\+/, "") : null;
  const reply = await pool.query<{ deferred: boolean }>(
    `WITH pending AS MATERIALIZED (
       SELECT id FROM lukas_sms WHERE richtung='raus' AND status='offen' AND anbieter_id IS NULL
       AND created_at BETWEEN now()-interval '1 minute' AND now()
       AND ($1::text IS NULL OR quelle || '-' || id::text = $1)
       AND ($2::text IS NULL OR nummer=$2)
       AND NOT EXISTS (SELECT 1 FROM lukas_sms WHERE anbieter_id=$3)
       LIMIT 2
     ), recorded AS (
       UPDATE lukas_sms SET delivery_signal=$4
       WHERE id=(SELECT min(id) FROM pending HAVING count(*)=1)
       AND status='offen' AND anbieter_id IS NULL AND delivery_signal IS NULL
       RETURNING id
     ) SELECT EXISTS (SELECT FROM pending) AS deferred`,
    [correlation ?? null, to, reference, signalOf(reference)],
  );
  return reply.rows[0].deferred;
}

/** Run only after the send acknowledgement has been saved. A report lookup
 * is secondary and cannot change the dispatch receipt or its ledger hold. */
export async function processEarlySignal(id: number, reference: string, digest: string) {
  try {
    if (digest === signalOf(reference) && receiptToken()) await checkSmsDelivery({ id });
  } finally {
    await pool.query("UPDATE lukas_sms SET delivery_signal=NULL WHERE id=$1 AND delivery_signal=$2", [
      id,
      digest,
    ]);
  }
}

function lookup(sent: Row, notification: boolean): Promise<Lookup> {
  const tag = `${sent.id}:${sent.anbieter_id}`;
  const running = active.get(tag);
  if (running) {
    // A GET may have captured the previous report. One more read covers
    // callbacks that arrived since it started, including ID-only callbacks.
    if (!notification) return running.queued ?? running.current;
    if (running.following) return Promise.resolve("unavailable");
    if (!running.queued) {
      const follow = async (): Promise<Lookup> => {
        running.following = true;
        const latest = await findAccepted(sent.anbieter_id);
        if (!latest || latest.id !== sent.id) return "ineligible";
        return refresh(latest);
      };
      running.queued = running.current.then(follow, follow).finally(() => active.delete(tag));
    }
    return running.queued;
  }
  const work: Work = {
    following: false,
    current: refresh(sent).finally(() => {
      if (!work.queued) active.delete(tag);
    }),
  };
  active.set(tag, work);
  return work.current;
}

export async function checkSmsDelivery(target: { id: number } | Notification): Promise<Lookup> {
  const id = "id" in target ? target.id : undefined;
  const reference =
    "reference" in target
      ? target.reference
      : (
          await pool.query<{ anbieter_id: string | null }>("SELECT anbieter_id FROM lukas_sms WHERE id=$1", [
            id,
          ])
        ).rows[0]?.anbieter_id;
  if (!validSmsReference(reference)) return "ineligible";
  let sent = await findAccepted(reference);
  if (!sent && "reference" in target) {
    const pending = await deferEarly(target);
    // The local acknowledgement may have committed between the two statements.
    sent = await findAccepted(reference);
    if (!sent && pending) return "unavailable";
  }
  if (!sent || (id != null && id !== sent.id)) return "ineligible";
  return lookup(sent, "reference" in target);
}

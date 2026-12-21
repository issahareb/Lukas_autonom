// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { pool } from "@workspace/db";
import { libAlarmMessages as de } from "../locales/de";
import { libAlarmMessages as en } from "../locales/en";
import { logger } from "./logger";

type Notice = { id: number; betreff: string; text: string };
const distanceMs = 30 * 60_000;
let lastMail: number | undefined;

function copy() {
  return process.env.LUKAS_DAILY_REPORT_LANGUAGE?.trim().toLowerCase() === "en" ? en : de;
}

export function alarmText(lines: Notice[]): string {
  const local = copy();
  return (
    local.alertIntroduction(String(lines.length), lines.length === 1) +
    "\n\n" +
    lines.map((item) => `#${item.id} ${item.betreff}\n${item.text.slice(0, 600)}`).join("\n\n") +
    local.alarmTextDashboardInboxMailAutomaticBundled
  );
}

/** A process can restart or overlap with another worker during a deployment.
 * Claim at most one batch per database and commit before calling the transport.
 * Only rows actually claimed can be included. An uncertain mail is not replayed. */
async function claimBatch(): Promise<Notice[]> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    await client.query("SET LOCAL TIME ZONE 'UTC'");
    // Compare timestamps after obtaining the lock so the previous commit is visible.
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('lukas:urgent-notice-mail',94))");
    const result = await client.query<Notice & { confirmed: boolean }>(
      `WITH due AS (
         SELECT id FROM lukas_meldungen
         WHERE dringend AND status='offen' AND alarmiert_at IS NULL
           AND created_at > statement_timestamp() - interval '24 hours'
           AND NOT EXISTS (SELECT 1 FROM lukas_meldungen
             WHERE alarmiert_at > statement_timestamp() - interval '30 minutes')
         ORDER BY id LIMIT 10 FOR UPDATE
       )
       UPDATE lukas_meldungen AS m SET alarmiert_at=statement_timestamp()
       FROM due WHERE m.id=due.id
       RETURNING m.id,m.betreff,m.text,
       (m.alarmiert_at=statement_timestamp() AND m.dringend AND m.status='offen') AS confirmed`,
    );
    await client.query("COMMIT");
    const confirmed = result.rows.filter((item) => item.confirmed);
    if (confirmed.length !== result.rows.length)
      logger.warn("Skipped an unconfirmed notification email claim");
    return confirmed.sort((a, b) => a.id - b.id);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function checkAlerts(
  send: (to: string, subject: string, text: string) => Promise<unknown>,
  nowValue = Date.now(),
): Promise<number> {
  const to = process.env.LUKAS_ALARM_EMAIL?.trim();
  if (!to || (lastMail != null && nowValue >= lastMail && nowValue - lastMail < distanceMs)) return 0;
  const rows = await claimBatch();
  if (!rows.length) return 0;
  lastMail = nowValue;
  await send(to, copy().alertSubject(String(rows.length), rows.length === 1), alarmText(rows));
  return rows.length;
}

let timer: ReturnType<typeof setInterval> | undefined;
export function startAlerts(): void {
  if (timer || !process.env.LUKAS_ALARM_EMAIL?.trim()) return;
  const tick = () =>
    void import("./email")
      .then(({ sendEmail }) => checkAlerts(sendEmail))
      .catch(() => logger.warn("Alarm failed"));
  timer = setInterval(tick, 2 * 60_000);
  timer.unref();
  logger.info("Alert mails for urgent notifications active");
}
export function stopAlerts(): void {
  if (timer) clearInterval(timer);
  timer = undefined;
}

// Preserve the existing module API for consumers.
export { checkAlerts as pruefeAlarme };
export { startAlerts as starteAlarme };
export { stopAlerts as stopAlarme };

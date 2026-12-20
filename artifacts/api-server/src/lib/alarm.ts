// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libAlarmMessages as localizedCopy } from "../locales/de";
/*
 * Alarm: urgent messages reach operators outside the dashboard. Previously, "urgent" was only in the
 * inbox — if you didn't have the dashpad open, nothing was found out. Now a buzzed email goes to a
 * FIXED address (LUKAS_ALARM_EMAIL). No model chooses recipient or content; at most one mail per 30
 * minutes, older than 24 hours never.
 */
import { pool } from "@workspace/db";
import { logger } from "./logger";

const DISTANCE_MS = 30 * 60_000;
let lastMail = 0;

export function alarmText(lines: { id: number; betreff: string; text: string }[]): string {
  return `Lukas meldet ${lines.length} dringende Sache${lines.length === 1 ? "" : "n"}:\n\n` +
    lines.map(z => `#${z.id} ${z.betreff}\n${z.text.slice(0, 600)}`).join("\n\n") +
    localizedCopy.alarmTextDashboardInboxMailAutomaticBundled;
}

async function checkAlerts(send: (an: string, subject: string, text: string) => Promise<unknown>, nowValue = Date.now()): Promise<number> {
  const an = process.env.LUKAS_ALARM_EMAIL?.trim();
  if (!an || nowValue - lastMail < DISTANCE_MS) return 0;
  const { rows } = await pool.query<{ id: number; betreff: string; text: string }>(`SELECT id, betreff, text FROM lukas_meldungen
    WHERE dringend AND status='offen' AND alarmiert_at IS NULL AND created_at > now() - interval '24 hours' ORDER BY id LIMIT 10`);
  if (!rows.length) return 0;
  // First mark, then send: rather missed one mail than ten double.
  await pool.query("UPDATE lukas_meldungen SET alarmiert_at=now() WHERE id = ANY($1::int[])", [rows.map(r => r.id)]);
  lastMail = nowValue;
  await send(an, localizedCopy.checkAlertsLukasUrgentMessage(`${rows.length}`, `${rows.length === 1 ? "" : "en"}`), alarmText(rows));
  return rows.length;
}

let timer: ReturnType<typeof setInterval> | undefined;
function startAlerts(): void {
  if (timer || !process.env.LUKAS_ALARM_EMAIL?.trim()) return;
  const tick = () => void import("./email").then(({ sendEmail }) => checkAlerts(sendEmail))
    .catch(() => logger.warn("Alarm failed"));
  timer = setInterval(tick, 2 * 60_000);
  timer.unref();
  logger.info("Alert mails for urgent notifications active");
}
function stopAlerts(): void {
  if (timer) clearInterval(timer);
  timer = undefined;
}

// Preserve the existing module API for consumers.
export { checkAlerts as pruefeAlarme };
export { startAlerts as starteAlarme };
export { stopAlerts as stopAlarme };

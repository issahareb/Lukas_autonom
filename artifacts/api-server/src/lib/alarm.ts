// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Alarm: dringende Meldungen erreichen Betreiber auch ausserhalb des Dashboards.
 *
 * Bisher stand "dringend" nur im Posteingang — wer das Dashboard nicht offen
 * hatte, erfuhr nichts. Jetzt geht eine gebuendelte E-Mail an eine FEST
 * konfigurierte Adresse (LUKAS_ALARM_EMAIL). Kein Modell waehlt Empfaenger
 * oder Inhalt; hoechstens eine Mail je 30 Minuten, aeltere als 24 h nie.
 */
import { pool } from "@workspace/db";
import { logger } from "./logger";

const ABSTAND_MS = 30 * 60_000;
let letzteMail = 0;

export function alarmText(zeilen: { id: number; betreff: string; text: string }[]): string {
  return `Lukas meldet ${zeilen.length} dringende Sache${zeilen.length === 1 ? "" : "n"}:\n\n` +
    zeilen.map(z => `#${z.id} ${z.betreff}\n${z.text.slice(0, 600)}`).join("\n\n") +
    "\n\nDashboard: Posteingang. Diese Mail ist automatisch und gebündelt.";
}

export async function pruefeAlarme(senden: (an: string, betreff: string, text: string) => Promise<unknown>, jetzt = Date.now()): Promise<number> {
  const an = process.env.LUKAS_ALARM_EMAIL?.trim();
  if (!an || jetzt - letzteMail < ABSTAND_MS) return 0;
  const { rows } = await pool.query<{ id: number; betreff: string; text: string }>(`SELECT id, betreff, text FROM lukas_meldungen
    WHERE dringend AND status='offen' AND alarmiert_at IS NULL AND created_at > now() - interval '24 hours' ORDER BY id LIMIT 10`);
  if (!rows.length) return 0;
  // Erst markieren, dann senden: lieber eine Mail verpasst als zehn doppelt.
  await pool.query("UPDATE lukas_meldungen SET alarmiert_at=now() WHERE id = ANY($1::int[])", [rows.map(r => r.id)]);
  letzteMail = jetzt;
  await senden(an, `Lukas: ${rows.length} dringende Meldung${rows.length === 1 ? "" : "en"}`, alarmText(rows));
  return rows.length;
}

let timer: ReturnType<typeof setInterval> | undefined;
export function starteAlarme(): void {
  if (timer || !process.env.LUKAS_ALARM_EMAIL?.trim()) return;
  const tick = () => void import("./email").then(({ sendEmail }) => pruefeAlarme(sendEmail))
    .catch(() => logger.warn("Alarmprüfung fehlgeschlagen"));
  timer = setInterval(tick, 2 * 60_000);
  timer.unref();
  logger.info("Alarm-Mails für dringende Meldungen aktiv");
}
export function stopAlarme(): void {
  if (timer) clearInterval(timer);
  timer = undefined;
}

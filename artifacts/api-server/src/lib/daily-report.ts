// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libDailyReportMessages as de } from "../locales/de";
import { libDailyReportMessages as en } from "../locales/en";
/** One report per Berlin calendar day, built from database records without
 * model calls. The dashboard receives a copy. Optional email delivery uses
 * the fixed LUKAS_TAGESBERICHT_EMAIL address.
 */
import { WALLET_TENANT } from "./wallet-scope";
import { pool } from "@workspace/db";
import { closeAutomaticNotice, notificationTransaction } from "./notification-transaction";
import { storedReport } from "./notification-policy";
import { logger } from "./logger";
import type { FactCheckFinding } from "./fact-check";

const ZONE = "Europe/Berlin";

type Language = "de" | "en";
function reportLanguage(): Language {
  return process.env.LUKAS_DAILY_REPORT_LANGUAGE?.trim().toLowerCase() === "en" ? "en" : "de";
}

function enabled(): boolean {
  return !/^(?:off|false|0|no|nein|aus)$/i.test(process.env.LUKAS_TAGESBERICHT?.trim() ?? "");
}

function startHour(): number | undefined {
  const hour = process.env.LUKAS_TAGESBERICHT_STUNDE?.trim() ?? "7";
  return /^(?:[01]?\d|2[0-3])$/.test(hour) ? Number(hour) : undefined;
}

// Work in calendar dates. Adding 24 hours to an instant in Berlin can
// cross two local dates in March or stay on the same date in October.
export function berlinDate(now = new Date(), offsetDays = 0): string {
  const day = now.toLocaleDateString("sv-SE", { timeZone: ZONE });
  if (!offsetDays) return day;
  const calendar = new Date(day + "T00:00:00Z");
  calendar.setUTCDate(calendar.getUTCDate() + offsetDays);
  return calendar.toISOString().slice(0, 10);
}

function formatDate(day: string, language: Language) {
  return language === "en" ? day : day.split("-").reverse().join(".");
}

export function berlinHour(now = new Date()): number {
  return Number(now.toLocaleString("en-GB", { timeZone: ZONE, hour: "2-digit", hour12: false }));
}

export function countAnswer(channel: "web"): void {
  void pool.query(
    `INSERT INTO lukas_kanal_antworten (tag, kanal, antworten) VALUES ((now() AT TIME ZONE '${ZONE}')::date, $1, 1)
     ON CONFLICT (tag, kanal) DO UPDATE SET antworten = lukas_kanal_antworten.antworten + 1`,
    [channel],
  ).catch((err) => logger.warn({ err }, "Response counter not stored"));
}

export function recordFactCheck(channel: "web" | "telefon", fund: FactCheckFinding, replaced: boolean): void {
  logger.warn({ channel, count: fund.fehlend.length, replaced }, "Numeric claim requires review");
  void pool.query(
    "INSERT INTO lukas_faktenpruefung (kanal, satz, fehlend, ersetzt) VALUES ($1, $2, $3, $4)",
    [channel, fund.satz.slice(0, 600), fund.fehlend.join(", ").slice(0, 200), replaced],
  ).catch((err) => logger.warn({ err }, "Could not save flagged statement"));
}

type Q = { query: (sql: string, args?: unknown[]) => Promise<{ rows: any[] }> };

const short = (s: string, n: number) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n - 1) + "…" : t;
};

/** Period of a German calendar day as an SQL condition on a column. */
const onReportDay = (column: string) => `(${column} AT TIME ZONE '${ZONE}')::date = $1::date`;

export async function createDailyReport(tag: string, q: Q = pool, language: Language = reportLanguage()): Promise<string> {
  const copy = language === "en" ? en : de;
  const [actions, approvals, pending, web, calls, enquiries, findings, callsValue] = await Promise.all([
    q.query(`SELECT werkzeug, status, ergebnis FROM lukas_aktionen WHERE ${onReportDay("created_at AT TIME ZONE 'UTC'")} ORDER BY id`, [tag]),
    q.query(`SELECT tool, status, arguments_preview FROM lukas_approvals WHERE tenant_id=$2 AND ${onReportDay("created_at")} ORDER BY id`, [tag, WALLET_TENANT]),
    q.query(`SELECT count(*)::int n FROM lukas_approvals WHERE tenant_id=$1 AND status='pending' AND expires_at > now()`, [WALLET_TENANT]),
    q.query(`SELECT coalesce(sum(antworten),0)::int n FROM lukas_kanal_antworten WHERE tag=$1::date AND kanal='web'`, [tag]),
    q.query(`SELECT richtung, count(*)::int n FROM lukas_telefon_anrufe WHERE ${onReportDay("created_at")} GROUP BY richtung`, [tag]),
    q.query(`SELECT count(*)::int n FROM lukas_telefon_anfragen WHERE NOT EXISTS (SELECT 1 FROM lukas_phone_inbox_settings WHERE id=1 AND personal_number=nummer) AND ${onReportDay("created_at")}`, [tag]),
    q.query(`SELECT kanal, satz, fehlend, ersetzt FROM lukas_faktenpruefung WHERE ${onReportDay("created_at")} ORDER BY id`, [tag]),
    q.query(`SELECT count(*)::int n, coalesce(sum(eingabe),0)::bigint ein, coalesce(sum(ausgabe),0)::bigint aus
             FROM lukas_verbrauch_aufrufe WHERE ${onReportDay("gestartet_at")}`, [tag]),
  ]);

  // Keep the original text of statements and tool results. Translate only
  // the status and totals, never the evidence being reviewed.
  const english = new Map([
    ["reserviert", "reserved"], ["erfolgreich", "successful"], ["fehlgeschlagen", "failed"],
    ["unklar", "uncertain"], ["geklaert", "resolved"], ["geklärt", "resolved"],
  ]);
  const german = new Map([
    ["pending", "offen"], ["approved", "genehmigt"], ["denied", "abgelehnt"],
    ["used", "genutzt"], ["expired", "abgelaufen"], ["revoked", "widerrufen"],
  ]);
  const status = (value: string) => (language === "en" ? english : german).get(value) ?? value;
  const counts = (rows: { status: string }[]) => {
    const totals = new Map<string, number>();
    for (const row of rows) totals.set(row.status, (totals.get(row.status) ?? 0) + 1);
    return [...totals].map(([key, n]) => `${n} ${status(key)}`).join(", ");
  };
  const lines = [
    copy.actions(String(actions.rows.length || copy.none), actions.rows.length ? ` (${counts(actions.rows)})` : ""),
  ];
  for (const row of actions.rows.slice(0, 15)) {
    const details = row.ergebnis ? " — " + short(row.ergebnis, 120) : "";
    lines.push(`  - ${row.werkzeug} · ${status(row.status)}${details}`);
  }
  if (actions.rows.length > 15) lines.push(copy.more(String(actions.rows.length - 15)));
  const uncertain = actions.rows.filter(row => row.status === "unklar").length;
  if (uncertain) lines.push(copy.uncertain(String(uncertain)));

  lines.push("", copy.approvals(counts(approvals.rows) || copy.noneRequested, String(pending.rows[0].n)));
  for (const item of approvals.rows.slice(0, 10)) {
    lines.push(`  - ${item.tool} (${status(item.status)}) · ${short(item.arguments_preview, 100)}`);
  }
  if (approvals.rows.length > 10) lines.push(copy.more(String(approvals.rows.length - 10)));

  const callCount = (direction: string) => String(calls.rows.find(row => row.richtung === direction)?.n ?? 0);
  lines.push("", copy.activity(String(web.rows[0].n), callCount("eingehend"), callCount("ausgehend"), String(enquiries.rows[0].n)));
  const held = findings.rows.filter(row => row.ersetzt);
  const spoken = findings.rows.filter(row => !row.ersetzt);
  lines.push(copy.check(findings.rows.length ? copy.flagged(String(held.length), String(spoken.length)) : copy.noFlags));
  for (const item of spoken.slice(0, 8)) lines.push(copy.phone(short(item.satz, 160), item.fehlend));
  for (const item of held.slice(0, 5)) lines.push(copy.chat(short(item.satz, 160), item.fehlend));
  const usage = callsValue.rows[0];
  const tokens = (n: string) => BigInt(n).toLocaleString(language === "en" ? "en-US" : "de-DE");
  lines.push("", copy.usage(String(usage.n), tokens(usage.ein), tokens(usage.aus)));
  return copy.report(formatDate(tag, language), lines.join("\n"));
}

// A single SQL statement commits the report and its dashboard notification.
// Only the winner of the unique date can attempt optional email delivery.
export async function dailyReportDue(now = new Date(), q: Q & Pick<typeof pool, "connect"> = pool,
  mail?: (to: string, subject: string, body: string) => Promise<unknown>): Promise<string | null> {
  const hour = startHour();
  if (!enabled() || hour === undefined || berlinHour(now) < hour) return null;
  const day = berlinDate(now, -1);
  const existing = await q.query("SELECT 1 FROM lukas_tagesberichte WHERE tag=$1::date", [day]);
  if (existing.rows.length) return null;
  const language = reportLanguage();
  const title = (language === "en" ? en : de).title(formatDate(day, language));
  const text = await createDailyReport(day, q, language);
  const saved = await notificationTransaction(async (client) => {
    const report = await client.query(
      `INSERT INTO lukas_tagesberichte (tag, text) VALUES ($1::date, $2)
       ON CONFLICT (tag) DO NOTHING RETURNING tag`,
      [day, text],
    );
    if (!report.rowCount) {
      // Only a competing writer for this same day is an expected no-op.
      const winner = await client.query("SELECT 1 FROM lukas_tagesberichte WHERE tag=$1::date", [day]);
      if (winner.rowCount === 1) return false;
      throw new Error("Unconfirmed daily report");
    }
    const notice = await client.query<{ id: number }>(
      "INSERT INTO lukas_meldungen (betreff, text, dringend) VALUES ($1,$2,false) RETURNING id",
      [title, text],
    );
    if (notice.rowCount !== 1) throw new Error("Unconfirmed daily report notice");
    const verified = await client.query(
      `SELECT m.id FROM lukas_meldungen m JOIN lukas_tagesberichte r ON ${storedReport}
       WHERE r.tag=$1::date AND r.text=$2 AND m.betreff=$3 AND m.id=$4
       AND m.status='offen' AND NOT m.dringend AND NOT m.gelesen
       AND m.antwort IS NULL AND m.alarmiert_at IS NULL AND m.erledigt_at IS NULL`,
      [day, text, title, notice.rows[0].id],
    );
    if (verified.rowCount !== 1) throw new Error("Unexpected daily report or notice");
    return true;
  }, q);
  if (!saved) return null;
  const recipient = process.env.LUKAS_TAGESBERICHT_EMAIL?.trim();
  if (recipient && mail) {
    // Delivery might have succeeded despite a lost response. Retrying
    // automatically would risk sending another copy with private details.
    try { await mail(recipient, "Lukas: " + title, text); }
    catch { logger.warn({ day }, "Daily report email outcome is unknown"); }
  }
  logger.info({ day }, "Daily report prepared");
  return text;
}

let timer: NodeJS.Timeout | undefined;
let initial: NodeJS.Timeout | undefined;
export function startDailyReport(): void {
  if (timer || !enabled()) return;
  if (startHour() === undefined) {
    logger.warn("Daily reports paused. Set LUKAS_TAGESBERICHT_STUNDE to a Berlin hour from 0 to 23.");
    return;
  }
  const tick = () => void import("./email")
    .then(({ sendEmail }) => dailyReportDue(new Date(), pool, sendEmail))
    .catch(() => logger.warn("Daily report failed"));
  timer = setInterval(tick, 15 * 60_000);
  timer.unref();
  initial = setTimeout(tick, 30_000);
  initial.unref();
}
export function stopDailyReport(): void {
  if (initial) clearTimeout(initial);
  if (timer) clearInterval(timer);
  initial = timer = undefined;
}

/** Match the exact report before closing a notification. No agent reply is queued. */
export async function markReportRead(id: number): Promise<boolean> {
  return notificationTransaction(async (client) => {
    const source = await client.query<{ subject: string; text: string }>(
      `SELECT m.betreff AS subject, m.text FROM lukas_meldungen m
       JOIN lukas_tagesberichte r ON ${storedReport}
       WHERE m.id=$1 AND m.status='offen' AND m.antwort IS NULL
       AND NOT EXISTS (SELECT 1 FROM lukas_sms s WHERE s.delivery_notice_id=m.id)
       FOR UPDATE OF m`,
      [id],
    );
    if (source.rowCount !== 1) return false;
    const { subject, text } = source.rows[0];
    await closeAutomaticNotice(client, id);
    const verified = await client.query(
      `SELECT m.id FROM lukas_meldungen m JOIN lukas_tagesberichte r ON ${storedReport}
       WHERE m.id=$1 AND m.betreff=$2 AND m.text=$3 AND m.status='erledigt' AND m.gelesen
       AND m.antwort IS NULL AND m.erledigt_at=transaction_timestamp()`,
      [id, subject, text],
    );
    if (verified.rowCount !== 1) throw new Error("Unexpected report acknowledgement");
    return true;
  });
}

// Preserve the existing module API for consumers.
export { berlinDate as tagInDeutschland, berlinHour as stundeInDeutschland };
export { countAnswer as zaehleAntwort };
export { recordFactCheck as merkeFund };
export { createDailyReport as erstelleTagesbericht };
export { dailyReportDue as tagesberichtFaellig };
export { startDailyReport as starteTagesbericht };
export { stopDailyReport as stoppeTagesbericht };

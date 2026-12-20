// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libDailyReportMessages as localizedCopy } from "../locales/de";
/** One report per Berlin calendar day, built from database records without
 * model calls. The dashboard receives a copy. Optional email delivery uses
 * the fixed LUKAS_TAGESBERICHT_EMAIL address.
 */
import { pool } from "@workspace/db";
import { logger } from "./logger";
import type { Fund } from "./fact-check";

const ZONE = "Europe/Berlin";

/** Date (YYYY-MM-DD) in German time, relative to now. */
export function tagInDeutschland(now = new Date(), offsetDays = 0): string {
  const d = new Date(now.getTime() + offsetDays * 86_400_000);
  return d.toLocaleDateString("sv-SE", { timeZone: ZONE });
}

function hourInDeutschland(now = new Date()): number {
  return Number(now.toLocaleString("en-GB", { timeZone: ZONE, hour: "2-digit", hour12: false }));
}

/* ── Erfassen ─────────────────────────────────────────────────────────── */

/** A response to customers without permission. Just the counter, no content. Errors never interfere with the conversation. */
function countAnswer(channel: "web"): void {
  void pool.query(
    `INSERT INTO lukas_kanal_antworten (tag, kanal, antworten) VALUES ((now() AT TIME ZONE '${ZONE}')::date, $1, 1)
     ON CONFLICT (tag, kanal) DO UPDATE SET antworten = lukas_kanal_antworten.antworten + 1`,
    [channel],
  ).catch((err) => logger.warn({ err }, "Response counter not stored"));
}

function recordFund(channel: "web" | "telefon", fund: Fund, replaced: boolean): void {
  logger.warn({ kanal: channel, fehlend: fund.fehlend, ersetzt: replaced }, "Fact check: Number without source");
  void pool.query(
    "INSERT INTO lukas_faktenpruefung (kanal, satz, fehlend, ersetzt) VALUES ($1, $2, $3, $4)",
    [channel, fund.satz.slice(0, 600), fund.fehlend.join(", ").slice(0, 200), replaced],
  ).catch((err) => logger.warn({ err }, "Fund of fact check not saved"));
}

/* ── Bericht ──────────────────────────────────────────────────────────── */

type Q = { query: (sql: string, args?: unknown[]) => Promise<{ rows: any[] }> };

const short = (s: string, n: number) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n - 1) + "…" : t;
};

/** Period of a German calendar day as an SQL condition on a column. */
const amTag = (column: string) => `(${column} AT TIME ZONE '${ZONE}')::date = $1::date`;

async function createDailyReport(tag: string, q: Q = pool): Promise<string> {
  const [actions, approvals, pending, web, calls, enquiries, findings, callsValue] = await Promise.all([
    q.query(`SELECT werkzeug, status, ergebnis FROM lukas_aktionen WHERE ${amTag("created_at AT TIME ZONE 'UTC'")} ORDER BY id`, [tag]),
    q.query(`SELECT tool, status, arguments_preview FROM lukas_approvals WHERE ${amTag("created_at")} ORDER BY id`, [tag]),
    q.query(`SELECT count(*)::int n FROM lukas_approvals WHERE status='pending' AND expires_at > now()`),
    q.query(`SELECT coalesce(sum(antworten),0)::int n FROM lukas_kanal_antworten WHERE tag=$1::date AND kanal='web'`, [tag]),
    q.query(`SELECT richtung, count(*)::int n FROM lukas_telefon_anrufe WHERE ${amTag("created_at")} GROUP BY richtung`, [tag]),
    q.query(`SELECT count(*)::int n FROM lukas_telefon_anfragen WHERE NOT EXISTS (SELECT 1 FROM lukas_phone_inbox_settings WHERE id=1 AND personal_number=nummer) AND ${amTag("created_at")}`, [tag]),
    q.query(`SELECT kanal, satz, fehlend, ersetzt FROM lukas_faktenpruefung WHERE ${amTag("created_at")} ORDER BY id`, [tag]),
    q.query(`SELECT count(*)::int n, coalesce(sum(eingabe),0)::bigint ein, coalesce(sum(ausgabe),0)::bigint aus
             FROM lukas_verbrauch_aufrufe WHERE ${amTag("gestartet_at")}`, [tag]),
  ]);

  const lines: string[] = [];
  const afterStatus = (rows: { status: string }[]) => {
    const z = new Map<string, number>();
    for (const r of rows) z.set(r.status, (z.get(r.status) ?? 0) + 1);
    return [...z].map(([s, n]) => `${n} ${s}`).join(", ");
  };

  // What went or should go outside.
  lines.push(localizedCopy.createDailyReportExternalActions(`${actions.rows.length || "keine"}`, `${actions.rows.length ? " (" + afterStatus(actions.rows) + ")" : ""}`));
  for (const a of actions.rows.slice(0, 15)) lines.push(`  - ${a.werkzeug}: ${a.status}${a.ergebnis ? " — " + short(a.ergebnis, 120) : ""}`);
  if (actions.rows.length > 15) lines.push(localizedCopy.createDailyReportMore(`${actions.rows.length - 15}`));
  const uncertain = actions.rows.filter((a) => a.status === "unklar").length;
  if (uncertain) lines.push(localizedCopy.createDailyReportUnclearOutcomePleaseClarifyDashboard(`${uncertain}`));

  lines.push("");
  lines.push(localizedCopy.createDailyReportFreelingNowOpen(`${approvals.rows.length ? afterStatus(approvals.rows) : localizedCopy.noneRequested}`, `${pending.rows[0].n}`));
  for (const f of approvals.rows.slice(0, 10)) lines.push(`  - ${f.tool} (${f.status}): ${short(f.arguments_preview, 100)}`);

  // What was talked to customers without permission.
  lines.push("");
  const callNumber = (r: string) => calls.rows.find((x) => x.richtung === r)?.n ?? 0;
  lines.push(localizedCopy.createDailyReportWithoutAbandonmentCustomersResponsesWebsite(`${web.rows[0].n}`) +
    localizedCopy.createDailyReportIncomingOutgoingCallsRecordedPhone(`${callNumber("eingehend")}`, `${callNumber("ausgehend")}`, `${enquiries.rows[0].n}`));
  const replaced = findings.rows.filter((f) => f.ersetzt);
  const spoken = findings.rows.filter((f) => !f.ersetzt);
  lines.push(localizedCopy.createDailyReportFactTest(`${findings.rows.length ? localizedCopy.factCheckCount(`${replaced.length}`, `${spoken.length}`) : localizedCopy.allFiguresSourced}`));
  for (const f of spoken.slice(0, 8)) lines.push(localizedCopy.createDailyReportPhonePleaseCheckWithoutSource(`${short(f.satz, 160)}`, `${f.fehlend}`));
  for (const f of replaced.slice(0, 5)) lines.push(localizedCopy.createDailyReportChatNotSentWithoutSource(`${short(f.satz, 160)}`, `${f.fehlend}`));

  lines.push("");
  const a = callsValue.rows[0];
  lines.push(`MODELLAUFRUFE: ${a.n} (${Number(a.ein).toLocaleString("de-DE")} Token rein, ${Number(a.aus).toLocaleString("de-DE")} raus)`);

  const [j, m, d] = tag.split("-");
  return localizedCopy.createDailyReportDailyReportGeneratedDatabaseWithout(`${d}`, `${m}`, `${j}`, `${lines.join("\n")}`);
}

/*
 * Once a day. The primary key on the tag is the lock: run two instances, win exactly one INSERT, and
 * only report and email.
 */
async function dailyReportDue(now = new Date(), q: Q = pool,
  mail?: (to: string, subject: string, body: string) => Promise<unknown>): Promise<string | null> {
  if (hourInDeutschland(now) < Number(process.env.LUKAS_TAGESBERICHT_STUNDE ?? 7)) return null;
  const tag = tagInDeutschland(now, -1);
  const existing = await q.query("SELECT 1 FROM lukas_tagesberichte WHERE tag=$1::date", [tag]);
  if (existing.rows.length) return null;
  const text = await createDailyReport(tag, q);
  const newValue = await q.query(
    "INSERT INTO lukas_tagesberichte (tag, text) VALUES ($1::date, $2) ON CONFLICT (tag) DO NOTHING RETURNING tag",
    [tag, text],
  );
  if (!newValue.rows.length) return null;
  const [j, m, d] = tag.split("-");
  await q.query("INSERT INTO lukas_meldungen (betreff, text, dringend) VALUES ($1, $2, false)", [`Tagesbericht ${d}.${m}.${j}`, text]);
  const an = process.env.LUKAS_TAGESBERICHT_EMAIL?.trim();
  if (an && mail) {
    await mail(an, `Lukas: Tagesbericht ${d}.${m}.${j}`, text).catch((err) => logger.warn({ err }, "Daily report mail failed"));
  }
  logger.info({ tag }, "Daily report prepared");
  return text;
}

let timer: NodeJS.Timeout | undefined;
function startDailyReport(): void {
  if (timer || (process.env.LUKAS_TAGESBERICHT ?? "").trim().toLowerCase() === "aus") return;
  const tick = () => void import("./email")
    .then(({ sendEmail }) => dailyReportDue(new Date(), pool, sendEmail))
    .catch((err) => logger.warn({ err }, "Daily report failed"));
  timer = setInterval(tick, 15 * 60_000);
  timer.unref();
  setTimeout(tick, 30_000).unref();
}
function stopDailyReport(): void {
  if (timer) clearInterval(timer);
  timer = undefined;
}

/** Match the exact report before closing a notification. No agent reply is queued. */
export async function markReportRead(id: number, q: Q = pool): Promise<boolean> {
  const result = await q.query(`UPDATE lukas_meldungen AS m
      SET status='erledigt', gelesen=true, antwort=NULL, erledigt_at=now()
      FROM lukas_tagesberichte AS r
      WHERE m.id=$1 AND m.status='offen' AND m.text=r.text
        AND m.betreff='Tagesbericht ' || to_char(r.tag,'DD.MM.YYYY') RETURNING m.id`, [id]);
  return result.rows.length === 1;
}

// Preserve the existing module API for consumers.
export { hourInDeutschland as stundeInDeutschland };
export { countAnswer as zaehleAntwort };
export { recordFund as merkeFund };
export { createDailyReport as erstelleTagesbericht };
export { dailyReportDue as tagesberichtFaellig };
export { startDailyReport as starteTagesbericht };
export { stopDailyReport as stoppeTagesbericht };

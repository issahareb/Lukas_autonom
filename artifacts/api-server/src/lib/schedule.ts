// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libScheduleMessages as localizedCopy } from "../locales/de";
/*
 * Operator says once "view the inbox at 8:30 a.m. on weekdays," and Lukas does so by himself. Like
 * recalls, the owner’s expressive assignments are not a self-initiative: they therefore also run at
 * LUKAS_BACKGROUND_PAUSED. Scheduling is done under lock (FOR UPDATE SKIP LOCKED): even two
 * processes execute the same appointment only once.
 */
import { pool } from "@workspace/db";
import { SpendingDenied } from "@workspace/lukas-core/usage/spend-policy";
import { logger } from "./logger";
import { autoStartBlocked } from "./emergency-stop-state";
import { nextRun, checkPlan, planText, type Plan } from "./schedule-calculation";

export type RecurringJob = { id: number; titel: string; auftrag: string; plan: Plan; zeitzone: string; aktiv: boolean; naechster_lauf: Date; letzter_lauf: Date | null; letzter_status: string };

export async function createRecurringJob(input: { titel: unknown; auftrag: unknown; plan: unknown; zeitzone?: unknown }) {
  const title = String(input.titel ?? "").trim().slice(0, 120);
  const job = String(input.auftrag ?? "").trim().slice(0, 2000);
  if (!title || !job) throw new RangeError(localizedCopy.createRecurringJobTitleOrderRequired);
  const timezone = typeof input.zeitzone === "string" && input.zeitzone ? input.zeitzone : "Europe/Berlin";
  const plan = checkPlan(input.plan, timezone);
  const next = nextRun(plan, timezone);
  const { rows } = await pool.query<RecurringJob>(`INSERT INTO lukas_dauerauftraege(titel, auftrag, plan, zeitzone, naechster_lauf)
    VALUES ($1,$2,$3,$4,$5) RETURNING *`, [title, job, JSON.stringify(plan), timezone, next]);
  return { ...rows[0], text: localizedCopy.createRecurringJobNextRun(`${planText(plan, timezone)}`, `${next.toLocaleString("de-DE", { timeZone: timezone })}`) };
}

export async function listRecurringJobs() {
  const { rows } = await pool.query<RecurringJob>("SELECT * FROM lukas_dauerauftraege ORDER BY aktiv DESC, naechster_lauf LIMIT 100");
  return rows.map(r => ({ ...r, planText: planText(r.plan, r.zeitzone) }));
}

export async function setRecurringJobActive(id: number, active: boolean): Promise<boolean> {
  const { rows } = await pool.query<RecurringJob>("SELECT * FROM lukas_dauerauftraege WHERE id=$1", [id]);
  if (!rows[0]) return false;
  // When re-engagement plan from now on, do not make up any pent-up appointments.
  await pool.query("UPDATE lukas_dauerauftraege SET aktiv=$2, naechster_lauf=$3 WHERE id=$1",
    [id, active, active ? nextRun(rows[0].plan, rows[0].zeitzone) : rows[0].naechster_lauf]);
  return true;
}

/** Get a job and plan it immediately (before it is done). */
export async function claimDueJob(): Promise<RecurringJob | null> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query<RecurringJob>(`SELECT * FROM lukas_dauerauftraege
      WHERE aktiv AND naechster_lauf <= now() ORDER BY naechster_lauf FOR UPDATE SKIP LOCKED LIMIT 1`);
    const r = rows[0];
    if (!r) { await client.query("COMMIT"); return null; }
    // Missed appointments (server was off) not all catch up: once run, then from now on.
    await client.query("UPDATE lukas_dauerauftraege SET naechster_lauf=$2, letzter_lauf=now(), letzter_status='laeuft' WHERE id=$1",
      [r.id, nextRun(r.plan, r.zeitzone)]);
    await client.query("COMMIT");
    return r;
  } catch (err) { await client.query("ROLLBACK").catch(() => {}); throw err; }
  finally { client.release(); }
}

export async function runRecurringJobs(execute: (a: RecurringJob) => Promise<string>): Promise<number> {
  if (autoStartBlocked()) return 0;
  const a = await claimDueJob();
  if (!a) return 0;
  let status: string;
  try { status = (await execute(a)).trim().slice(0, 1500) || localizedCopy.executeRecurringJobsRunWithoutResult; }
  catch (err) {
    status = err instanceof SpendingDenied ? localizedCopy.executeRecurringJobsBudgetEnded
      : `Fehlgeschlagen: ${err instanceof Error ? err.message : String(err)}`.slice(0, 500);
  }
  await pool.query("UPDATE lukas_dauerauftraege SET letzter_status=$2 WHERE id=$1", [a.id, status]);
  await pool.query("INSERT INTO lukas_meldungen(betreff, text, dringend) VALUES ($1,$2,false)", [`Dauerauftrag: ${a.titel}`, status]);
  return 1;
}

/**
 * One pass of the timer. Without a budget nothing is claimed: a due order
 * stays due, is reported once and runs once as soon as the budget allows it.
 */
export async function runScheduleTick(execute: (a: RecurringJob) => Promise<string>): Promise<number> {
  if (autoStartBlocked()) return 0;
  const [{ workIsFunded }, { withLock }, { checkDailyBudget }] = await Promise.all([
    import("./work-budget"), import("./run-lock"), import("./daily-budget"),
  ]);
  if (!(await workIsFunded("schedule")) || !(await checkDailyBudget({ istBetreiber: false })).weiter) return 0;
  let count = 0;
  await withLock("dauerauftrag", async () => { count = await runRecurringJobs(execute); });
  return count;
}

let timer: ReturnType<typeof setInterval> | undefined;
let running = false;
export function startSchedule(): void {
  if (timer) return;
  const tick = () => {
    if (running) return;
    running = true;
    void (async () => {
      const { runLukasTurn } = await import("./lukas-brain");
      await runScheduleTick(a => runLukasTurn({
        quelle: "autonomie", progressKey: "dauerauftrag",
        history: [{ role: "user", content: localizedCopy.historyDurableOrderBetreiberDoneNow(`${planText(a.plan, a.zeitzone)}`, `${a.titel}`, `${a.auftrag}`) }],
        userText: a.auftrag, ohneZieleUndTagebuch: true,
      }));
    })().catch(err => logger.warn({ err: err instanceof Error ? err.message : "unbekannt" }, "Standing order failed"))
      .finally(() => { running = false; });
  };
  timer = setInterval(tick, 60_000);
  timer.unref();
  logger.info("Standing orders active (cycle 60 s)");
}
export function stopSchedule(): void {
  if (timer) clearInterval(timer);
  timer = undefined;
}

// Preserve the existing module API for consumers.
export type { RecurringJob as Dauerauftrag };
export { createRecurringJob as legeDauerauftragAn };
export { listRecurringJobs as listeDauerauftraege };
export { setRecurringJobActive as setzeDauerauftragAktiv };
export { claimDueJob as nimmFaelligen };
export { runRecurringJobs as fuehreDauerauftraegeAus };
export { startSchedule as starteZeitplan };
export { stopSchedule as stopZeitplan };

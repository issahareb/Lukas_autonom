// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * What the operator sees of the monthly work budget: the overview in the
 * dashboard and one message when due work has to wait. Amounts are only
 * changed through the authenticated route, never by a tool.
 */
import { pool } from "@workspace/db";
import { backgroundSpending } from "@workspace/lukas-core/usage/spend-policy";
import { PRICES_CHECKED, rateFor } from "@workspace/lukas-core/usage/prices";
import { ownModelsOnly, saveWorkBudget, workBudget, type WorkBudget } from "@workspace/lukas-core/usage/work-budget";
import { workBudgetMessages as de } from "../locales/de";
import { workBudgetMessages as en } from "../locales/en";
import { logger } from "./logger";
import { connectedProvider, modelSlots } from "./model-catalog";

/** A suggestion for the first amount. It has no effect until the operator saves it. */
export const SUGGESTED_MONTHLY_USD = 20;
export const SUGGESTED_MONTHLY_TOKENS = 20_000_000;
const usd = (micros: number) => micros / 1_000_000;
type Status = Awaited<ReturnType<typeof backgroundSpending>>;
type Paused = Exclude<Status, "available" | "local">;

function copy() {
  return process.env.LUKAS_DAILY_REPORT_LANGUAGE?.trim().toLowerCase() === "en" ? en : de;
}

export async function workBudgetOverview() {
  const [budget, status, waiting] = await Promise.all([workBudget(), backgroundSpending(), dueJobs()]);
  const routes = new Set(modelSlots().flatMap(slot => slot.aktiv ? [slot.aktiv] : []));
  return {
    status,
    /** A provisioned account takes precedence. The monthly amount is then unused. */
    separateAccount: process.env.LUKAS_SPEND_ACCOUNT !== undefined,
    /** "none": no AI is connected, so there is nothing to budget. "tokens": only models on the own machine, which cost no money. */
    counts: ownModelsOnly() ? "tokens" as const : connectedProvider().length || budget.monthlyMicros !== null ? "money" as const : "none" as const,
    monthlyTokens: budget.monthlyTokens,
    suggestedTokens: SUGGESTED_MONTHLY_TOKENS,
    spentTokens: budget.monthTokens - budget.heldTokens,
    heldTokens: budget.heldTokens,
    todayTokens: budget.todayTokens,
    monthlyUsd: budget.monthlyMicros === null ? null : usd(budget.monthlyMicros),
    dailyUsd: budget.dailyMicros === null ? null : usd(budget.dailyMicros),
    suggestedUsd: SUGGESTED_MONTHLY_USD,
    spentUsd: usd(budget.monthMicros - budget.heldMicros),
    heldUsd: usd(budget.heldMicros),
    todayUsd: usd(budget.todayMicros),
    remainingUsd: usd(budget.remainingMicros),
    limitedBy: budget.limitedBy,
    resetsAt: budget.resetsAt,
    waitingJobs: waiting.length,
    pricesChecked: PRICES_CHECKED,
    models: [...routes].sort().map(id => {
      const at = id.indexOf(":");
      const { rate, basis } = rateFor({ provider: id.slice(0, at), model: id.slice(at + 1) }, budget.rates);
      return { id, basis, inputUsd: usd(rate.fresh), outputUsd: usd(rate.output) };
    }),
    rates: Object.fromEntries(Object.entries(budget.rates).map(([id, rate]) => [id, { inputUsd: usd(rate.input), outputUsd: usd(rate.output) }])),
  };
}

export async function changeWorkBudget(input: Parameters<typeof saveWorkBudget>[0]) {
  await saveWorkBudget(input);
  await closePauseNotice(true);
  return workBudgetOverview();
}

async function dueJobs(): Promise<string[]> {
  const { rows } = await pool.query<{ titel: string }>(
    `SELECT titel FROM (
       SELECT titel, naechster_lauf FROM lukas_dauerauftraege WHERE aktiv
       UNION ALL SELECT title, naechster_lauf FROM lukas_goals WHERE status='active'
     ) work WHERE naechster_lauf <= now() ORDER BY naechster_lauf LIMIT 20`,
  );
  return rows.map(row => row.titel);
}

/** The same pause is reported once. A new month, day or amount is a new situation. */
function pauseKey(status: Paused, budget: WorkBudget): string {
  if (status !== "exhausted") return status;
  return budget.limitedBy === "day" ? "day:" + new Date().toISOString().slice(0, 10) : "month:" + budget.month;
}

/** Tell the operator that due work waits. Returns true if a new message was written. */
export async function reportPausedWork(status: Paused, kind: "schedule" | "goals"): Promise<boolean> {
  const jobs = kind === "schedule" ? await dueJobs() : [];
  if (kind === "schedule" && !jobs.length) return false;
  // Without any AI nobody can work. A question about money would only confuse then.
  if (status === "missing" && !connectedProvider().length) return false;
  const budget = await workBudget();
  const key = pauseKey(status, budget);
  const text = copy();
  const amount = (micros: number | null) => usd(micros ?? 0).toLocaleString(text.locale, { style: "currency", currency: "USD" });
  const inTokens = ownModelsOnly();
  const reason = status === "missing" ? (inTokens ? text.missingTokensReason : text.missingReason)
    : status === "unavailable" ? text.unavailableReason
    : budget.limitedBy === "day" ? text.dayReason(amount(budget.dailyMicros))
    : text.monthReason(inTokens && budget.monthlyTokens ? text.tokens(budget.monthlyTokens.toLocaleString(text.locale)) : amount(budget.monthlyMicros),
        new Date(budget.resetsAt).toLocaleDateString(text.locale, { day: "numeric", month: "long", timeZone: "UTC" }));
  const waiting = kind === "goals" ? text.waitingGoals
    : text.waitingJobs(jobs.slice(0, 5).map(title => `- ${title}`).join("\n") + (jobs.length > 5 ? "\n- …" : ""));
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // The claim and the message commit together. A second worker waits here,
    // then finds the key already set.
    const claimed = await client.query(
      `INSERT INTO lukas_work_budget(id, notice_key) VALUES (1,$1)
       ON CONFLICT (id) DO UPDATE SET notice_key=$1
       WHERE lukas_work_budget.notice_key IS DISTINCT FROM $1 RETURNING id`, [key]);
    if (claimed.rowCount !== 1) { await client.query("ROLLBACK"); return false; }
    const notice = await client.query<{ id: number }>(
      "INSERT INTO lukas_meldungen(betreff, text, dringend) VALUES ($1,$2,false) RETURNING id",
      [status === "missing" ? text.missingSubject : status === "unavailable" ? text.unavailableSubject : text.exhaustedSubject,
        [reason, waiting, status === "unavailable" ? text.unavailableNext : text.next].join("\n\n")]);
    await client.query("UPDATE lukas_work_budget SET notice_id=$1 WHERE id=1", [notice.rows[0].id]);
    await client.query("COMMIT");
    return true;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/** Close the message once work can continue. An answer from the operator stays untouched. */
export async function closePauseNotice(changed = false): Promise<void> {
  const now = new Date().toISOString();
  // Within the same month or day the pause may return as holds change. Keep
  // its key until then, unless the operator saved a new amount.
  const current = ["month:" + now.slice(0, 7), "day:" + now.slice(0, 10)];
  await pool.query(
    `WITH open AS (
       SELECT notice_id FROM lukas_work_budget
       WHERE id=1 AND notice_key IS NOT NULL AND ($1 OR notice_key <> ALL($2::text[])) FOR UPDATE
     ), cleared AS (
       UPDATE lukas_work_budget SET notice_key=NULL, notice_id=NULL WHERE id=1 AND EXISTS (SELECT 1 FROM open)
     ) UPDATE lukas_meldungen SET status='erledigt', gelesen=true, erledigt_at=now()
       WHERE id=(SELECT notice_id FROM open) AND status='offen' AND antwort IS NULL`,
    [changed, current],
  );
}

/** True if autonomous work may start. Otherwise the operator hears about waiting work once. */
export async function workIsFunded(kind: "schedule" | "goals"): Promise<boolean> {
  const status = await backgroundSpending();
  if (status === "available" || status === "local") {
    await closePauseNotice().catch(err => logger.warn({ err }, "Budget notice not closed"));
    return true;
  }
  await reportPausedWork(status, kind).catch(err => logger.warn({ err }, "Paused work not reported"));
  return false;
}

/** Added to a new scheduled task, so that nobody relies on one that cannot run. */
export async function scheduleHint(): Promise<string> {
  const status = await backgroundSpending();
  return status === "available" || status === "local" ? "" : " " + (status === "missing" ? de.scheduleMissing : de.schedulePaused);
}

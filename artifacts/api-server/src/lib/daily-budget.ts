// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libDailyBudgetMessages as localizedCopy } from "../locales/de";
/*
 * What was used today — and when it ended. WHY THAT MISSED. There's a budget per TRAIN (work
 * loop.ts): tokens and minutes, then it's supposed to sum up. What didn't exist is a limit per DAY.
 * A train can be disciplined and still run forty-eight times a day; the bill comes from the sum, not
 * the single run. Prices per model change, and to put them firmly here would be to claim a number
 * that is wrong tomorrow. Tokens are what is actually measured. If you want to see euros, you need
 * the guild provider prices. This module measures tokens, not euro amounts. TWO THIRD BANDS, and the
 * second one is intentionally off. WARNING (standard 2 million tokens): from here is a note in the
 * protocol and Lukas gets to read it on the next turn. He continues working. STOP (no default): only
 * when operator sets a number. An agent who stops working at noon because of a default that no one
 * chose would be worse than a high bill — he would silently do nothing more.
 * LUKAS_LOCAL_BILLABLE=true includes the local route in this product's UTC daily count.
 */
import { db } from "@workspace/db";
import { dailyCostsTable } from "@workspace/db";
import { eq, sql } from "drizzle-orm";
import { hasUnmeasuredUsage, isBillable, noteUnmeasuredUsage } from "./daily-usage-gaps";
export { noteUnmeasuredUsage };
import { logger } from "./logger";
import type { UsageSource } from "./usage-source";

const WARNING = () => Number(process.env.LUKAS_TAGESBUDGET_WARNUNG ?? 2_000_000);
const STOP = () => Number(process.env.LUKAS_TAGESBUDGET_STOPP ?? 0);

// A later successful read cannot recover a missed asynchronous write. Hold
// unattended work in this process for the affected UTC day if a limit is set.
// The independent provider budget remains necessary across process restarts.
let lastMissingWrite = "";

/** The tag in UTC — same limit as in the protocols. */
export function today(): string {
  return new Date().toISOString().slice(0, 10);
}


export async function recordDailyUsage(input: {
  provider: string;
  model: string;
  rein: number;
  raus: number;
  ausCache?: number;
  inCache?: number;
  quelle?: UsageSource;
}): Promise<void> {
  if (!isBillable(input.provider)) return;
  if (![input.rein, input.raus, input.ausCache ?? 0, input.inCache ?? 0]
    .every(n => Number.isSafeInteger(n) && n >= 0)) {
    noteUnmeasuredUsage(input.provider);
    return;
  }
  const tag = today();
  try {
    await db
      .insert(dailyCostsTable)
      .values({
        tag,
        provider: input.provider,
        model: input.model,
        quelle: input.quelle ?? "sonstige",
        aufrufe: 1,
        rein: input.rein,
        raus: input.raus,
        ausCache: input.ausCache ?? 0,
        inCache: input.inCache ?? 0,
      })
      // Increment atomically so concurrent turns cannot overwrite one another.
      .onConflictDoUpdate({
        target: [dailyCostsTable.tag, dailyCostsTable.provider, dailyCostsTable.model, dailyCostsTable.quelle],
        set: {
          aufrufe: sql`${dailyCostsTable.aufrufe} + 1`,
          rein: sql`${dailyCostsTable.rein} + ${input.rein}`,
          raus: sql`${dailyCostsTable.raus} + ${input.raus}`,
          ausCache: sql`${dailyCostsTable.ausCache} + ${input.ausCache ?? 0}`,
          inCache: sql`${dailyCostsTable.inCache} + ${input.inCache ?? 0}`,
          aktualisiert: new Date(),
        },
      });
  } catch (err) {
    // Do not fail an already-completed action or retry a possibly committed write.
    if (tag > lastMissingWrite) lastMissingWrite = tag;
    logger.warn({ err }, "Daily consumption not booked");
  }
}

export type DailyTotal = {
  tag: string;
  tokens: number;
  aufrufe: number;
  warnung: number;
  stopp: number;
  ueberWarnung: boolean;
  ueberStopp: boolean;
  problem?: "read" | "write" | "invalid-usage" | "invalid-limit";
  jeModell: Array<{ model: string; provider: string; tokens: number; aufrufe: number }>;
};

export async function dailyTotal(): Promise<DailyTotal> {
  const tag = today();
  let problem: DailyTotal["problem"];
  let lines: Array<{ provider: string; model: string; rein: number; raus: number; ausCache: number; inCache: number; aufrufe: number }> = [];
  try {
    lines = await db
      .select({
        provider: dailyCostsTable.provider,
        model: dailyCostsTable.model,
        rein: dailyCostsTable.rein,
        raus: dailyCostsTable.raus,
        ausCache: dailyCostsTable.ausCache,
        inCache: dailyCostsTable.inCache,
        aufrufe: dailyCostsTable.aufrufe,
      })
      .from(dailyCostsTable)
      .where(eq(dailyCostsTable.tag, tag));
  } catch (err) {
    problem = "read";
    logger.debug({ err }, "Day not readable");
  }

  const sum = (z: typeof lines[number]) => z.rein + z.raus + (z.ausCache ?? 0) + (z.inCache ?? 0);
  const tokens = lines.reduce((s, z) => s + sum(z), 0);
  const calls = lines.reduce((s, z) => s + z.aufrufe, 0);
  const warning = WARNING();
  const stop = STOP();
  if (hasUnmeasuredUsage(tag)) problem = "invalid-usage";
  if (lastMissingWrite === tag) problem = "write";
  const valid = (value: number) => Number.isSafeInteger(value) && value >= 0;
  if (!valid(tokens) || !valid(calls) || lines.some(z =>
    ![z.rein, z.raus, z.ausCache ?? 0, z.inCache ?? 0, z.aufrufe].every(valid))) problem = "invalid-usage";
  if (!valid(stop)) problem = "invalid-limit";

  const models = new Map<string, DailyTotal["jeModell"][number]>();
  for (const z of lines) {
    const key = JSON.stringify([z.provider, z.model]);
    const m = models.get(key) ?? { model: z.model, provider: z.provider, tokens: 0, aufrufe: 0 };
    m.tokens += sum(z); m.aufrufe += z.aufrufe; models.set(key, m);
  }

  return {
    tag,
    tokens,
    aufrufe: calls,
    warnung: warning,
    stopp: stop,
    ...(problem ? { problem } : {}),
    ueberWarnung: warning > 0 && tokens >= warning,
    ueberStopp: stop > 0 && tokens >= stop,
    jeModell: [...models.values()]
      .sort((a, b) => b.tokens - a.tokens),
  };
}

/**
 * Can a paid model call happen now? `istOperator` is the exception that needs to be made: if
 * operator sits in the chat and asks something, a "no longer today" is the wrong answer - he decides
 * for himself whether it is worth it. Autonomous runs are braked, i.e. exactly what spends money
 * without supervision.
 */
export async function checkDailyBudget(opts: { istBetreiber?: boolean } = {}): Promise<{ weiter: boolean; grund?: string; stand: DailyTotal }> {
  const totals = await dailyTotal();
  if (totals.problem && !opts.istBetreiber && (totals.stopp > 0 || totals.problem === "invalid-limit")) {
    const reason = totals.problem === "invalid-limit"
      ? localizedCopy.reasonBudgetTorDailyLimitInvalidAutonomousRuns
      : localizedCopy.reasonBudgetTorTodaySTokenConsumptionIncomplete;
    logger.warn({ problem: totals.problem }, "Daily budget not verifiable");
    return { weiter: false, grund: reason, stand: totals };
  }
  if (totals.ueberStopp && !opts.istBetreiber) {
    const reason =
      localizedCopy.reasonBudgetTorDailyBudgetDepleted(`${totals.tokens.toLocaleString("de-DE")}`) +
      localizedCopy.reasonBudgetTorTokensAutonomousRunsPauseUntil(`${totals.stopp.toLocaleString("de-DE")}`) +
      localizedCopy.reasonBudgetTorBetreibersOwnRequestsContinue;
    logger.warn({ tokens: totals.tokens, stopp: totals.stopp }, "Daily budget reached — pause autonomous runs");
    return { weiter: false, grund: reason, stand: totals };
  }
  return { weiter: true, stand: totals };
}

/** The set for the system prompt when it gets tight. */
export async function budgetHint(): Promise<string> {
  const totals = await dailyTotal();
  if (totals.problem) return localizedCopy.budgetHintDailyConsumptionDailyLimitCannot;
  if (!totals.ueberWarnung) return "";
  return (
    `HEUTIGER VERBRAUCH: ${totals.tokens.toLocaleString("de-DE")} Tokens in ${totals.aufrufe} Modellaufrufen — ` +
    localizedCopy.budgetHintAboveWarningThreshold(`${totals.warnung.toLocaleString("de-DE")}`) +
    localizedCopy.budgetHintFewerRoundsShorterContextsNo +
    localizedCopy.budgetHintIfTaskGetsExpensiveSay
  );
}

// Preserve the existing module API for consumers.
export { today as heute };
export { recordDailyUsage as verbucheTag };
export type { DailyTotal as Tagesstand };
export { dailyTotal as tagesstand };
export { budgetHint as budgetHinweis };

export { checkDailyBudget as budgetTor };

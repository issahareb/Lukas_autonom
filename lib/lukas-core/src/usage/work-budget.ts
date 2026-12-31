// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import { randomUUID } from "node:crypto";
import type { AttemptOutcome } from "./job.ts";
import { onOwnMachine } from "./own-machine.ts";
import { priceOf, rateFor, upperBound, type RateBasis, type RateOverrides } from "./prices.ts";

/**
 * The monthly allowance for work that Lukas starts without a person waiting:
 * scheduled tasks, goals, reviews and reflection. The operator sets it in the
 * dashboard. No tool can read or raise it.
 *
 * Before each request the highest plausible price is held. Once the provider
 * reports its usage, the hold becomes the listed price for those tokens. A
 * request with an unknown outcome keeps its hold until the month ends.
 * Provisioned accounts (LUKAS_SPEND_ACCOUNT) remain separate and stricter.
 */
export const MAXIMUM_MONTHLY_USD = 100_000;
const MICROS = 1_000_000;

export type WorkBudget = {
  monthlyMicros: number | null;
  dailyMicros: number | null;
  rates: RateOverrides;
  month: string;
  resetsAt: string;
  monthMicros: number;
  /** Part of the month that is held for requests without a known outcome. */
  heldMicros: number;
  todayMicros: number;
  remainingMicros: number;
  limitedBy: "month" | "day" | null;
  /** The allowance for models on the own machine, counted apart from any money. */
  monthlyTokens: number | null;
  monthTokens: number;
  heldTokens: number;
  todayTokens: number;
  remainingTokens: number;
};
export type BudgetState = "missing" | "exhausted" | "available";
type Queryable = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[]; rowCount: number | null }> };

/** Settled charge, or the hold while the outcome is unknown. */
const TOTALS = `SELECT
  coalesce(sum(coalesce(charged_microusd, held_microusd)), 0)::text AS month,
  coalesce(sum(held_microusd) FILTER (WHERE charged_microusd IS NULL), 0)::text AS held,
  coalesce(sum(coalesce(charged_microusd, held_microusd))
    FILTER (WHERE created_at >= date_trunc('day', clock_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'), 0)::text AS today,
  coalesce(sum(coalesce(charged_tokens, held_tokens)), 0)::text AS month_tokens,
  coalesce(sum(held_tokens) FILTER (WHERE charged_tokens IS NULL), 0)::text AS held_tokens,
  coalesce(sum(coalesce(charged_tokens, held_tokens))
    FILTER (WHERE created_at >= date_trunc('day', clock_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'), 0)::text AS today_tokens
  FROM lukas_work_charges
  WHERE created_at >= date_trunc('month', clock_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`;

function amount(value: unknown): number {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0) throw Error("Invalid stored budget amount");
  return n;
}

function readRates(value: unknown): RateOverrides {
  const result: RateOverrides = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return result;
  for (const [key, entry] of Object.entries(value as Record<string, any>)) {
    const input = Number(entry?.input), output = Number(entry?.output);
    if ([input, output].every(n => Number.isSafeInteger(n) && n >= 0)) result[key] = { input, output };
  }
  return result;
}

async function readBudget(db: Queryable, lock = false): Promise<WorkBudget> {
  const row = (await db.query(
    "SELECT monthly_microusd::text AS monthly, daily_microusd::text AS daily, monthly_tokens::text AS tokens, rates FROM lukas_work_budget WHERE id=1" +
      (lock ? " FOR UPDATE" : ""),
  )).rows[0];
  // A new statement after the row lock sees every charge committed before it.
  const sums = (await db.query(TOTALS)).rows[0];
  const monthlyMicros = row?.monthly == null ? null : amount(row.monthly);
  const dailyMicros = row?.daily == null ? null : amount(row.daily);
  const monthMicros = amount(sums.month), todayMicros = amount(sums.today);
  const month = Math.max(0, (monthlyMicros ?? 0) - monthMicros);
  const day = dailyMicros === null ? month : Math.max(0, dailyMicros - todayMicros);
  const monthlyTokens = row?.tokens == null ? null : amount(row.tokens), monthTokens = amount(sums.month_tokens);
  const now = new Date();
  return {
    monthlyMicros, dailyMicros, rates: readRates(row?.rates),
    month: now.toISOString().slice(0, 7),
    resetsAt: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString(),
    monthMicros, todayMicros, heldMicros: amount(sums.held),
    remainingMicros: Math.min(month, day),
    limitedBy: monthlyMicros ? (day < month ? "day" : "month") : null,
    monthlyTokens, monthTokens, heldTokens: amount(sums.held_tokens), todayTokens: amount(sums.today_tokens),
    remainingTokens: Math.max(0, (monthlyTokens ?? 0) - monthTokens),
  };
}

export async function workBudget(): Promise<WorkBudget> {
  const { pool } = await import("@workspace/db");
  return readBudget(pool);
}

/** Nothing is connected that could send an invoice. Only then does an allowance in tokens cover the work. */
export function ownModelsOnly(): boolean {
  const paid = ["AI_INTEGRATIONS_OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "GOOGLE_API_KEY", "OPENROUTER_API_KEY"];
  return onOwnMachine(process.env.LUKAS_LOCAL_BASE_URL?.trim()) && !paid.some(name => process.env[name]?.trim());
}

/** Starting a run with a few cents left would only produce half an answer. */
export function budgetState(budget: WorkBudget, inTokens = ownModelsOnly()): BudgetState {
  if (inTokens && budget.monthlyTokens)
    return budget.remainingTokens >= Math.min(budget.monthlyTokens / 20, 50_000) ? "available" : "exhausted";
  if (!budget.monthlyMicros) return "missing";
  const cap = Math.min(budget.monthlyMicros, budget.dailyMicros ?? Infinity);
  return budget.remainingMicros >= Math.min(cap / 20, MICROS / 2) && budget.remainingMicros > 0 ? "available" : "exhausted";
}

export const MAXIMUM_MONTHLY_TOKENS = 100_000_000_000;
export class BudgetInputError extends RangeError {}

/** Only an authenticated operator route may call this. */
export async function saveWorkBudget(input: {
  monthlyUsd: number | null;
  dailyUsd?: number | null;
  /** For models on the own machine. Omit to keep the saved number. */
  monthlyTokens?: number | null;
  rates?: Record<string, { inputUsd: number; outputUsd: number }>;
}): Promise<WorkBudget> {
  const micros = (value: number | null | undefined) => {
    if (value == null) return null;
    if (!Number.isFinite(value) || value < 0 || value > MAXIMUM_MONTHLY_USD) throw new BudgetInputError("Invalid budget amount");
    return Math.round(value * MICROS);
  };
  const monthly = micros(input.monthlyUsd), daily = micros(input.dailyUsd) || null;
  const tokens = input.monthlyTokens ?? null;
  if (tokens !== null && !(Number.isSafeInteger(tokens) && tokens >= 0 && tokens <= MAXIMUM_MONTHLY_TOKENS)) throw new BudgetInputError("Invalid number of tokens");
  const rates: RateOverrides = {};
  for (const [key, entry] of Object.entries(input.rates ?? {})) {
    const values = [entry?.inputUsd, entry?.outputUsd];
    if (!/^[a-z]+:\S{1,200}$/.test(key) || !values.every(v => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 10_000))
      throw new BudgetInputError("Invalid model price");
    rates[key] = { input: Math.round(entry.inputUsd * MICROS), output: Math.round(entry.outputUsd * MICROS) };
  }
  const { pool } = await import("@workspace/db");
  await pool.query(
    `INSERT INTO lukas_work_budget(id, monthly_microusd, daily_microusd, rates, monthly_tokens) VALUES (1,$1,$2,coalesce($3::jsonb,'{}'),$4)
     ON CONFLICT (id) DO UPDATE SET monthly_microusd=$1, daily_microusd=$2,
       rates=coalesce($3::jsonb, lukas_work_budget.rates),
       monthly_tokens=CASE WHEN $5::boolean THEN $4 ELSE lukas_work_budget.monthly_tokens END, updated_at=now()`,
    [monthly, daily, input.rates ? JSON.stringify(rates) : null, tokens || null, input.monthlyTokens !== undefined],
  );
  return readBudget(pool);
}

export type WorkCharge = { id: string; heldMicros: number; settle: (outcome: AttemptOutcome) => Promise<void> };

// The provider answered with an error before producing tokens. Gateway and
// request timeouts are excluded, because the model may still have worked.
const refused = (status?: number) => status !== undefined &&
  ((status >= 400 && status < 500 && status !== 408 && status !== 499) || [500, 503, 529].includes(status));

export function chargeFor(route: { provider: string; model: string }, outcome: AttemptOutcome, rates: RateOverrides): { micros: number; basis: RateBasis | "reported" | "refused" } | undefined {
  // A positive amount from the provider is more precise than a list price. A
  // zero may only mean that a proxy does not know the price.
  if (typeof outcome.reportedUsd === "number" && Number.isFinite(outcome.reportedUsd) && outcome.reportedUsd > 0)
    return { micros: Math.ceil(outcome.reportedUsd * MICROS), basis: "reported" };
  if (outcome.usage) {
    const { rate, basis } = rateFor(route, rates);
    const micros = priceOf({
      fresh: outcome.usage.eingabe, output: outcome.usage.ausgabe,
      read: outcome.usage.cacheLesen, write: outcome.usage.cacheSchreiben,
    }, rate);
    const fee = outcome.searchFeeMicros ?? 0;
    if (micros === null || !Number.isSafeInteger(fee) || fee < 0 || !Number.isSafeInteger(micros + fee)) return;
    return { micros: micros + fee, basis };
  }
  return outcome.failed && (outcome.unreached || refused(outcome.status)) ? { micros: 0, basis: "refused" } : undefined;
}

async function hold(route: { provider: string; model: string }, price: (rates: RateOverrides) => number | null): Promise<{ id: string; micros: number; rates: RateOverrides } | undefined> {
  const { pool } = await import("@workspace/db");
  const client = await pool.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    const budget = await readBudget(client, true);
    const micros = price(budget.rates);
    if (!budget.monthlyMicros || micros === null || micros > budget.remainingMicros) {
      await client.query("ROLLBACK");
      return;
    }
    const id = randomUUID();
    await client.query(
      "INSERT INTO lukas_work_charges(id, provider, model, held_microusd, created_at) VALUES ($1,$2,$3,$4,clock_timestamp())",
      [id, route.provider, route.model, micros],
    );
    await client.query("COMMIT");
    return { id, micros, rates: budget.rates };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function book(id: string, micros: number, basis: string): Promise<void> {
  const { pool } = await import("@workspace/db");
  // The first known outcome wins. A repeated report cannot change a charge.
  await pool.query(
    "UPDATE lukas_work_charges SET charged_microusd=$2, basis=$3, settled_at=now() WHERE id=$1 AND charged_microusd IS NULL",
    [id, micros, basis],
  );
}

/** The same promise in tokens: held before the request, counted afterwards. Undefined means that the allowance does not cover it. */
async function reserveOwn(route: { provider: string; model: string }, tokens: number): Promise<WorkCharge | undefined> {
  const { pool } = await import("@workspace/db");
  const client = await pool.connect();
  const id = randomUUID();
  try {
    await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    const budget = await readBudget(client, true);
    if (!budget.monthlyTokens || tokens > budget.remainingTokens) {
      await client.query("ROLLBACK");
      return;
    }
    await client.query(
      "INSERT INTO lukas_work_charges(id, provider, model, held_microusd, charged_microusd, held_tokens, basis, created_at) VALUES ($1,$2,$3,0,0,$4,'own',clock_timestamp())",
      [id, route.provider, route.model, tokens],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
  return {
    id, heldMicros: 0,
    settle: async outcome => {
      const u = outcome.usage;
      const used = u && u.eingabe !== null && u.ausgabe !== null ? u.eingabe + u.ausgabe + (u.cacheLesen ?? 0) + (u.cacheSchreiben ?? 0)
        : outcome.failed && (outcome.unreached || refused(outcome.status)) ? 0 : undefined;
      if (used !== undefined) await pool.query(
        "UPDATE lukas_work_charges SET charged_tokens=$2, settled_at=now() WHERE id=$1 AND charged_tokens IS NULL", [id, used]);
    },
  };
}

/** Hold the highest plausible price, `feesUsd` for provider tools included. Undefined means that the budget does not cover it. */
export async function reserveWork(route: { provider: string; model: string; base?: string }, inputTokens: number, outputTokens: number, feesUsd = 0): Promise<WorkCharge | undefined> {
  if (![inputTokens, outputTokens].every(n => Number.isSafeInteger(n) && n >= 0)) return;
  if (route.provider === "local" && !feesUsd && onOwnMachine(route.base) && (await workBudget()).monthlyTokens) return reserveOwn(route, inputTokens + outputTokens);
  const held = await hold(route, rates => {
    const tokens = upperBound(inputTokens, outputTokens, rateFor(route, rates).rate);
    return tokens === null ? null : tokens + Math.ceil(feesUsd * MICROS);
  });
  if (!held) return;
  return {
    id: held.id, heldMicros: held.micros,
    settle: async outcome => {
      const charge = chargeFor(route, outcome, held.rates);
      if (charge) await book(held.id, charge.micros, charge.basis);
    },
  };
}

/**
 * Embeddings bill input tokens only. Voyage lists its current lite model at
 * USD 0.02 per million. Count three times that, because the page no longer
 * shows the older model in use here.
 */
const EMBEDDING_RATE = 60_000;
export type EmbeddingCharge = { settle: (tokens: unknown) => Promise<void> };
export async function reserveEmbedding(model: string, inputTokens: number): Promise<EmbeddingCharge | undefined> {
  const price = (tokens: number) => Math.ceil(tokens * EMBEDDING_RATE / MICROS);
  const held = await hold({ provider: "voyage", model }, () => price(inputTokens));
  if (!held) return;
  return {
    settle: async tokens => {
      if (typeof tokens === "number" && Number.isSafeInteger(tokens) && tokens >= 0) await book(held.id, price(tokens), "list");
    },
  };
}

/**
 * Token estimate for a hold. Two bytes per token is above ordinary text in
 * most languages. Embedded images count a flat amount, not their base64 size.
 */
export function estimateTokens(value: unknown): number {
  let media = 0;
  const text = JSON.stringify(value ?? "", (_key, entry) => {
    if (typeof entry !== "string" || !/^data:[a-z]+\/[a-z0-9.+-]+;base64,/i.test(entry.slice(0, 80))) return entry;
    media++;
    return "";
  });
  return Math.ceil(Buffer.byteLength(text) / 2) + media * 6_000;
}

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * What is left and what today cost, for one small card in the dashboard and in the iPhone app.
 *
 * With an own API key the limit is the money on the account. Only OpenRouter tells it. For the
 * others the operator enters the balance once, and every measured call since then is subtracted.
 * All amounts are calculated from list prices, so the invoice of the provider may differ.
 */
import { pool } from "@workspace/db";
import { chargeFor, workBudget } from "@workspace/lukas-core/usage/work-budget";
import type { RateOverrides } from "@workspace/lukas-core/usage/prices";
import { aiCredentialsOverview } from "./ai-credentials";
import { isBillable } from "./daily-usage-gaps";
import { logger } from "./logger";
import { drainUsageWrites } from "./usage-source";

/** One row for each account. Row 1 was the only one for a long time and belongs to OpenAI. */
const ROW = { openai: 1, anthropic: 2, google: 3, openrouter: 4 } as const;
export type CreditAccount = keyof typeof ROW;
export const isCreditAccount = (id: unknown): id is CreditAccount => typeof id === "string" && Object.hasOwn(ROW, id);
/** OpenRouter is reached as an OpenAI-compatible endpoint and booked under "local". */
const PROVIDER: Record<CreditAccount, string> = { openai: "openai", anthropic: "anthropic", google: "google", openrouter: "local" };

export type Credit = {
  id: CreditAccount; name: string;
  /** null: no balance entered yet. */
  leftUsd: number | null; leftPercent: number | null; totalUsd: number | null; spentUsd: number | null;
  basis: "provider" | "entered" | null; asOf: string | null;
};
type Call = { provider: string; model: string; fresh: number | null; output: number | null; read: number | null; write: number | null; cost: number | null; search?: {count: number; feeMicros: number} | null; started: Date };
type Sum = { usd: number; tokens: number; input: number; cached: number; calls: number; unpriced: number };

const COLUMNS = `provider, model, nachweis->'search' AS search, eingabe AS fresh, ausgabe AS output, cache_lesen AS read, cache_schreiben AS write,
  CASE WHEN jsonb_typeof(nachweis->'usage'->'cost')='number' THEN (nachweis->'usage'->>'cost')::float8 END AS cost, gestartet_at AS started`;

export function addUp(calls: readonly Call[], rates: RateOverrides = {}) {
  const sum: Sum = { usd: 0, tokens: 0, input: 0, cached: 0, calls: 0, unpriced: 0 };
  // Legacy costs can include a search already. Never infer a fee from the
  // difference between a recorded amount and today's token prices.
  let tokenMicros = 0, searchMicros = 0, otherMicros = 0, searches = 0;
  for (const c of calls) {
    sum.calls++;
    const usage = c.fresh === null || c.output === null ? undefined : { eingabe: c.fresh, ausgabe: c.output, cacheLesen: c.read, cacheSchreiben: c.write };
    if (usage) {
      const input = usage.eingabe + (usage.cacheLesen ?? 0) + (usage.cacheSchreiben ?? 0);
      sum.tokens += input + usage.ausgabe; sum.input += input; sum.cached += usage.cacheLesen ?? 0;
    }
    // An own model costs nothing here, unless the endpoint reports an amount itself.
    if (!isBillable(c.provider) && !(c.cost && c.cost > 0)) continue;
    if (c.search && (!Number.isSafeInteger(c.search.count) || c.search.count <= 0 ||
        !Number.isSafeInteger(c.search.feeMicros) || c.search.feeMicros < 0)) { sum.unpriced++; continue; }
    const charge = chargeFor(c, { usage, reportedUsd: c.cost ?? undefined, searchFeeMicros: c.search?.feeMicros,
      failed: false, unreached: false }, rates);
    // The budget assumes a high price for unknown models. A card should not show a guess.
    if (!charge || charge.basis === "fallback") { sum.unpriced++; continue; }
    if (charge.basis === "reported") otherMicros += charge.micros;
    else {
      searchMicros += c.search?.feeMicros ?? 0;
      searches += c.search?.count ?? 0;
      tokenMicros += charge.micros - (c.search?.feeMicros ?? 0);
    }
  }
  sum.usd = (tokenMicros + searchMicros + otherMicros) / 1e6;
  return { ...sum, breakdown: { tokenUsd: tokenMicros / 1e6, searchUsd: searchMicros / 1e6,
    searches, otherUsd: otherMicros / 1e6 } };
}

/** The share is of the balance that was entered last. A top-up is a new entry. */
export function remaining(totalUsd: number, spentUsd: number): { leftUsd: number; leftPercent: number } {
  const leftUsd = Math.max(0, totalUsd - spentUsd);
  return { leftUsd, leftPercent: totalUsd > 0 ? Math.min(100, Math.floor(100 * leftUsd / totalUsd)) : 0 };
}

let asked: { at: number; key: string; answer: Promise<{ limit: number; left: number } | undefined> } | undefined;
/** The own spending cap of the key. OpenRouter shows the balance of the account only to a management key. */
async function openRouterCap(): Promise<{ limit: number; left: number } | undefined> {
  const key = process.env.OPENROUTER_API_KEY?.trim();
  if (!key) return undefined;
  if (!asked || asked.key !== key || Date.now() - asked.at > 5 * 60_000) asked = { at: Date.now(), key, answer: askOpenRouter(key) };
  return asked.answer;
}
async function askOpenRouter(key: string): Promise<{ limit: number; left: number } | undefined> {
  try {
    const res = await fetch("https://openrouter.ai/api/v1/key", { headers: { Authorization: `Bearer ${key}` }, redirect: "error", signal: AbortSignal.timeout(6000) });
    if (!res.ok) return undefined;
    const { data } = await res.json() as { data?: { limit?: unknown; limit_remaining?: unknown } };
    if (typeof data?.limit === "number" && data.limit > 0 && typeof data.limit_remaining === "number") return { limit: data.limit, left: data.limit_remaining };
  } catch (err) { logger.warn({ err: err instanceof Error ? err.name : "?" }, "OpenRouter limit not readable"); }
  return undefined;
}

async function credits(rates: RateOverrides): Promise<Credit[]> {
  const connected = aiCredentialsOverview().zugaenge.filter(z => z.verbunden && isCreditAccount(z.id));
  const { rows } = await pool.query<{ id: number; usd: number; at: Date }>("SELECT id, usd, bestaetigt_at AS at FROM lukas_openai_guthaben");
  return Promise.all(connected.map(async (z): Promise<Credit> => {
    const id = z.id as CreditAccount, entered = rows.find(r => r.id === ROW[id]);
    const cap = id === "openrouter" ? await openRouterCap() : undefined;
    if (cap) return { id, name: z.name, ...remaining(cap.limit, cap.limit - cap.left), totalUsd: cap.limit, spentUsd: cap.limit - cap.left, basis: "provider", asOf: new Date().toISOString() };
    if (!entered) return { id, name: z.name, leftUsd: null, leftPercent: null, totalUsd: null, spentUsd: null, basis: null, asOf: null };
    const calls = await pool.query<Call>(`SELECT ${COLUMNS} FROM lukas_verbrauch_aufrufe WHERE provider=$1 AND gestartet_at >= $2`, [PROVIDER[id], entered.at]);
    const spentUsd = addUp(calls.rows, rates).usd;
    return { id, name: z.name, ...remaining(entered.usd, spentUsd), totalUsd: entered.usd, spentUsd, basis: "entered", asOf: entered.at.toISOString() };
  }));
}

/** Work that is still going on. A restart ends it without a note, so older entries do not count. */
async function running(rates: RateOverrides) {
  const { rows: jobs } = await pool.query<{ id: string; source: string; conversation: number | null; started: Date }>(
    `SELECT id, quelle AS source, conversation_id AS conversation, gestartet_at AS started FROM lukas_verbrauch_auftraege
      WHERE parent_id IS NULL AND beendet_at IS NULL AND status='laeuft' AND gestartet_at >= $1 ORDER BY gestartet_at DESC LIMIT 5`,
    [new Date(Date.now() - process.uptime() * 1000)]);
  if (!jobs.length) return [];
  const { rows: calls } = await pool.query<Call & { root: string }>(
    `SELECT root_id AS root, ${COLUMNS} FROM lukas_verbrauch_aufrufe WHERE root_id = ANY($1) ORDER BY gestartet_at`, [jobs.map(j => j.id)]);
  return jobs.map(job => {
    const own = calls.filter(c => c.root === job.id);
    return { id: job.id, source: job.source, conversationId: job.conversation, startedAt: job.started.toISOString(),
      model: own.at(-1)?.model ?? null, outputTokens: own.reduce((n, c) => n + (c.output ?? 0), 0), usd: addUp(own, rates).usd };
  });
}

/** `since` is midnight where the person is. The server does not know their time zone. */
export async function usageCard(since: Date) {
  await drainUsageWrites();
  const { rates } = await workBudget();
  const [accounts, calls, now] = await Promise.all([
    credits(rates),
    pool.query<Call>(`SELECT ${COLUMNS} FROM lukas_verbrauch_aufrufe WHERE gestartet_at >= $1`, [since]),
    running(rates),
  ]);
  const { input, cached, ...today } = addUp(calls.rows, rates);
  return {
    now: new Date().toISOString(),
    /** Session and weekly limits exist only with a subscription. An own server has no such limits. */
    plan: null,
    credits: accounts,
    today: { ...today, since: since.toISOString(), cachedPercent: input ? Math.round(100 * cached / input) : null },
    running: now,
  };
}

/** The time may lie a day back at most, so nobody can ask for years. */
export function startOfDay(value: unknown, now = new Date()): Date | undefined {
  if (value === undefined) return new Date(now.toISOString().slice(0, 10) + "T00:00:00Z");
  const day = typeof value === "string" && value.length <= 40 ? new Date(value) : undefined;
  const age = day ? now.getTime() - day.getTime() : NaN;
  return age >= -60_000 && age <= 26 * 3_600_000 ? day : undefined;
}

export async function enterCredit(id: CreditAccount, usd: number): Promise<void> {
  await pool.query(
    `INSERT INTO lukas_openai_guthaben(id, usd, organisation, bestaetigt_at) VALUES ($1,$2,$3,now())
     ON CONFLICT (id) DO UPDATE SET usd=$2, bestaetigt_at=now()`, [ROW[id], usd, id]);
}

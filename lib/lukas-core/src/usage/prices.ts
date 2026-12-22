// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { normalizedPrice, type TokenBuckets } from "./reconcile.ts";

/**
 * Published list prices for the monthly work budget. They answer "how much of
 * the budget is left", never "what does the invoice say". Update the date
 * together with the numbers. An unknown model uses the most expensive listed
 * rate, so a missing row stops work early and never spends more than allowed.
 *
 * Sources: developers.openai.com/api/docs/pricing,
 * platform.claude.com/docs/en/about-claude/pricing,
 * ai.google.dev/gemini-api/docs/pricing. Standard tier, text tokens.
 */
export const PRICES_CHECKED = "2026-12-22";

/** Micro-USD per million tokens. */
export type Rate = {
  fresh: number;
  read: number;
  write: number;
  output: number;
  /** Requests above this many input tokens use the multiplied rates throughout. */
  long?: { above: number; input: number; output: number };
};
export type RateBasis = "operator" | "catalog" | "list" | "fallback";
export type RateOverrides = Record<string, { input: number; output: number }>;

const usd = (fresh: number, read: number, write: number, output: number, long?: Rate["long"]): Rate => {
  const micros = (value: number) => Math.round(value * 1_000_000);
  return { fresh: micros(fresh), read: micros(read), write: micros(write), output: micros(output), ...(long ? { long } : {}) };
};
const openaiLong = { above: 272_000, input: 2, output: 1.5 };

const LIST: Record<string, Rate> = {
  "openai:gpt-6-luna": usd(0.1, 0.01, 0.125, 0.5, openaiLong),
  "openai:gpt-6-sol": usd(2, 0.2, 2.5, 10, openaiLong),
  "openai:gpt-6-astra": usd(10, 1, 12.5, 50, openaiLong),
  "openai:gpt-6.1-sol": usd(2, 0.1, 2.5, 10, openaiLong),
  "openai:gpt-6.1-terra": usd(1, 0.05, 1.25, 5, openaiLong),
  "openai:gpt-6.2-sol": usd(2, 0.1, 2.5, 10, openaiLong),
  "openai:gpt-6.2-astra": usd(8, 0.4, 10, 40, openaiLong),
  "openai:gpt-6.3-astra": usd(8, 0.4, 10, 40, openaiLong),
  "openai:gpt-5.6-luna": usd(0.2, 0.02, 0.25, 1.2, openaiLong),
  "openai:gpt-5.6-terra": usd(2, 0.2, 2.5, 12, openaiLong),
  "openai:gpt-5.6-sol": usd(5, 0.5, 6.25, 30, openaiLong),
  "openai:gpt-5.5": usd(5, 0.5, 5, 30, openaiLong),
  "openai:gpt-5.4": usd(2.5, 0.25, 2.5, 15, openaiLong),
  "openai:gpt-5.4-mini": usd(0.75, 0.075, 0.75, 4.5),
  "openai:gpt-5.4-nano": usd(0.2, 0.02, 0.2, 1.25),
  "openai:gpt-5.2": usd(1.75, 0.175, 1.75, 14),
  "openai:gpt-5.1": usd(1.25, 0.125, 1.25, 10),
  "openai:gpt-4.1": usd(2, 0.5, 2, 8),
  "openai:gpt-4.1-mini": usd(0.4, 0.1, 0.4, 1.6),
  "openai:gpt-4o": usd(2.5, 1.25, 2.5, 10),
  "openai:gpt-4o-mini": usd(0.15, 0.075, 0.15, 0.6),
  "anthropic:claude-fable-5-2": usd(8, 0.2, 10, 40),
  "anthropic:claude-fable-5-1": usd(10, 0.25, 12.5, 50),
  "anthropic:claude-fable-5": usd(10, 1, 12.5, 50),
  "anthropic:claude-opus-5-6": usd(4, 0.2, 5, 20),
  "anthropic:claude-opus-5-5": usd(4, 0.2, 5, 20),
  "anthropic:claude-opus-5": usd(5, 0.5, 6.25, 25),
  "anthropic:claude-opus-4-8": usd(5, 0.5, 6.25, 25),
  "anthropic:claude-opus-4-7": usd(5, 0.5, 6.25, 25),
  "anthropic:claude-opus-4-6": usd(5, 0.5, 6.25, 25),
  "anthropic:claude-opus-4-5": usd(5, 0.5, 6.25, 25),
  "anthropic:claude-sonnet-5-6": usd(2, 0.1, 2.5, 10),
  "anthropic:claude-sonnet-5-5": usd(2, 0.1, 2.5, 10),
  "anthropic:claude-sonnet-5": usd(2, 0.2, 2.5, 10),
  "anthropic:claude-sonnet-4-6": usd(3, 0.3, 3.75, 15),
  "anthropic:claude-haiku-5-5": usd(0.1, 0.01, 0.125, 0.5, { above: 100_000, input: 5, output: 5 }),
  "anthropic:claude-haiku-4-5": usd(1, 0.1, 1.25, 5),
  "google:gemini-4-carbon": usd(4, 0.2, 5, 20),
  "google:gemini-4-neon": usd(3, 0.15, 3.75, 15),
  "google:gemini-4-hydrogen": usd(1.5, 0.075, 1.875, 7.5),
  // The introductory rate ends on 31 December 2026. Count the regular one.
  "google:gemini-3.8-flash": usd(1.5, 0.15, 1.875, 7.5),
  "google:gemini-3.6-flash": usd(1.5, 0.15, 1.875, 7.5),
};
const FALLBACK = LIST["openai:gpt-6-astra"];

// Rates published by a connected catalogue, such as OpenRouter. They live in
// memory only and are refreshed together with the model list.
let catalogRates = new Map<string, Rate>();
export function setCatalogRates(rates: Iterable<[string, Rate]>): void {
  catalogRates = new Map(rates);
}

/** Read a catalogue price in USD per token. Never accept a negative or partial entry. */
export function catalogRate(pricing: unknown): Rate | undefined {
  if (!pricing || typeof pricing !== "object") return;
  const p = pricing as Record<string, unknown>;
  const micros = (value: unknown) => {
    if (typeof value !== "string" && typeof value !== "number") return;
    if (value === "") return;
    const n = Math.round(Number(value) * 1e12);
    return Number.isSafeInteger(n) && n >= 0 ? n : undefined;
  };
  const fresh = micros(p.prompt), output = micros(p.completion);
  if (fresh === undefined || output === undefined) return;
  return { fresh, output, read: micros(p.input_cache_read) ?? fresh, write: Math.max(fresh, micros(p.input_cache_write) ?? fresh) };
}

const undated = (model: string) => model.replace(/-(?:\d{8}|\d{4}-\d{2}-\d{2})$/, "");

export function rateFor(route: { provider: string; model: string }, overrides: RateOverrides = {}): { rate: Rate; basis: RateBasis } {
  const key = route.provider + ":" + route.model;
  const own = Object.hasOwn(overrides, key) ? overrides[key] : undefined;
  if (own) return { rate: { fresh: own.input, read: own.input, write: own.input, output: own.output }, basis: "operator" };
  const published = catalogRates.get(key);
  if (published) return { rate: published, basis: "catalog" };
  const id = route.provider + ":" + undated(route.model);
  if (Object.hasOwn(LIST, id)) return { rate: LIST[id], basis: "list" };
  return { rate: FALLBACK, basis: "fallback" };
}

/** Charge for measured tokens. Unknown cache buckets are already part of the fresh input. */
export function priceOf(tokens: TokenBuckets, rate: Rate): number | null {
  const known = { fresh: tokens.fresh, output: tokens.output, read: tokens.read ?? 0, write: tokens.write ?? 0 };
  if (known.fresh === null || known.output === null) return null;
  const long = rate.long && known.fresh + known.read + known.write > rate.long.above ? rate.long : undefined;
  return normalizedPrice(known, {
    fresh: Math.round(rate.fresh * (long?.input ?? 1)),
    read: Math.round(rate.read * (long?.input ?? 1)),
    write: Math.round(rate.write * (long?.input ?? 1)),
    output: Math.round(rate.output * (long?.output ?? 1)),
  });
}

/** Highest plausible charge before sending: no cache discount and the full output allowance. */
export function upperBound(inputTokens: number, outputTokens: number, rate: Rate): number | null {
  const dearest = { ...rate, fresh: Math.max(rate.fresh, rate.write) };
  return priceOf({ fresh: inputTokens, read: 0, write: 0, output: outputTokens }, dearest);
}

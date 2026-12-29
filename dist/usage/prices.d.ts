import { type TokenBuckets } from "./reconcile.js";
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
export declare const PRICES_CHECKED = "2026-12-22";
/** Micro-USD per million tokens. */
export type Rate = {
    fresh: number;
    read: number;
    write: number;
    output: number;
    /** Requests above this many input tokens use the multiplied rates throughout. */
    long?: {
        above: number;
        input: number;
        output: number;
    };
};
export type RateBasis = "operator" | "catalog" | "list" | "fallback";
export type RateOverrides = Record<string, {
    input: number;
    output: number;
}>;
export declare function setCatalogRates(rates: Iterable<[string, Rate]>): void;
/** Read a catalogue price in USD per token. Never accept a negative or partial entry. */
export declare function catalogRate(pricing: unknown): Rate | undefined;
export declare function rateFor(route: {
    provider: string;
    model: string;
}, overrides?: RateOverrides): {
    rate: Rate;
    basis: RateBasis;
};
/** Charge for measured tokens. Unknown cache buckets are already part of the fresh input. */
export declare function priceOf(tokens: TokenBuckets, rate: Rate): number | null;
/** Highest plausible charge before sending: no cache discount and the full output allowance. */
export declare function upperBound(inputTokens: number, outputTokens: number, rate: Rate): number | null;

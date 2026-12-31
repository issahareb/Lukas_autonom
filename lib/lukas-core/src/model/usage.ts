// SPDX-License-Identifier: Apache-2.0

export type TokenReceipt = { eingabe: number; ausgabe: number; cacheLesen: number | null; cacheSchreiben: number | null };

/** Some compatible providers include reasoning only in the total. Apply the
 * budget's conservative attribution once, without changing the raw receipt. */
export function withHiddenOutput(usage: TokenReceipt, total: unknown): TokenReceipt {
  if (typeof total !== "number" || !Number.isSafeInteger(total) || total < 0) return usage;
  const output = total - usage.eingabe - (usage.cacheLesen ?? 0) - (usage.cacheSchreiben ?? 0);
  return output > usage.ausgabe ? { ...usage, ausgabe: output } : usage;
}

/** Native Converse and Anthropic report cache buckets beside fresh input.
 * OpenAI and LiteLLM include them in the prompt total, even if LiteLLM
 * also emits Anthropic aliases. Never add those aliases twice. */
export function normalizeUsage(usage: any) {
  if (!usage || typeof usage !== "object") return;
  const valid = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
  const prompt = usage.prompt_tokens ?? usage.input_tokens ?? usage.inputTokens;
  const output = usage.completion_tokens ?? usage.output_tokens ?? usage.outputTokens;
  if (!valid(prompt) || !valid(output)) return;
  const chat = usage.prompt_tokens_details;
  const responses = usage.input_tokens_details;
  if ([chat, responses].some(value => value != null &&
      (typeof value !== "object" || Array.isArray(value)))) return;
  // Providers sometimes emit multiple spellings. A conflict is not a measured zero.
  const bucket = (...values: unknown[]): number | null => {
    const known = values.filter(v => v != null);
    if (!known.length) return null;
    const first = known[0];
    return valid(first) && known.every(v => v === first) ? first : NaN;
  };
  const read = bucket(chat?.cached_tokens, responses?.cached_tokens, usage.cache_read_input_tokens,
    usage.cacheReadInputTokens, usage.cacheReadInputTokenCount);
  const write = bucket(chat?.cache_creation_tokens, chat?.cache_write_tokens,
    responses?.cache_creation_tokens, responses?.cache_write_tokens,
    usage.cache_creation_input_tokens, usage.cache_write_input_tokens, usage.cacheWriteInputTokens, usage.cacheWriteInputTokenCount);
  if ((read !== null && !valid(read)) || (write !== null && !valid(write))) return;
  const included = usage.prompt_tokens != null || usage.input_tokens_details != null;
  const cached = (read ?? 0) + (write ?? 0);
  const total = included ? prompt : prompt + cached;
  if (!valid(total) || cached > total) return;
  const receipt = { eingabe: total - cached, ausgabe: output, cacheLesen: read, cacheSchreiben: write };
  return { total, receipt: withHiddenOutput(receipt, usage.total_tokens) };
}

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { callLukasModel } from "../../../../lib/lukas-core/src/model/model-client";
import { chosenRoute, directRoute, providerAvailable, type ModelRoute } from "../../../../lib/lukas-core/src/model/model-router";
import { libWebSearchMessages as localizedCopy } from "../locales/de";
import { logger } from "./logger";
import type { ProviderWay } from "./web-search";

const off = () => /^(?:0|off|no|false)$/i.test(process.env.LUKAS_PROVIDER_SEARCH?.trim() ?? "")
  // A hard spending account only counts tokens and could not hold the fee.
  || process.env.LUKAS_SPEND_ACCOUNT !== undefined;
const line = (value: string) => value.replace(/\s+/g, " ").trim();

/** Who can search with a key that is connected anyway. */
function searchers(): Array<{ name: ProviderWay["name"]; route: ModelRoute }> {
  const found: ReturnType<typeof searchers> = [];
  const fast = directRoute("fast"), general = directRoute("general");
  if (providerAvailable("openai") && process.env.AI_INTEGRATIONS_OPENAI_API_KEY?.trim()) {
    const route = [fast, general].find(r => r.provider === "openai");
    if (route) found.push({ name: "openai", route });
  }
  if (providerAvailable("anthropic")) found.push({ name: "claude", route: fast.provider === "anthropic" ? fast : chosenRoute("anthropic:claude-haiku-5-5", "fast") });
  return found;
}

/**
 * The search OpenAI and Anthropic offer with the key Lukas thinks with anyway. Search pages turn away
 * browsers in a data centre, this does not. About one US cent per search, booked like every other call.
 */
export const providerWays = (ask: typeof callLukasModel): ProviderWay[] => off() ? [] : searchers().map(({ name, route }) => ({
  name,
  async search(query, { kind, age, place, signal }) {
    const limit = AbortSignal.timeout(Number(process.env.LUKAS_PROVIDER_SEARCH_MS ?? 40000));
    try {
      const found = await ask({
        route, webSearch: true, maxTokens: 6000, fixedEffort: "low", signal: signal ? AbortSignal.any([signal, limit]) : limit,
        messages: [
          { role: "system", content: localizedCopy.webSearchProviderInstruction(new Date().toISOString().slice(0, 10)) },
          { role: "user", content: [query, kind === "general" ? "" : `kind=${kind}`, age ? `not older than one ${age}` : "", place.country ? `country=${place.country}` : ""].filter(Boolean).join("\n") },
        ],
      });
      return { summary: found.content.trim(), results: (found.webSources ?? []).slice(0, 12).map(s => ({ title: line(s.title), url: s.url, snippet: line(s.quote ?? "") })) };
    } catch (err) {
      signal?.throwIfAborted();
      const { name: reason = "", message = "", headers } = err as Error & { headers?: Headers };
      const status = (err as { status?: number }).status ?? (Number(/^Anthropic (\d{3}):/.exec(message)?.[1]) || undefined);
      logger.warn({ provider: name, status, reason }, "Provider web search failed, trying the next way");
      // Sent, but no answer: it may be billed already.
      const unsure = !status && (limit.aborted || /Connection|Timeout|Abort|^TypeError$/.test(reason));
      throw Object.assign(Error("Provider web search failed"), { status, unsure, retryAfter: headers?.get?.("retry-after") ?? undefined });
    }
  },
}));

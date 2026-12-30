// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { callLukasModel } from "@workspace/lukas-core/model/model-client";
import { directRoute, providerAvailable } from "@workspace/lukas-core/model/model-router";
import { libWebSearchMessages as localizedCopy } from "../locales/de";
import { logger } from "./logger";
import type { ProviderSearch } from "./web-search";

const off = () => /^(?:0|off|no|false)$/i.test(process.env.LUKAS_PROVIDER_SEARCH?.trim() ?? "")
  // A hard spending account only counts tokens and could not hold the fee.
  || process.env.LUKAS_SPEND_ACCOUNT !== undefined;
const line = (value: string) => value.replace(/\s+/g, " ").trim();

/**
 * The search OpenAI offers with the key Lukas thinks with anyway. Search pages turn away browsers in a
 * data centre, this does not. About one US cent per search, booked like every other call.
 */
export const providerSearch: ProviderSearch = async (query, signal) => {
  if (off() || !providerAvailable("openai")) return;
  const fast = directRoute("fast"), route = fast.provider === "openai" ? fast : directRoute("general");
  if (route.provider !== "openai") return;
  const limit = AbortSignal.timeout(Number(process.env.LUKAS_PROVIDER_SEARCH_MS ?? 40000));
  try {
    const found = await callLukasModel({
      route, webSearch: true, maxTokens: 6000, fixedEffort: "low", signal: signal ? AbortSignal.any([signal, limit]) : limit,
      messages: [
        { role: "system", content: localizedCopy.webSearchProviderInstruction(new Date().toISOString().slice(0, 10)) },
        { role: "user", content: query },
      ],
    });
    if (!found.webSources?.length) return;
    return { summary: found.content.trim(), results: found.webSources.slice(0, 12).map(s => ({ title: line(s.title), url: s.url, snippet: line(s.quote ?? "") })) };
  } catch (err) {
    signal?.throwIfAborted();
    logger.warn({ status: (err as { status?: unknown })?.status, reason: (err as Error)?.name }, "Provider web search failed, trying the free ways");
    return;
  }
};

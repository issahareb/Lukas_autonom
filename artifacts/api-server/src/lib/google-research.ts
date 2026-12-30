// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * "Research with Google": one question that a person releases, answered by Gemini with Google Search.
 *
 * GOOGLE'S TERMS DECIDE THE SHAPE (https://aistudio.google.com/docs/terms): the answer goes only to the
 * person who asked, together with Google's search suggestions, and is neither kept nor analysed nor
 * given to another model. So this is no tool of Lukas. It has a route of its own, and nothing here
 * writes the question or the answer anywhere: no conversation, no memory, no log.
 *
 * MONEY: Google decides how many searches one answer needs and offers no upper limit. What cannot be
 * limited must not run under a hard spending account, so there it stays off. Nothing is sent twice.
 */
import { inferenceMode } from "@workspace/lukas-core/model/inference-mode";
import { recordUsage } from "./ai/model-client";
import { emergencyStopActive } from "./emergency-stop-state";
import { logger } from "./logger";

const key = () => (process.env.GEMINI_API_KEY ?? process.env.GOOGLE_GENERATIVE_AI_API_KEY ?? process.env.GOOGLE_API_KEY)?.trim();
const model = () => process.env.LUKAS_GOOGLE_GROUNDING_MODEL?.trim() || "gemini-3.5-flash-lite";

/** What this installation allows. With local or restricted models the operator wants nothing to go out. */
export function googleRights(): { open: boolean; research: boolean } {
  const mode = inferenceMode();
  return {
    open: mode === "global" || mode === "europe",
    research: mode === "global" && /^(?:1|true|on|yes)$/i.test(process.env.LUKAS_GOOGLE_GROUNDING_ENABLED?.trim() ?? "")
      && !!key() && process.env.LUKAS_SPEND_ACCOUNT === undefined && process.env.LUKAS_ROUTE_POLICY === undefined,
  };
}

export type GoogleAnswer = {
  text: string;
  sources: { title: string; url: string }[];
  /** Google's own piece of a page. It is shown unchanged, in a frame of its own. */
  suggestions: string;
  /** Google really searched and names where it found this. Otherwise it is only what the model knows. */
  searched: boolean;
};
export class GoogleResearchError extends Error {
  constructor(readonly kind: "off" | "stopped" | "busy" | "refused" | "unclear") { super(kind); }
}

export async function googleResearch(question: string, language: string, signal: AbortSignal): Promise<GoogleAnswer> {
  if (!googleRights().research) throw new GoogleResearchError("off");
  if (emergencyStopActive()) throw new GoogleResearchError("stopped");
  const used = model();
  let response: Response;
  let data: any;
  try {
    response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(used)}:generateContent`, {
      method: "POST", redirect: "error", signal,
      headers: { "content-type": "application/json", "x-goog-api-key": key()! },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: `${question}\n\n(${language === "en" ? "Answer in English." : "Antworte auf Deutsch."})` }] }],
        tools: [{ google_search: {} }],
        generationConfig: { maxOutputTokens: 4000 },
      }),
    });
    data = response.ok ? await response.json() : undefined;
  } catch {
    // Sent, but no answer: Google may bill it. The books get a gap, not a zero.
    recordUsage(used, undefined, "google", "chat");
    throw new GoogleResearchError("unclear");
  }
  if (!response.ok) {
    logger.warn({ status: response.status }, "Google research refused");
    throw new GoogleResearchError(response.status === 429 ? "busy" : response.status < 500 ? "refused" : "unclear");
  }
  // The tokens are booked like every other call. The fee for the searches is only on Google's bill: the
  // answer names the queries, but Google says that this is not the number it charges for.
  const usage = data?.usageMetadata;
  recordUsage(used, usage && { prompt_tokens: usage.promptTokenCount, completion_tokens: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0) }, "google", "chat");

  const candidate = data?.candidates?.[0], grounding = candidate?.groundingMetadata;
  const text = (candidate?.content?.parts ?? []).filter((part: any) => typeof part?.text === "string" && !part.thought).map((part: any) => part.text).join("").trim();
  if (!text) throw new GoogleResearchError("refused");
  const sources = (grounding?.groundingChunks ?? []).flatMap(({ web }: any) => typeof web?.uri === "string" && /^https:\/\//.test(web.uri)
    ? [{ title: String(web.title || new URL(web.uri).hostname).slice(0, 200), url: web.uri }] : []);
  const suggestions = String(grounding?.searchEntryPoint?.renderedContent ?? "");
  return { text, sources, suggestions, searched: !!grounding?.webSearchQueries?.length && sources.length > 0 };
}

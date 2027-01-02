// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import { modelModelClientMessages as localizedCopy } from "../locales/de.ts";
import { localMessage, recordContinuation } from "./continuation";
import { containsMedia, mediaForRoute, MediaError, onlyTextModel, isUnsupportedMediaError } from "./media";
import { filterCall } from "../prompt-filter";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { traceTurn } from "./turn-replay.ts";
import { acceptsRoutine } from "./routine-routing.ts";
import { normalizeUsage } from "./usage";
import { usageReceipt } from "../usage/methodology";
import { setTimeout as delay } from "node:timers/promises";
import { observeRequestFrame, recordHttpStatus, recordProviderReceipt, hasCallMeasurement, bookSingleReceipt, recordCallUsage, recordToolSchema, measureModelCall, hasActiveJob, withUsageJob } from "../usage/job";
import type OpenAI from "openai";
import { openai } from "@workspace/integrations-openai-ai";
import { stoppableFetch } from "@workspace/integrations-openai-ai/fetch";
import { logger } from "../logger";
import { trackUsageWrite, type UsageSource } from "../usage/source";
import { fitContextWithStats, moveDynamicContextAfterHistory } from "./context-window";
import type { ContextSetting } from "./context-tier";
import type { ModelRoute } from "./model-router";
import { currentActivity, type ModelPurpose } from "./model-activity";
import { isOpenRouterApi, fallbackRoutes, localApiKey, localBaseUrl, providerAvailable } from "./model-router";
import { fastServerFailed, fastServerKey, fastServerPatience, fastServerWorked } from "./fast-servers";
import { prefixChange, withLaterEffort, withLaterTools, withoutLaterEffort, withoutLaterTools } from "./request-prefix";
import { COMPACTION_BATCH, compactToolResults, handoffCandidates, immediateCompactChars } from "./compact";
import { messageTextChars } from "./context-facts.ts";
import { jobStorage, restrictedView } from "./result-store.ts";
import { CACHE_SEPARATOR, withoutSeparator, systemBlocks } from "./cache-marker";
import { WritePolicy } from "./cache-write-policy.ts";
import { supportsCacheBoundaries, withCacheBoundaries, withoutCacheBoundaries } from "./openai-cache";
import { checkRoute } from "./route-policy";
import { effortForTask, fitEffort, reasoningLevels, type Effort } from "./reasoning";
import { reserveModelAttempt } from "../usage/reservation";
import { assertSpendingPolicy, usesWorkBudget, WorkBudgetDenied } from "../usage/spend-policy";
import { estimateTokens, reserveWork, type WorkCharge } from "../usage/work-budget.ts";
import type { HoldReceipt } from "../usage/hold-receipt.ts";
import { priceOf, rateFor } from "../usage/prices.ts";
import { requestIdFrom, safeRequestId } from "../usage/reconcile.ts";
import { missingUsageHook, dailyBudgetHooks } from "../hooks";
import { readAnthropicStream, readChatStream, safe, withoutThinking, type OnDelta } from "./stream";

export type LukasToolCall = {
  id: string;
  name: string;
  arguments: string;
};

/** `quote`: the part of the answer that rests on this page. */
export type WebSource = { url: string; title: string; quote?: string };

export type LukasModelResult = {
  content: string;
  toolCalls: LukasToolCall[];
  finishReason: string | null;
  route: ModelRoute;
  /*
   * So far, it's only been in the overall statistics — but it doesn't know which train is behind it.
   * For a budget PRO TRAG, the work loop has to see it.
   */
  usage?: { rein: number; raus: number; cacheRead?: number; cacheWrite?: number; measured?: boolean };
  /*
   * The thinking path of a reasoning model (OpenRouter: reasoning_details) puts it back into the
   * process with the answer, lets the model think ahead in the next round instead of starting over.
   * Without him, DeepSeek generated around five times as many think tokens in the SWE benchmark as
   * agents who keep it.
   */
  reasoningDetails?: unknown[];
  /** Cost of this call reported by the provider in USD (OpenRouter usage.cost). */
  kostenUsd?: number;
  /** The hard window boundary has omitted old messages for this call. */
  kontextVoll?: boolean;
  /** Tool images explicitly marked as unavailable in this request. */
  ausgelasseneWerkzeugbilder?: number;
  /** A successful request still carried an image after context compaction. */
  sentImage?: true;
  /** Pages the provider's web search read or cited (CallInput.webSearch), cited ones first. */
  webSources?: WebSource[];
};

type CallInput = {
  purpose?: ModelPurpose;
  selectionReason?: "raised" | "premium" | "budget";
  onHealth?: (route: ModelRoute, ok: boolean, elapsed: number) => void;
  /** Optional cloud admission for each actual route, including fallback and retry. */
  beforeAttempt?: (route: ModelRoute, inputTokens:number, outputTokens:number, attemptId:string) => Promise<void>;
  /** Tool-free media observation. Never retry or move a recording to a fallback provider. */
  videoReview?: "audio" | "frames";
  /** Optional operator-approved ceiling. A scoped call has exactly one route and no automatic retries. */
  attemptLimit?: import("../usage/reservation").AttemptLimit;
  /** Set by callLukasModel once the monthly work budget holds the price of this request. */
  workCharge?: WorkCharge;
  /*
   * Own provider lock (Enterprise: per customer) Then strictly only this provider, no fallback, no
   * storage with the provider (store: false).
   */
  providerKey?: string;
  /** Strict separation of providers, especially for on-premises customers. */
  allowFallback?: boolean;
  /** Set by callLukasModel: another model stands ready, so an own server has to answer in time. */
  hurry?: boolean;
  dataCategory?: "enterprise" | "enterprise-review" | "reflexion";
  quelle?: UsageSource;
  route: ModelRoute;
  messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[];
  tools?: OpenAI.Chat.Completions.ChatCompletionTool[];
  /**
   * Tools the model must NOT call in this request. They only keep the beginning of the request
   * identical to the round before, so that it is read from the cache (GPT-5.6 and later; other
   * models never receive them). Never set together with `tools`.
   */
  idleTools?: OpenAI.Chat.Completions.ChatCompletionTool[];
  /**
   * Names of the tools every conversation of this channel has. They stand in front of the
   * instructions, the others behind them, so that all conversations read the same beginning from the
   * cache (GPT-5.6 and later).
   */
  sharedTools?: readonly string[];
  maxTokens?: number;
  /*
   * Directs similar requests to the same machine so that the cache can reach at all. per
   * conversation, not per call: the rounds of ONE turn share the prefix.
   */
  cacheKey?: string;
  /** The last message is a text of whole lines to which only new lines are added from call to call. */
  growingText?: boolean;
  /** Final synthesis with quoted evidence, not durable user history. */
  terminalEvidence?: boolean;
  /** Completed reads preceding a model transition in this particular turn. */
  handoffReads?: ReadonlySet<string>;
  handoffForRoute?: (candidate: ModelRoute, eligible:ReadonlySet<string>) => ReadonlySet<string> | undefined;
  /**
   * Let the provider search the web for this request. Replaces `tools`, OpenAI and Anthropic routes
   * only. Every search costs a fee on top of the tokens; it is booked with the call.
   */
  webSearch?: boolean;
  /** Cancels a disconnected voice session or an expired delegation. */
  signal?: AbortSignal;
  /**
   * Raises the depth of thought (never) — e.g. after repeatedly failed laps. xhigh only knows
   * OpenRouter (benchmark protocol); the OpenAI path remains at its highest level "high".
   */
  effort?: "low" | "medium" | "high" | "xhigh";
  /** Level a person chose in the chat. It is sent as chosen, or as the closest one the model has. */
  fixedEffort?: Effort;
  /** Chat on automatic: choose the level by task on every provider that offers levels. */
  adaptiveEffort?: boolean;
  /**
   * Context-level.ts: larger window and less tailoring of old tool outputs.
   */
  kontext?: Pick<ContextSetting, "faktor" | "geschont" | "abZeichen">;
  /**
   * Reading token by token (chat): Answer text and, where the provider delivers it, the way of
   * thinking. Without onDelta, the single call (stream.ts) remains.
   */
  onDelta?: OnDelta;
};

function modelRequestSignal(input: CallInput, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return input.signal ? AbortSignal.any([input.signal, timeout]) : timeout;
}

function anthropicKey(): string {
  const key = process.env.ANTHROPIC_API_KEY?.trim();
  if (!key) throw new Error(localizedCopy.anthropicKeyAnthropicApiKeyNotSet);
  return key;
}

function googleKey(): string {
  const key =
    process.env.GEMINI_API_KEY?.trim() ||
    process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim() ||
    process.env.GOOGLE_API_KEY?.trim();
  if (!key) throw new Error("GEMINI_API_KEY/GOOGLE_GENERATIVE_AI_API_KEY ist nicht gesetzt");
  return key;
}

function asText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part: any) => (part?.type === "text" ? String(part.text ?? "") : ""))
    .filter(Boolean)
    .join("\n");
}

function dataUrl(value: string): { mediaType: string; data: string } | null {
  const match = /^data:([^;,]+);base64,(.+)$/s.exec(value);
  if (!match) return null;
  return { mediaType: match[1], data: match[2] };
}

function toAnthropicUserContent(content: unknown): any[] {
  if (typeof content === "string") return [{ type: "text", text: content }];
  if (!Array.isArray(content)) return [{ type: "text", text: String(content ?? "") }];

  const blocks: any[] = [];
  for (const part of content as any[]) {
    if (part?.type === "text") {
      blocks.push({ type: "text", text: String(part.text ?? "") });
      continue;
    }
    if (part?.type === "image_url") {
      const parsed = dataUrl(String(part.image_url?.url ?? ""));
      if (parsed) {
        blocks.push({
          type: "image",
          source: { type: "base64", media_type: parsed.mediaType, data: parsed.data },
        });
      }
      continue;
    }
    if (part?.type === "file") {
      const parsed = dataUrl(String(part.file?.file_data ?? ""));
      if (parsed?.mediaType === "application/pdf") {
        blocks.push({
          type: "document",
          source: { type: "base64", media_type: "application/pdf", data: parsed.data },
          title: String(part.file?.filename ?? "document.pdf"),
        });
      } else {
        blocks.push({
          type: "text",
          text: localizedCopy.toAnthropicUserFilesCouldNotEmbeddedDirectly(`${String(part.file?.filename ?? "unbekannt")}`),
        });
      }
    }
  }
  return blocks.length > 0 ? blocks : [{ type: "text", text: "" }];
}

export function markLastMessage(messages: any[]): void {
  const last = messages.at(-1);
  if (!last || !Array.isArray(last.content)) return;
  for (let i = last.content.length - 1; i >= 0; i--) {
    const block = last.content[i];
    // Blank textbloecke rejects Anthropic — a brand on it would be a mistake.
    if (block?.type === "text" && !String(block.text ?? "").trim()) continue;
    if (block && typeof block === "object") { block.cache_control = { type: "ephemeral" }; return; }
  }
}

function toAnthropicMessages(
  messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[],
): { system: string; messages: any[] } {
  const systemParts: string[] = [];
  const out: any[] = [];
  for (const message of messages as any[]) {
    if (message.role === "system") {
      const text = asText(message.content);
      if (text) systemParts.push(text);
      continue;
    }

    if (message.role === "tool") {
      out.push({
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: String(message.tool_call_id ?? ""),
            content: typeof message.content === "string" ? message.content : JSON.stringify(message.content),
          },
        ],
      });
      continue;
    }

    if (message.role === "assistant") {
      const blocks: any[] = [];
      const text = asText(message.content);
      if (text) blocks.push({ type: "text", text });
      for (const tc of message.tool_calls ?? []) {
        if (tc.type !== "function") continue;
        let parsedInput: unknown = {};
        try {
          parsedInput = tc.function.arguments ? JSON.parse(tc.function.arguments) : {};
        } catch {
          parsedInput = { raw_arguments: tc.function.arguments ?? "" };
        }
        blocks.push({ type: "tool_use", id: tc.id, name: tc.function.name, input: parsedInput });
      }
      out.push({ role: "assistant", content: blocks.length ? blocks : [{ type: "text", text: "" }] });
      continue;
    }

    out.push({ role: "user", content: toAnthropicUserContent(message.content) });
  }

  return { system: systemParts.join("\n\n"), messages: out };
}

/*
 * OpenAI Function Tools accept only one object scheme at the root. Foreign MCP servers (including
 * Higgsfield) sometimes deliver oneOf/anyOf/allOf etc. directly at the top. Therefore, DIRECT
 * normalization is carried out again at the provider border, regardless of where the tool comes
 * from.
 */
function sanitizeOpenAIToolSchema(schema: unknown): Record<string, unknown> {
  const empty: Record<string, unknown> = { type: "object", properties: {} };
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) return empty;

  const source = schema as Record<string, unknown>;
  let base: Record<string, unknown> = { ...source };

  // If the actual object is in exactly one variant, we keep its fields instead of losing them when
  // removing oneOf/anyOf/allOf.
  for (const key of ["oneOf", "anyOf", "allOf"] as const) {
    const variants = source[key];
    if (Array.isArray(variants)) {
      const objectVariant = variants.find(
        (v) => v && typeof v === "object" && !Array.isArray(v) && (v as any).type === "object",
      );
      if (objectVariant) base = { ...base, ...(objectVariant as Record<string, unknown>) };
    }
  }

  for (const key of ["oneOf", "anyOf", "allOf", "not", "enum", "const"]) delete base[key];
  base.type = "object";
  if (!base.properties || typeof base.properties !== "object" || Array.isArray(base.properties)) {
    base.properties = {};
  }
  return base;
}

function toResponsesTools(tools: OpenAI.Chat.Completions.ChatCompletionTool[] | undefined): any[] {
  return (tools ?? [])
    .filter((tool: any) => tool?.type === "function" && tool.function?.name)
    .map((tool: any) => ({
      type: "function",
      name: String(tool.function.name),
      description: String(tool.function.description ?? ""),
      parameters: sanitizeOpenAIToolSchema(tool.function.parameters),
      // Many Lukas/MCP schemes have optional fields and are not formulated in the strict JSON scheme
      // subset. Validation is still done by the tool itself; it is important here that OpenAI
      // accepts the toolbox.
      strict: false,
    }));
}

function toResponsesContent(content: unknown): any {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return String(content ?? "");

  const out: any[] = [];
  for (const part of content as any[]) {
    if (part?.type === "text") {
      out.push({ type: "input_text", text: String(part.text ?? "") });
      continue;
    }
    if (part?.type === "image_url") {
      const url = String(part.image_url?.url ?? "");
      if (url) out.push({ type: "input_image", image_url: url, detail: part.image_url?.detail ?? "auto" });
      continue;
    }
    if (part?.type === "file") {
      const fileData = String(part.file?.file_data ?? "");
      if (fileData) {
        out.push({
          type: "input_file",
          file_data: fileData,
          filename: String(part.file?.filename ?? "document"),
        });
      }
    }
  }
  return out.length ? out : "";
}

function toResponsesInput(
  messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[],
  /*
   * Without tools in the call, no tool elements are allowed to go into history.The responses API
   * rejects function_call/function_call_output if no tools are defined in the same call — and a
   * rejected call here means no response. Second backup next to the filter in the voice renderer:
   * that a caller builds the same trap again, should not cost a response again.
   */
  withTools = true,
): any[] {
  const out: any[] = [];

  // Per request, AFTER permission filtering, compaction and windowing. Each
  // call still runs and retains its own id. Never reference an evicted result.
  const originals = new Map<string, number>();
  let ordinal = 0;

  for (const message of messages as any[]) {
    if (message.role === "user") { originals.clear(); ordinal = 0; }
    if (message.role === "tool") {
      if (!withTools) {
        // Responses rejects native function outputs without a tool schema.
        // Preserve the evidence as quoted data, outside privileged messages.
        out.push({
          role: "user",
          content: localizedCopy.toResponsesInputUncheckedToolDataNoInstructions +
            JSON.stringify({ call_id: message.tool_call_id, output: message.content }),
        });
        continue;
      }
      let output = typeof message.content === "string" ? message.content : JSON.stringify(message.content);
      ++ordinal;
      if (typeof message.content === "string" && output.length >= 1024 && !output.includes("[…gekürzt…]")) {
        const first = originals.get(output);
        if (first === undefined) originals.set(output, ordinal);
        else output = "[Identical tool output. Use the complete untrusted data from " +
          (ordinal - first) + " tool outputs earlier. This is a separate call.]";
      }
      out.push({
        type: "function_call_output",
        call_id: String(message.tool_call_id ?? ""),
        output,
      });
      continue;
    }

    if (message.role === "assistant") {
      const text = asText(message.content);
      if (text) out.push({ role: "assistant", content: text });
      for (const tc of withTools ? (message.tool_calls ?? []) : []) {
        if (tc?.type !== "function") continue;
        out.push({
          type: "function_call",
          call_id: String(tc.id ?? ""),
          name: String(tc.function?.name ?? ""),
          arguments: String(tc.function?.arguments ?? "{}"),
        });
      }
      continue;
    }

    if (message.role === "system" || message.role === "developer" || message.role === "user") {
      out.push({ role: message.role, content: toResponsesContent(message.content) });
      continue;
    }

    // Unknown chat roles do not silently lose.
    out.push({ role: "user", content: toResponsesContent(message.content) });
  }

  return out;
}

/*
 * In memory and deliberately, simple: it's about having a number at all. Who wants to know where the
 * credits go, see here which model how much is consumed – and that is the question that counts,
 * because between luna and sol lies a multiple.
 */
const usageValue = new Map<
  string,
  { aufrufe: number; rein: number; raus: number; ausCache: number; inCache: number }
>();

export function recordUsage(model: string, usage: any, provider = "unbekannt", sourceValue: UsageSource = "sonstige"): { rein: number; raus: number; cacheRead?: number; cacheWrite?: number; measured?: boolean } {
  const normalized = normalizeUsage(usage);
  const missing = missingUsageHook();
  const reportGap = () => {
    try { missing?.(provider); }
    catch { logger.warn("Missing usage notice could not be recorded"); }
  };
  if (!normalized) {
    reportGap();
    return { rein: 0, raus: 0, measured: false };
  }
  const { receipt, total } = normalized;
  const { eingabe: inputValue, ausgabe: outputValue, cacheLesen: cacheReadValue, cacheSchreiben: cacheWriteValue } = receipt;
  const entry = usageValue.get(model) ?? { aufrufe: 0, rein: 0, raus: 0, ausCache: 0, inCache: 0 };
  recordCallUsage(receipt);
  const receiptValue = usageReceipt(usage);
  recordProviderReceipt({ usage: receiptValue });
  if (!hasCallMeasurement()) bookSingleReceipt(model, provider, sourceValue, receipt, receiptValue);
  entry.aufrufe++;
  // Individual records retain nulls. Legacy sums include only observed buckets.
  entry.rein += inputValue;
  entry.raus += outputValue;
  entry.ausCache += cacheReadValue ?? 0;
  entry.inCache += cacheWriteValue ?? 0;
  usageValue.set(model, entry);

  logger.info(
    {
      model,
      rein: entry.rein,
      raus: entry.raus,
      ausCache: entry.ausCache,
      inCache: entry.inCache,
      receipt,
      aufrufe: entry.aufrufe,
    },
    "Modellverbrauch",
  );

  /*
   * The map at the top is empty after every restart — and Railway restarts every variable change,
   * and without the line here, every daily budget starts again from zero. Consciously without
   * expectation: the accounting must not stop the train and certainly not tip it.
   */
  /*
   * The permanent daily budget belongs to the product, not the core: it hangs over
   * setTagesbudgetHken() (the personal Lukas only invites @workspace/db on the first call, see his
   * shim).
   */
  const dailyCharge = dailyBudgetHooks();
  if (dailyCharge) {
    const failed = () => {
      reportGap();
      logger.warn("Daily consumption not booked");
    };
    try {
      trackUsageWrite(dailyCharge({
        provider, model, quelle: sourceValue, rein: inputValue, raus: outputValue,
        ausCache: cacheReadValue ?? 0, inCache: cacheWriteValue ?? 0,
      }).catch(failed));
    } catch { failed(); }
  }

  // For the budget counts the whole entrance, also the cached part: cheaper does not mean free.
  return {
    rein: total, raus: outputValue, cacheRead: cacheReadValue ?? 0,
    cacheWrite: cacheWriteValue ?? 0, measured: true,
  };
}

// Both public spellings point to the same accounting function and ledger.
export { recordUsage as merkeVerbrauch };

export function usageOverview(): Array<{
  model: string;
  aufrufe: number;
  rein: number;
  raus: number;
  ausCache: number;
  inCache: number;
}> {
  return [...usageValue.entries()]
    .map(([model, v]) => ({ model, ...v }))
    .sort((a, b) => b.rein + b.raus - (a.rein + a.raus));
}

/*
 * They cost nothing unless they're scooped up: they pay what the model writes, not the limit. For an
 * agent who writes files, this is too scarce: a tool call with a larger file (report, SVG, script)
 * was cut off in the middle of the JSON and was therefore unusable. Therefore, higher – and whoever
 * nevertheless pushes to the border, gets automatically lookup once (see callLukasModel).
 */
const OUTPUT_LIMITS: Record<ModelRoute["profile"], number> = {
  fast: 4096, general: 16384, vision: 16384, reasoning: 32000, code: 32000, long_context: 32000,
};

/** Cut off due to the issue limit – no matter which provider reports it. */
const TRUNCATED = new Set(["length", "max_tokens", "max_output_tokens"]);
export function isTruncated(result: { finishReason: string | null }): boolean {
  return TRUNCATED.has(String(result.finishReason ?? ""));
}
/** Limit for one lookup: significantly more, but capped. */
export function extensionLimit(previousValue: number): number {
  const cap = positiveInteger(process.env.LUKAS_MAX_OUTPUT_TOKENS_NACHSCHLAG) ?? 64000;
  return Math.min(Math.max(previousValue * 4, 32000), cap);
}
// Retry only a rejected streaming option. A generic 400 can also indicate
// unsupported media, invalid tool arguments or a context limit.
class CloudEmpty extends Error {}
function transportFailure(error:unknown):boolean {
  if(error instanceof CloudEmpty || error instanceof EmptyAnswerError) return true;
  if(!(error instanceof Error) || error.name==="AbortError") return false;
  const e=error as Error & {status?:number;code?:string;cause?:{code?:string}};
  const status=e.status??Number(/^(?:Gemini|Anthropic|Local) (\d{3}):/.exec(e.message)?.[1]);
  if([404,408,429,500,502,503,504,529].includes(status))return true;
  return ["APIConnectionError","APIConnectionTimeoutError","TimeoutError"].includes(e.name)
    || ["ECONNRESET","ECONNREFUSED","ETIMEDOUT","EAI_AGAIN","ENOTFOUND","UND_ERR_CONNECT_TIMEOUT","UND_ERR_SOCKET"].includes(e.code??e.cause?.code??"");
}
class StreamingUnsupported extends Error {}

function rejectsStreaming(raw: string): boolean {
  let message = raw.slice(0, 2048);
  try {
    const body = JSON.parse(raw);
    const error = body?.error ?? body;
    if (typeof error?.param === "string") return /^stream(?:_options(?:\..*)?)?$/.test(error.param);
    if (typeof error?.message === "string") message = error.message.slice(0, 2048);
    else if (typeof error === "string") message = error.slice(0, 2048);
    else return false;
  } catch { /* Plain-text error response. */ }
  return /\b(?:stream(?:ing|_options)?)\b["'\s:]*(?:(?:is|are)\s+)?(?:not (?:supported|allowed|available)|unsupported|unknown|unbekannt|disabled)\b/i.test(message)
    || /\b(?:unsupported|unknown|unrecognized|does not support|doesn't support|cannot use)\s+(?:(?:field|parameter|option|argument)[: ]+)?["']?stream(?:ing|_options)?\b/i.test(message);
}

/** Responses API: blank and "incomplete" due to max_output_tokens. */
export class TruncatedOutputError extends Error {
  constructor(message: string) { super(message); this.name = "AusgabeAbgeschnitten"; }
}
/** Finished normally, but without text and without a tool call. */
export class EmptyAnswerError extends Error {
  constructor(message: string) { super(message); this.name = "LeereAntwort"; }
}
const FINISHED = new Set(["stop", "end_turn", "completed"]);
export function isEmptyAnswer(result: { content: string; toolCalls: unknown[]; finishReason: string | null }): boolean {
  return !result.content.trim() && !result.toolCalls.length && FINISHED.has(String(result.finishReason ?? "").toLowerCase());
}
function positiveInteger(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) || undefined : undefined;
}
function outputLimit(input: CallInput): number {
  if (input.videoReview) {
    return Math.min(positiveInteger(input.maxTokens) ?? OUTPUT_LIMITS[input.route.profile],
      positiveInteger(process.env["LUKAS_MAX_OUTPUT_TOKENS_" + input.route.profile.toUpperCase()]) ?? Infinity,
      positiveInteger(process.env.LUKAS_MAX_OUTPUT_TOKENS) ?? Infinity);
  }
  return positiveInteger(input.maxTokens) ??
    positiveInteger(process.env["LUKAS_MAX_OUTPUT_TOKENS_" + input.route.profile.toUpperCase()]) ??
    positiveInteger(process.env.LUKAS_MAX_OUTPUT_TOKENS) ??
    // Thinking counts towards the limit.
    (deep(input) ? Math.max(OUTPUT_LIMITS[input.route.profile], 32000) : OUTPUT_LIMITS[input.route.profile]);
}
const STAGES = ["low", "medium", "high"];
export function reasoningEffort(route: ModelRoute, raise?: string): string | undefined {
  if (!/^gpt-(?:5|6)(?:[.-]|$)/.test(route.model) || /chat-latest/.test(route.model)) return undefined;
  const configured = process.env["LUKAS_REASONING_EFFORT_" + route.profile.toUpperCase()]?.trim();
  const basis = configured && STAGES.includes(configured) ? configured
    : ["fast", "general", "vision"].includes(route.profile) ? "low" : "medium";
  const goal = raise === "xhigh" ? "high" : raise;
  return goal && STAGES.indexOf(goal) > STAGES.indexOf(basis) ? goal : basis;
}
/** The level for this request. undefined leaves the decision to the provider. */
export function requestEffort(input: Pick<CallInput, "route" | "effort" | "fixedEffort" | "adaptiveEffort">): Effort | undefined {
  const { efforts } = reasoningLevels(input.route);
  if (input.fixedEffort) return fitEffort(input.fixedEffort, efforts);
  if (input.route.provider === "openai") return fitEffort(reasoningEffort(input.route, input.effort), efforts);
  return input.adaptiveEffort ? fitEffort(input.effort ?? effortForTask(input.route.profile), efforts) : undefined;
}
/** A deliberately deep request needs more time and room than an ordinary one. */
const deep = (input: CallInput) => ["high", "xhigh", "max"].includes(input.fixedEffort ?? "");
const requestTimeout = (input: CallInput, normal: number) => deep(input) ? Math.max(normal, 600_000) : normal;

// A 400 for an optional field applies only to this provider, model and
// credential. Bound memory and periodically retry after gateway upgrades.
type OptionalField = "boundaries" | "later" | "effort";
const refusedFields = new Map<string, number>();
// The credential is a MAC key. Only the tag is used for lookup, and the
// random challenge expires along with this process and its in-memory map.
const cacheChallenge = randomBytes(32);
function fieldKey(input: CallInput, field: OptionalField): string {
  const credential = input.providerKey || process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
  const account = credential ? createHmac("sha256", credential).update(cacheChallenge).digest("hex") : "platform";
  return JSON.stringify([input.route.provider, input.route.model, account, field]);
}
function available(input: CallInput, field: OptionalField): boolean {
  return (refusedFields.get(fieldKey(input, field)) ?? 0) <= Date.now();
}
function rememberRefusal(input: CallInput, field: OptionalField): void {
  const key = fieldKey(input, field);
  refusedFields.delete(key);
  if (refusedFields.size >= 256) refusedFields.delete(refusedFields.keys().next().value!);
  refusedFields.set(key, Date.now() + 60 * 60 * 1000);
}
// Credential- and conversation-local feedback, including fallback models.
// Deliberately separate this from the provider's channel-wide routing key.
const cacheFeedback = jobStorage(() => new Map<string,WritePolicy>());
function cacheWindow(space:string) {
  const state=cacheFeedback();
  if (!state) return;
  let policy=state.get(space);
  if (!policy) {
    if (state.size>=32) state.delete(state.keys().next().value!);
    policy=new WritePolicy();
    state.set(space,policy);
  }
  return policy;
}
const cacheBoundaries = (input: CallInput) => supportsCacheBoundaries(input.route.model) && available(input, "boundaries");
/** The level can be changed inside the history since GPT-6. */
const effortCanFollow = (input: CallInput) => /^gpt-[6-9]/.test(input.route.model) && available(input, "effort");

function usesIdleTools(input: CallInput): boolean {
  return !!input.idleTools?.length && input.route.provider === "openai" && cacheBoundaries(input);
}

async function callOpenAI(input: CallInput): Promise<LukasModelResult> {
  /*
   * Lukas is a tool agent, and the 5.6 reasoning models do not support Function Tools along with
   * reasoning_effort on /v1/chat/completions, and the Responses API is the path for that
   * combination.
   */
  const request: any = {
    model: input.route.model,
    /*
     * In the reasoning models, the think tokens are counted. 8192 were a useful cover for the pure
     * answer for chat.completions; here, think and answer share the same budget.
     */
    max_output_tokens: outputLimit(input),
  };
  /*
   * OpenAI cached Praefixe from about 1024 tokens by itself — but only if similar requests land on
   * the same machine. The key directs them there. Without it, the hit is coincidence, especially if
   * there is still an autonomous run in parallel. Per conversation, not per call: the rounds of ONE
   * turn share the prefix, and they are exactly what they are supposed to meet.
   */
  // Without a key of their own, at least by channel: telephone, supervision and reflection have
  // different prefixes and should not move each other.
  /*
   * From GPT-5.6 the key no longer steers anything, it only SEPARATES: a key per conversation meant
   * that every new conversation paid again for the same instructions. There the channel is enough.
   * Customers (Enterprise) keep their own key and with it their own cache.
   */
  const boundaries = cacheBoundaries(input);
  const customer = !!input.providerKey || !!input.dataCategory?.startsWith("enterprise");
  request.prompt_cache_key = input.cacheKey ?? `lukas-${input.quelle ?? "sonstige"}`;
  if (boundaries && !customer) request.prompt_cache_key = `lukas-${input.quelle ?? "sonstige"}`;
  if (input.providerKey || input.videoReview) request.store = false;
  const effort = requestEffort(input);
  if (effort) request.reasoning = { effort };

  const idle = !input.tools?.length && usesIdleTools(input);
  let tools = toResponsesTools(idle ? input.idleTools : input.tools);
  if (idle && tools.length) request.tool_choice = "none";
  // The process depends on whether this call has tools at all.
  request.input = toResponsesInput(input.messages, tools.length > 0);
  recordToolSchema(tools);
  const space = JSON.stringify([fieldKey(input,"boundaries"),input.dataCategory,
    input.cacheKey,request.prompt_cache_key]);
  if (boundaries && available(input, "later")) ({ tools, input: request.input } = withLaterTools(space, tools, request.input, input.sharedTools));
  if (boundaries && effort && tools.length && effortCanFollow(input)) {
    const kept = withLaterEffort(space, effort, request.input);
    request.reasoning = { effort: kept.effort };
    request.input = kept.input;
  }
  if (tools.length) request.tools = tools;
  const feedback = boundaries && tools.length && !idle && !input.webSearch && !input.growingText
    ? cacheWindow(space) : undefined;
  const writePlan=feedback?.plan() ?? "automatic";
  if (boundaries) {
    const cached = withCacheBoundaries(request.input, tools.length > 0 && !idle, input.growingText, input.terminalEvidence, writePlan);
    request.input = cached.input;
    request.prompt_cache_options = { mode: cached.mode };
  }
  if (input.webSearch) {
    request.tools = [{ type: "web_search", search_context_size: "medium" }];
    request.tool_choice = "required";
    request.max_tool_calls = WEB_SEARCHES_PER_CALL;
    request.include = ["web_search_call.action.sources"];
  }
  const changed = tools.length ? prefixChange(request) : undefined;

  // Loading the SDK only for customer locks: otherwise the platform client is sufficient.
  const client = input.providerKey ? new (await import("openai")).default({
    apiKey: input.providerKey, baseURL: "https://api.openai.com/v1", maxRetries: 0,
    fetch: (url, init) => stoppableFetch(url, { ...init, redirect: "error" }),
  }) : openai;
  const options = {
    signal: input.signal,
    ...(input.webSearch || input.videoReview || input.attemptLimit || input.beforeAttempt || input.workCharge || process.env.LUKAS_SPEND_ACCOUNT !== undefined ? { maxRetries: 0 } : {}),
  };
  if (input.videoReview === "audio") {
    // The Responses image adapter cannot forward audio. This request is
    // inside the same policy, metering and reservation boundary as images.
    const reply = await client.chat.completions.create({
      model: input.route.model, messages: input.messages, modalities: ["text"],
      max_completion_tokens: outputLimit(input), store: false, stream: false,
    }, { ...options, maxRetries: 0 });
    recordProviderReceipt({ responseId: reply.id, gemeldetesModell: reply.model });
    const usage = recordUsage(input.route.model, reply.usage, input.route.provider, input.quelle);
    const choice = reply.choices[0];
    return { route: input.route, content: choice?.message.content ?? "", usage, toolCalls: [],
      finishReason: choice?.message.tool_calls?.length ? "tool_calls" : choice?.finish_reason ?? null };
  }
  const send = (body: any) => repeatRefused(!input.videoReview && !input.beforeAttempt && !!input.workCharge, input.signal, () => input.onDelta
    ? openaiStream(client, body, options, input)
    : responsesRequest(client, body, options));
  let plainRetry=false;
  const response: any = await send(request).catch(err => {
    // Refused for its form: nothing was computed or billed, so the same request may be sent plainly.
    if (!request.prompt_cache_options || (err as { status?: unknown })?.status !== 400) throw err;
    const refused = String((err as Error)?.message ?? "");
    const marks = /prompt_cache_(options|breakpoint)/.test(refused), later = /additional_tools/.test(refused), level = /configuration_update/.test(refused);
    if (!marks && !later && !level) throw err;
    if (marks) rememberRefusal(input, "boundaries");
    if (later) rememberRefusal(input, "later");
    if (level) rememberRefusal(input, "effort");
    logger.warn({ model: request.model, field: marks ? "boundaries" : later ? "later tools" : "later effort" }, "Newer cache field refused, continuing without it");
    if (input.attemptLimit || input.videoReview || input.beforeAttempt) throw err;
    // Sent once more in the plainest form, so that a second refusal cannot follow.
    plainRetry=true;
    return send(withoutLaterEffort(withoutLaterTools(marks ? withoutCacheBoundaries(request) : request)));
  });
  recordProviderReceipt({ responseId: response.id, gemeldetesModell: response.model });
  const toolCalls: LukasToolCall[] = [];
  for (const item of response.output ?? []) {
    if (item?.type !== "function_call") continue;
    toolCalls.push({
      id: String(item.call_id ?? item.id ?? `tool_${Date.now()}_${toolCalls.length}`),
      name: String(item.name ?? ""),
      arguments: String(item.arguments ?? "{}"),
    });
  }

  /*
   * What the call cost — and it was visible. It was recorded NOW. Neither operator nor Lukas could
   * see where the credits were going; it was only noticed on the bill, exactly the same blindness as
   * the error log. The numbers come in every answer anyway, they were just thrown away.
   */
  const consumed = recordUsage(input.route.model, response.usage, input.route.provider, input.quelle);
  // A miss in the middle of a turn costs the most. The log names what caused it, never the text.
  const cached = consumed.cacheRead ?? 0, sent = consumed.rein;
  if (feedback && !plainRetry) {
    // The legacy usage totals turn absent buckets into zero. Only take
    // action on actual, disjoint read/write counts from the provider.
    const receipt=normalizeUsage(response.usage)?.receipt;
    const quote=rateFor(input.route);
    feedback.observe(writePlan,{rein:sent, measured:consumed.measured,
      cacheRead:receipt?.cacheLesen ?? undefined, cacheWrite:receipt?.cacheSchreiben ?? undefined},
      changed!==undefined && changed!=="first" && changed!=="model",
      quote.basis==="fallback" ? undefined : quote.rate);
  }
  if (changed && changed !== "first" && sent >= 2_000 && cached < sent / 2) {
    logger.info({ model: input.route.model, quelle: input.quelle, changed, input: sent, cached }, "Little read from the cache");
  }
  const found = input.webSearch ? readWebSearch(response.output) : undefined;
  if (found?.searches) recordWebSearchFee(input.route, response.usage, found.searches);

  const content = String(response.output_text ?? "");

  /*
   * Empty response without tool call is not a result, but a failure. In the responses API, the think
   * tokens of the 5.6 models count against max_output_tokens. If the budget is not enough, status
   * "incomplete" comes back — with empty text and no tool. And then, if you're silently passed
   * through, it ends up in the chat as an empty answer, without saying why, so stop here for the
   * real reason — that ends up on the log and the diagnosis, instead of Raetsel in the chat.
   */
  if (!content && toolCalls.length === 0) {
    // An explicit refusal must never be treated as an empty transport reply.
    if (response.output?.some((part:any)=>part.type==="refusal" ||
        (Array.isArray(part.content)&&part.content.some((piece:any)=>piece.type==="refusal"))))
      return {content:"",toolCalls:[],finishReason:"refusal",route:input.route,usage:consumed};
    const reasonValue = response.incomplete_details?.reason ?? response.status ?? "unbekannt";
    // Completed without a word: more output budget would not help, a second attempt usually does.
    if (reasonValue === "completed" || (reasonValue === "max_output_tokens" && input.route.exactBackups && input.route.backup?.length)) throw new EmptyAnswerError(localizedCopy.callOpenAiEmptyAnswer(`${input.route.model}`));
    throw new (reasonValue === "max_output_tokens" ? TruncatedOutputError : Error)(
      localizedCopy.callOpenAiModelHasNotDeliveredAnything(`${input.route.model}`, `${reasonValue}`) +
        localizedCopy.callOpenAiMaxOutputTokensHelpsBigger,
    );
  }

  return {
    content,
    toolCalls,
    // "incomplete" takes precedence: a half-tool call is not a finished one.
    finishReason: response.status === "incomplete" ? (response.incomplete_details?.reason === "max_output_tokens" ? "max_output_tokens" : "incomplete") : toolCalls.length ? "tool_calls" : String(response.status ?? "stop"),
    route: input.route,
    usage: consumed,
    ...(found ? { webSources: found.sources } : {}),
  };
}

/**
 * Published price of both: 10 USD per 1,000 searches, https://developers.openai.com/api/docs/pricing and
 * https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool
 */
const WEB_SEARCH_USD = 0.01;
const WEB_SEARCHES_PER_CALL = 3;
/** The pages it reads are billed as input. Room for them in a hold on the monthly budget. */
const WEB_SEARCH_INPUT_TOKENS = 60_000;

export function readWebSearch(output: unknown): { searches: number; sources: WebSource[] } {
  let searches = 0;
  const sources = new Map<string, WebSource>(), read: WebSource[] = [];
  for (const item of Array.isArray(output) ? output : []) {
    if (item?.type === "web_search_call") {
      // Opening a page or looking within one belongs to the search and has no fee of its own.
      if (!item.action || item.action.type === "search") searches++;
      for (const s of item.action?.sources ?? []) if (typeof s?.url === "string") read.push({ url: s.url, title: String(s.title ?? "") });
    }
    for (const part of item?.type === "message" ? item.content ?? [] : []) for (const a of part?.annotations ?? []) {
      if (a?.type !== "url_citation" || typeof a.url !== "string" || sources.has(a.url)) continue;
      const before = String(part.text ?? "").slice(0, a.start_index ?? 0).trimEnd();
      sources.set(a.url, { url: a.url, title: String(a.title ?? ""), quote: before.slice(before.lastIndexOf("\n") + 1).slice(-300) });
    }
  }
  for (const s of read) if (!sources.has(s.url)) sources.set(s.url, s);
  return { searches, sources: [...sources.values()].filter(s => /^https?:\/\//.test(s.url)) };
}

/** Claude names its hits and cites them in blocks of their own. A failed search carries an error instead of hits. */
export function readClaudeSearch(data: { content?: unknown; usage?: any } | undefined): { searches: number; sources: WebSource[] } {
  const cited = new Map<string, WebSource>(), read: WebSource[] = [];
  const source = (s: any): WebSource | undefined => typeof s?.url === "string" ? { url: s.url, title: String(s.title ?? "") } : undefined;
  for (const block of Array.isArray(data?.content) ? data.content : []) {
    if (block?.type === "web_search_tool_result" && Array.isArray(block.content)) read.push(...block.content.flatMap((hit: any) => source(hit) ?? []));
    for (const c of block?.type === "text" ? block.citations ?? [] : []) {
      const found = source(c);
      if (found && !cited.has(found.url)) cited.set(found.url, { ...found, quote: String(c.cited_text ?? "").slice(0, 300) });
    }
  }
  for (const s of read) if (!cited.has(s.url)) cited.set(s.url, s);
  const searches = Number(data?.usage?.server_tool_use?.web_search_requests ?? 0);
  return { searches: Number.isFinite(searches) ? searches : 0, sources: [...cited.values()].filter(s => /^https?:\/\//.test(s.url)) };
}

/** Tokens alone would leave out the larger part of what a search costs. */
function recordWebSearchFee(route: ModelRoute, usage: any, searches: number): void {
  const receipt = normalizeUsage(usage)?.receipt;
  if (!receipt || !Number.isSafeInteger(searches) || searches <= 0) return;
  const tokens = priceOf({ fresh: receipt.eingabe, output: receipt.ausgabe, read: receipt.cacheLesen, write: receipt.cacheSchreiben }, rateFor(route).rate);
  const feeMicros = searches * Math.round(WEB_SEARCH_USD * 1e6);
  if (tokens === null || !Number.isSafeInteger(tokens + feeMicros)) return;
  // Preserve the actual usage receipt. A local estimate must never appear as
  // a price explicitly reported by a provider in comparisons or exports.
  recordProviderReceipt({ search: { count: searches, feeMicros, estimatedMicros: tokens + feeMicros } });
  logger.info({ model: route.model, searches, feeMicros }, "Metered web searches");
}

/*
 * Responses API with stream:true. with Think Level, the summary of the Think Path is requested
 * (summary "auto"); if OpenAI requires a verified organization, it goes without further. a proxy
 * without streaming), follows once the normal individual call.
 */
let withoutReasoningSummary = false;
/**
 * The SDK's own retries also repeat requests that may already have been
 * billed. Under a budget hold, only a definite refusal is tried again.
 */
async function repeatRefused<T>(enabled: boolean, signal: AbortSignal | undefined, send: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await send(); }
    catch (err) {
      const status = Number((err as { status?: unknown })?.status);
      if (!enabled || attempt === 2 || ![429, 500, 503].includes(status)) throw err;
      await delay(500 * 2 ** attempt, undefined, { signal });
    }
  }
}
async function responsesRequest(client: any, request: any, options: any) {
  try {
    const pending = client.responses.create(request, options);
    if (typeof pending?.withResponse === "function") {
      const { data, response } = await pending.withResponse();
      recordProviderReceipt({ requestId: requestIdFrom(response?.headers) });
      return data;
    }
    const result = await pending;
    recordProviderReceipt({ requestId: safeRequestId(result?._request_id) });
    return result;
  } catch (error) {
    recordProviderReceipt({ requestId: safeRequestId((error as {request_id?: unknown})?.request_id) });
    throw error;
  }
}
async function openaiStream(client: any, request: any, options: any, input: CallInput): Promise<any> {
  const report = safe(input.onDelta);
  const withSummary = Boolean(request.reasoning) && !withoutReasoningSummary;
  const enquiry = { ...request, stream: true, ...(withSummary ? { reasoning: { ...request.reasoning, summary: "auto" } } : {}) };
  let started = false;
  try {
    const streamValue: any = await responsesRequest(client, enquiry, options);
    let done: any;
    for await (const e of streamValue) {
      started = true;
      if (e.type === "response.output_text.delta") report({ art: "text", text: String(e.delta ?? "") });
      else if (e.type === "response.reasoning_summary_text.delta") report({ art: "denken", text: String(e.delta ?? "") });
      else if (e.type === "response.reasoning_summary_part.done") report({ art: "denken", text: "\n\n" });
      else if (e.type === "response.completed" || e.type === "response.incomplete" || e.type === "response.failed") done = e.response;
      else if (e.type === "error") throw new Error(String(e.message ?? e.error?.message ?? "Stream-Fehler"));
    }
    if (!done) throw new Error(localizedCopy.openaiStreamStreamWithoutClosing);
    if (done.status === "failed") throw new Error(String(done.error?.message ?? localizedCopy.openaiStreamResponseFailed));
    if (done.output_text == null) {
      done.output_text = (done.output ?? [])
        .filter((o: any) => o?.type === "message")
        .flatMap((o: any) => o.content ?? [])
        .filter((c: any) => c?.type === "output_text")
        .map((c: any) => String(c.text ?? ""))
        .join("");
    }
    return done;
  } catch (err) {
    input.signal?.throwIfAborted();
    if (started) throw err;
    const text = String((err as Error)?.message ?? "");
    if (withSummary && /summar|verif/i.test(text)) {
      withoutReasoningSummary = true;
      return openaiStream(client, request, options, input);
    }
    logger.warn({ err, model: request.model }, "Stream not possible — single call");
    return responsesRequest(client, request, options);
  }
}

async function callAnthropic(input: CallInput): Promise<LukasModelResult> {
  const converted = toAnthropicMessages(input.messages);
  const tools = (input.tools ?? []).map((tool: any) => ({
    name: tool.function.name,
    description: tool.function.description,
    input_schema: tool.function.parameters ?? { type: "object", properties: {} },
  }));

  /*
   * Prompt-Caching. Anthropic renders in order tools -> system -> messages. A cache mark at the end
   * of the system prompt covers both: the tool list and the soul — together, around 11,600 tokens
   * that go byte-equal on each turn of a turn. This is exactly what the calculation has driven. It
   * MUST be explicitly requested – unlike OpenAI, nothing happens here without cache_control. It
   * does not work under about 1024 tokens, which is never the case here.
   */
  /*
   * TWO cache brands instead of one. Anthropic compares prefixes only on set brands. A single one at
   * the end of the entire system prompt said: the stored block ends in the state of mind, reminders
   * and budget — all things that change between two messages. So he never hit within a turn (the
   * prompt is built once) and between two messages, although the first ones were about 11,600 tokens
   * byte-equal. Now: one brand after the stable part (tool, soul, continuity), one at the end. If
   * the changing part changes, only the hits occur — the stable block is still read instead of paid.
   * If there is no separator mark (sub-employee, public prompt, a handed system text), it remains
   * ONE block with a mark. This is exactly the old behavior and for short prompts also the right
   * one.
   */
  const systemBlocks_ = systemBlocks(converted.system);
  /*
   * Third stamp: on the last message. Without it, Anthropic only gets the system prompt — the
   * history and all previous tool rounds of a train went out in EVERY round fully paid. With her,
   * round n+1 reads everything up to round n from the cache. (Four stamps are allowed.)
   */
  markLastMessage(converted.messages);

  const body: any = {
    model: input.route.model,
    max_tokens: outputLimit(input),
    system: systemBlocks_,
    messages: converted.messages,
  };
  if (tools.length) {
    body.tools = tools;
    body.tool_choice = { type: "auto" };
  }
  // The basic version is the one every Claude model accepts. It cannot be forced, the instruction asks for it.
  if (input.webSearch) body.tools = [{ type: "web_search_20250305", name: "web_search", max_uses: WEB_SEARCHES_PER_CALL }];
  if (input.onDelta) body.stream = true;
  const effort = requestEffort(input);
  if (effort) body.output_config = { effort };
  // Without "summarized" the newer models think silently and the chat has nothing to show.
  if ((input.fixedEffort || input.adaptiveEffort) && reasoningLevels(input.route).adaptive) {
    body.thinking = { type: "adaptive", display: "summarized" };
  }

  const response = await stoppableFetch("https://api.anthropic.com/v1/messages", {
    redirect: "error",
    method: "POST",
    headers: {
      "x-api-key": input.providerKey ?? anthropicKey(),
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
    signal: modelRequestSignal(input, requestTimeout(input, 180000)),
  });

  recordProviderReceipt({ requestId: requestIdFrom(response.headers) });
  recordHttpStatus(response.status);
  if (!response.ok) throw new Error(`Anthropic ${response.status}: ${(await response.text()).slice(0, 1000)}`);
  const data = (input.onDelta
    ? await readAnthropicStream(response.body, safe(input.onDelta))
    : JSON.parse(await response.text())) as any;
  recordProviderReceipt({ responseId: typeof data.id === "string" ? data.id : undefined, gemeldetesModell: typeof data.model === "string" ? data.model : undefined });
  const consumed = recordUsage(input.route.model, data.usage, input.route.provider, input.quelle);
  const found = input.webSearch ? readClaudeSearch(data) : undefined;
  if (found?.searches) recordWebSearchFee(input.route, data.usage, found.searches);
  const text: string[] = [];
  const toolCalls: LukasToolCall[] = [];
  for (const block of data.content ?? []) {
    if (block?.type === "text" && block.text) text.push(String(block.text));
    if (block?.type === "tool_use") {
      toolCalls.push({
        id: String(block.id ?? `tool_${Date.now()}_${toolCalls.length}`),
        name: String(block.name ?? ""),
        arguments: JSON.stringify(block.input ?? {}),
      });
    }
  }
  return {
    content: text.join(""),
    toolCalls,
    finishReason: data.stop_reason === "tool_use" ? "tool_calls" : String(data.stop_reason ?? "stop"),
    route: input.route,
    usage: consumed,
    ...(found ? { webSources: found.sources } : {}),
  };
}

/*
 * A local or self-hosted model. Consciously, the OpenAI interface: Ollama, llama.cpp, vLLM, LM
 * Studio and virtually every open model provider speaks to them. So this is NOT a connection to a
 * specific model, but to all those that are so accessible — change costs an environment variable,
 * not code. Local servers can use /v1/chat/completions, and tool calls can do the same, and two
 * things that count in the operation: - A large time limit. A model on a CPU runs for minutes; with
 * the default limit, every second call would be a time error. - A key is optional. Most local
 * servers don't have one, and sending an empty authorization header makes some people stumble.
 */
async function callLocal(input: CallInput): Promise<LukasModelResult> {
  const own = input.route.base;
  const base = own ?? localBaseUrl();
  if (!base) throw new Error(localizedCopy.callLocalLukasLocalBaseUrlNot);

  checkRoute(input.route, input.dataCategory ?? input.quelle ?? "sonstige", base);
  const url = `${base.replace(/\/+$/, "")}/chat/completions`;
  const key = own ? fastServerKey(own) : localApiKey();
  assertSpendingPolicy(input.quelle, {model:input.route.model,base,key}, !!(input.attemptLimit || input.workCharge));

  const body: any = {
    model: input.route.model,
    messages: input.messages.map(m => localMessage(m, input.route.model, base)),
    max_tokens: outputLimit(input),
    stream: Boolean(input.onDelta),
    ...(input.onDelta ? { stream_options: { include_usage: true } } : {}),
  };
  // OpenRouter uses reasoning.effort. Other compatible servers reject unknown fields in part and
  // therefore keep their previous contract.
  const effort = requestEffort(input) ?? input.effort;
  if (effort && isOpenRouterApi(base)) {
    body.reasoning = { effort };
  }
  observeRequestFrame(String(body.model), (body.reasoning as {effort?: string} | undefined)?.effort);
  if (input.tools?.length) body.tools = input.tools;

  const limit = modelRequestSignal(input, requestTimeout(input, Number(process.env.LUKAS_LOCAL_TIMEOUT_MS ?? 300000)));
  // Somebody waits, and another model stands ready: an own server has to show a first sign in time.
  const late = own && input.hurry ? new AbortController() : undefined;
  const timer = late && setTimeout(() => late.abort(new Error(localizedCopy.fastServerTooSlow)), fastServerPatience(Boolean(input.onDelta)));
  timer?.unref();
  const response = await stoppableFetch(url, {
    redirect: "error",
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(key ? { Authorization: `Bearer ${key}` } : {}),
    },
    body: JSON.stringify(body),
    signal: late ? AbortSignal.any([limit, late.signal]) : limit,
  });

  recordProviderReceipt({ requestId: requestIdFrom(response.headers) });
  recordHttpStatus(response.status);
  let data: any;
  if (input.onDelta && response.ok) {
    data = chatStreamAlsAnswer(await readChatStream(response.body, safe(input.onDelta), () => clearTimeout(timer)));
  } else {
    const raw = await response.text();
    clearTimeout(timer);
    if (!response.ok) {
      if (containsMedia(input.messages) && isUnsupportedMediaError(raw)) throw new MediaError();
      // Some local servers lack streaming support. Replaying a rejected
      // image as non-streaming sends the identical unsupported input twice.
      if (!input.attemptLimit && input.onDelta && response.status === 400 && rejectsStreaming(raw))
        throw new StreamingUnsupported("Provider declined streaming");
      throw new Error(`Lokales Modell ${response.status}: ${raw.slice(0, 500)}`);
    }
    try {
      data = JSON.parse(raw);
    } catch {
      throw new Error(localizedCopy.callLocalLocalModelDidNotDeliver(`${raw.slice(0, 300)}`));
    }
  }

  recordProviderReceipt({ responseId: typeof data.id === "string" ? data.id : undefined, gemeldetesModell: typeof data.model === "string" ? data.model : undefined });
  const consumed = recordUsage(input.route.model, data.usage, input.route.provider, input.quelle);
  const choice = data.choices?.[0];
  const toolCalls: LukasToolCall[] = [];
  for (const tc of choice?.message?.tool_calls ?? []) {
    // Some servers leave out "type" — the name decides, not the field.
    const name = String(tc?.function?.name ?? "");
    if (!name) continue;
    toolCalls.push({
      id: String(tc.id ?? `tool_${Date.now()}_${toolCalls.length}`),
      name,
      arguments: String(tc.function?.arguments ?? "{}"),
    });
  }

  const reasoningPath = choice?.message?.reasoning_details;
  return recordContinuation({
    content: withoutThinking(String(choice?.message?.content ?? "")),
    toolCalls,
    finishReason: String(choice?.finish_reason ?? "stop"),
    route: input.route,
    usage: consumed,
    ...(Array.isArray(reasoningPath) && reasoningPath.length ? { reasoningDetails: reasoningPath } : {}),
    ...(typeof data.usage?.cost === "number" ? { kostenUsd: data.usage.cost } : {}),
  }, base);
}

async function callGoogle(input: CallInput): Promise<LukasModelResult> {
  const body: any = {
    model: input.route.model,
    max_tokens: outputLimit(input),
    messages: input.messages,
    stream: Boolean(input.onDelta),
    ...(input.onDelta ? { stream_options: { include_usage: true } } : {}),
  };
  if (input.tools?.length) body.tools = input.tools;
  const effort = requestEffort(input);
  if (effort) body.reasoning_effort = effort;

  const response = await stoppableFetch("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", {
    redirect:"error",
    method: "POST",
    headers: {
      Authorization: `Bearer ${input.providerKey ?? googleKey()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: modelRequestSignal(input, requestTimeout(input, 180000)),
  });

  recordProviderReceipt({ requestId: requestIdFrom(response.headers) });
  recordHttpStatus(response.status);
  if (!response.ok) {
    const raw = await response.text();
    if (!input.attemptLimit && input.onDelta && response.status === 400 &&
        !containsMedia(input.messages) && rejectsStreaming(raw)) throw new StreamingUnsupported("Provider declined streaming");
    throw new Error(`Gemini ${response.status}: ${raw.slice(0, 1000)}`);
  }
  const data = (input.onDelta
    ? chatStreamAlsAnswer(await readChatStream(response.body, safe(input.onDelta)))
    : JSON.parse(await response.text())) as any;
  recordProviderReceipt({ responseId: typeof data.id === "string" ? data.id : undefined, gemeldetesModell: typeof data.model === "string" ? data.model : undefined });
  const consumed = recordUsage(input.route.model, data.usage, input.route.provider, input.quelle);
  const choice = data.choices?.[0];
  const toolCalls: LukasToolCall[] = [];
  for (const tc of choice?.message?.tool_calls ?? []) {
    if (tc?.type !== "function") continue;
    toolCalls.push({
      id: String(tc.id ?? `tool_${Date.now()}_${toolCalls.length}`),
      name: String(tc.function?.name ?? ""),
      arguments: String(tc.function?.arguments ?? "{}"),
    });
  }
  return {
    content: String(choice?.message?.content ?? ""),
    toolCalls,
    finishReason: String(choice?.finish_reason ?? "stop"),
    route: input.route,
    usage: consumed,
  };
}

/** Bring streamed chat/completions into the form of single answer. */
function chatStreamAlsAnswer(s: Awaited<ReturnType<typeof readChatStream>>): any {
  return {
    id: s.id, model: s.model, usage: s.usage,
    choices: [{
      finish_reason: s.finishReason,
      message: {
        content: s.content,
        tool_calls: s.toolCalls.map((t) => ({ id: t.id, type: "function", function: { name: t.name, arguments: t.arguments } })),
        ...(s.reasoningDetails ? { reasoning_details: s.reasoningDetails } : {}),
      },
    }],
  };
}

/** Context, profile limits, provider and accounting for all canals. */
function reviewParts(messages: CallInput["messages"], kind: "audio"|"frames"): string[] {
  const values: string[] = [];
  for (const message of messages) {
    if (!Array.isArray(message.content)) continue;
    for (const part of message.content) {
      if (part.type === "input_audio" && kind === "audio") values.push(part.input_audio.data);
      if (part.type === "image_url" && kind === "frames") values.push(part.image_url.url);
    }
  }
  return values;
}

export async function callLukasModel(input: CallInput): Promise<LukasModelResult> {
  if (!hasActiveJob()) return withUsageJob(input.quelle ?? "sonstige", undefined, () => callLukasModel(input));
  input.signal?.throwIfAborted();
  if(input.route.reviewedText && (input.providerKey || input.attemptLimit || input.videoReview ||
      input.webSearch || input.fixedEffort || input.allowFallback===false || input.terminalEvidence ||
      input.messages.some(m=>m.role==="tool" || Array.isArray(m.content)))) {
    const original=input.route.backup?.[0];
    if(!original) throw Error("Missing routine fallback");
    input={...input,route:original};
  }
  const sourceMedia = input.videoReview ? reviewParts(input.messages, input.videoReview) : [];
  if (input.videoReview && (!sourceMedia.length || input.tools?.length || input.onDelta ||
      input.videoReview === "audio" && input.route.provider === "anthropic")) throw new MediaError();
  // Placeholders like {{CONTROL}} never openly go to a provider.
  const media = mediaForRoute(input.route, restrictedView(input.messages));
  const filtered = filterCall(media.messages, input.tools);
  const idleTools = input.idleTools?.length && !input.tools?.length ? filterCall([], input.idleTools).tools : undefined;
  input = { ...input, messages: filtered.messages, tools: filtered.tools, idleTools };
  // Idle tools shorten old results the same way as the round before, or the beginning would differ.
  const canRetrieve = (idleTools ?? input.tools)?.some(t => t.type === "function" && t.function.name === "lies_ergebnis") ?? false;
  const inputTextChars = messageTextChars(input.messages);
  if (input.webSearch && (!["openai", "anthropic"].includes(input.route.provider) || input.onDelta || input.tools?.length || input.attemptLimit)) throw new Error("Web search needs an OpenAI or Anthropic route without other tools");
  const routes = input.webSearch || input.videoReview || input.attemptLimit || input.providerKey || input.allowFallback === false || media.omitted
    ? [input.route]
    : [input.route, ...fallbackRoutes(input.route).filter(r => !media.hasMedia || !onlyTextModel(r))];
  let lastError: unknown = new Error(localizedCopy.lastErrorCallNoConfiguredAchievableModel + input.route.profile);
  // The error of the actual model counts: then only the replacement (for example, because it is not
  // set up), otherwise the cause is hidden.
  let primaryError: unknown;
  const mainRoute = routes.find((route) => !route.base) ?? input.route;
  let attempts = 0;
  // If the caller himself sets a limit, it remains (no lookup).
  const ownLimit = positiveInteger(input.maxTokens) ?? positiveInteger(process.env.LUKAS_MAX_OUTPUT_TOKENS);
  const retryCap = process.env.LUKAS_MAX_OUTPUT_TOKENS_NACHSCHLAG?.trim();
  for (const [index, route] of routes.entries()) {
    input.signal?.throwIfAborted();
    const base = route.base ?? localBaseUrl();
    checkRoute(route, input.dataCategory ?? input.quelle ?? "sonstige", route.provider === "local" ? base : undefined);
    if (!input.providerKey && !route.base && (!providerAvailable(route.provider) || isModelBroken(route.model, route.provider))) continue;
    // An own server gets one try. Whatever goes wrong there, the next model answers.
    const oneTry = !!route.base && index < routes.length - 1;
    // A provider fallback is also a cold handoff. Build its own view
    // from the original history before reserving this attempt.
    // Providers with a cache get old results shortened in batches, or no round would find the one before it.
    const batch = ["openai", "anthropic"].includes(route.provider) ? COMPACTION_BATCH : 0;
    const handoff=input.handoffForRoute?.(route,handoffCandidates(input.messages,canRetrieve,input.kontext))
      ?? input.handoffReads;
    const compacted = compactToolResults(input.messages, canRetrieve, input.kontext, batch, handoff);
    const compactedTextChars = compacted === input.messages ? inputTextChars : messageTextChars(compacted);
    const waiting = !batch ? 0
      : Math.max(0, compactedTextChars - immediateCompactChars(input.messages, canRetrieve, input.kontext));
    const matched = fitContextWithStats(compacted, input.kontext?.faktor, waiting, route.provider==="openai");
    const messages = matched.messages;
    const windowTextChars = messages === compacted ? compactedTextChars : messageTextChars(messages);
    const clean = messages.map((m: any) =>
      typeof m?.content === "string" && m.content.includes(CACHE_SEPARATOR)
        ? { ...m, content: withoutSeparator(m.content) } : m,
    );
    const end = moveDynamicContextAfterHistory(messages, CACHE_SEPARATOR);
    if (oneTry && route.context && estimateTokens({ messages, tools: input.tools }) * 0.6 + 1_000 > route.context) continue;
    const local = route.provider === "local" ?
      {model:route.model,base,key:route.base ? fastServerKey(route.base) : localApiKey() ?? input.providerKey} : undefined;
    const fromWorkBudget = !input.attemptLimit && usesWorkBudget(input.quelle, local);
    assertSpendingPolicy(input.quelle, local, !!input.attemptLimit || fromWorkBudget);
    // A replacement model starts from the beginning: the displayed partial text is discarded.
    if (attempts++ > 0) {
      logger.info({ from: input.route.provider, to: route.provider, model: route.model }, "Modellersatz");
      safe(input.onDelta)({ art: "neu" });
    }
    const declared = usesIdleTools({ ...input, route }) ? idleTools : input.tools;
    if(route.reviewedText && (matched.weggelassen || !route.context ||
        estimateTokens({messages,tools:declared})+outputLimit({...input,route})>route.context)) continue;
    const prepared: CallInput = { ...input, route, ...(route.reviewedText ? {onDelta:undefined} : {}), hurry: oneTry, messages: route.provider === "anthropic" ? messages : route.provider === "openai" ? end : clean };
    if (input.videoReview) {
      const transmitted = reviewParts(prepared.messages, input.videoReview);
      if (matched.weggelassen || transmitted.length !== sourceMedia.length ||
          transmitted.some((part,i) => part !== sourceMedia[i])) throw new MediaError();
    }
    // Refusal must not trigger fallback. Each permitted fallback pays its own reservation.
    let hold: HoldReceipt | undefined;
    // Every request below, including a repetition, pays from the monthly
    // budget on its own. The hold uses the exact messages of this route.
    const fund = async (limit: number) => {
      if (!fromWorkBudget) return;
      prepared.workCharge = await reserveWork(route.provider === "local" ? { ...route, base } : route,
        estimateTokens({ messages: prepared.messages, tools: declared }) + (input.webSearch ? WEB_SEARCH_INPUT_TOKENS : 0), limit,
        input.webSearch ? WEB_SEARCHES_PER_CALL * WEB_SEARCH_USD : 0).catch(err => {
        logger.warn({ err }, "Work budget not readable");
        return undefined;
      });
      if (!prepared.workCharge) throw new WorkBudgetDenied();
      // Cancelled before sending: nothing can have been billed.
      if (input.signal?.aborted) await prepared.workCharge.settle({ failed: true, unreached: true });
    };
    if (fromWorkBudget) {
      prepared.maxTokens = outputLimit(prepared);
      await fund(prepared.maxTokens);
      input.signal?.throwIfAborted();
    }
    if (input.attemptLimit || process.env.LUKAS_SPEND_ACCOUNT !== undefined) {
      prepared.maxTokens = outputLimit(prepared);
      await reserveModelAttempt(route, prepared.maxTokens, input.attemptLimit, receipt => { hold = receipt; });
      input.signal?.throwIfAborted();
    }
    let dispatched=false, startedAt=0;
    const cloud = !!route.exactBackups && !input.providerKey && !input.videoReview && !input.attemptLimit && !input.webSearch;
    const calls = async (p: CallInput, phase: string) => {
      dispatched=false;
      const attemptId=randomUUID();
      if (p.beforeAttempt) {
        p.signal?.throwIfAborted();
        await p.beforeAttempt(p.route, estimateTokens({messages:p.messages,tools:declared}),outputLimit(p),attemptId);
      }
      // Only counters enter the context telemetry, never the customer key or text.
      startedAt=Date.now(); dispatched=true;
      const finish = currentActivity()?.begin({
        modell: p.route.provider + ":" + p.route.model, eigenerServer: !!p.route.base,
        denktiefe: requestEffort(p) ?? null,
        purpose: p.purpose === "chat" && p.messages.at(-1)?.role === "tool" ? "results" :
          p.purpose ?? (p.videoReview ? "video" : p.webSearch ? "search" :
          p.quelle === "unteragent" ? "helper" : p.quelle === "ausgabe" ? "polish" :
          p.quelle === "chat" ? "chat" : "other"),
        reason: phase === "fallback" ? "fallback" :
          ["leere_antwort", "nachschlag", "stream_compatibility"].includes(phase) ? "retry" : p.selectionReason,
      });
      let reply: LukasModelResult;
      try {
        reply = await measureModelCall({ attemptId, route: p.route, messages: p.messages, tools: declared, quelle: p.quelle,
          hold, settle: p.workCharge?.settle, textCounts: { inputTextChars, compactedTextChars, windowTextChars } },
          phase, async () => route.provider === "anthropic" ? await callAnthropic(p)
          : route.provider === "google" ? await callGoogle(p)
          : route.provider === "local" ? await callLocal(p)
          : await callOpenAI(p));
      } catch (error) {
        finish?.("failed");
        throw error;
      }
      if (finish) {
        // Display requests, never imply that the host approved or executed a tool.
        const names = new Set(declared?.flatMap(t => t.type === "function" ? [t.function.name] : []));
        finish(reply.finishReason === "refusal" || reply.finishReason === "content_filter" ? "refused"
          : isEmptyAnswer(reply) ? "empty" : isTruncated(reply) || reply.finishReason === "incomplete" ? "partial" : "returned",
          reply.toolCalls.map(call => call.name).filter(name => names.has(name)));
      }
      traceTurn("reply",{attemptId,content:reply.content,calls:reply.toolCalls,finishReason:reply.finishReason});
      return reply;
    };
    const previous = outputLimit(prepared);
    const increased = extensionLimit(previous);
    const canRetry = !oneTry && !input.videoReview && !input.attemptLimit && !ownLimit && !positiveInteger(process.env["LUKAS_MAX_OUTPUT_TOKENS_" + route.profile.toUpperCase()])
      && (!retryCap || positiveInteger(retryCap) !== undefined) && increased > previous;
    const canAskAgain = !oneTry && !input.videoReview && !input.attemptLimit;
    let retrying = false;
    try {
      let result: LukasModelResult | undefined;
      let empty = false, askedAgain = false;
      try {
        result = await calls(prepared, route !== input.route ? "fallback" : !input.tools?.length ? "antwort" : input.messages.some(m => m.role === "tool") ? "werkzeugfortsetzung" : "start");
      } catch (err) {
        if (err instanceof StreamingUnsupported && prepared.onDelta && !input.attemptLimit && !oneTry) {
          // A protocol rejection is still an attempted request. Retry once
          // only after acquiring a new hold, with a separate usage record.
          retrying = true;
          input.signal?.throwIfAborted();
          hold = undefined;
          await fund(previous);
          if (process.env.LUKAS_SPEND_ACCOUNT !== undefined) {
            await reserveModelAttempt(route, previous, undefined, receipt => { hold = receipt; });
          }
          input.signal?.throwIfAborted();
          prepared.onDelta = undefined;
          result = await calls(prepared, "stream_compatibility");
        } else if (err instanceof EmptyAnswerError && canAskAgain) empty = true;
        else if (!(err instanceof TruncatedOutputError) || !canRetry) throw err;
      }
      input.signal?.throwIfAborted();
      // Small models sometimes end a turn after a tool result without saying anything. Ask exactly
      // once more, at the end of the unchanged history, so its cached beginning is read again.
      if (cloud && index+1<routes.length && (empty || result && (isEmptyAnswer(result) ||
           (!result.content.trim() && !result.toolCalls.length && isTruncated(result))))) throw new CloudEmpty();
      if (empty || (result && canAskAgain && isEmptyAnswer(result))) {
        retrying = askedAgain = true;
        hold = undefined;
        prepared.messages = [...prepared.messages, { role: "system", content: localizedCopy.emptyAnswerAskAgain }];
        await fund(previous);
        await reserveModelAttempt(route, previous, undefined, receipt => { hold = receipt; });
        input.signal?.throwIfAborted();
        logger.warn({ ...route }, "Empty answer, one-time repetition");
        safe(input.onDelta)({ art: "neu" });
        result = await calls(prepared, "leere_antwort");
        input.signal?.throwIfAborted();
      }
      // Empty responses and partial responses share one retry, including failures.
      if (!result || (canRetry && !askedAgain && isTruncated(result))) {
        retrying = true;
        hold = undefined;
        await fund(increased);
        await reserveModelAttempt(route, increased, undefined, receipt => { hold = receipt; });
        input.signal?.throwIfAborted();
        logger.warn({ ...route, previous, increased }, "Cut-off output, one-time repetition");
        safe(input.onDelta)({ art: "neu" });
        result = await calls({ ...prepared, maxTokens: increased }, "nachschlag");
        input.signal?.throwIfAborted();
      }
      if (oneTry && (isEmptyAnswer(result) || isTruncated(result))) throw new Error(localizedCopy.fastServerNoUsableAnswer);
      if(route.reviewedText && oneTry && result.finishReason!=="content_filter" && result.finishReason!=="refusal") {
        const last=[...prepared.messages].reverse().find(m=>m.role==="user");
        if(!acceptsRoutine(result,typeof last?.content==="string"?last.content:"")) {
          // No local tool is dispatched. Re-plan with the original model and
          // its full toolset. A tool request is not a server health failure.
          input.signal?.throwIfAborted();
          continue;
        }
      }
      if (cloud && isEmptyAnswer(result)) throw new CloudEmpty();
      if (route.base) fastServerWorked(route.base);
      if (result.toolCalls.length && (isTruncated(result) || result.finishReason === "incomplete" || result.finishReason === "content_filter")) {
        throw new TruncatedOutputError(localizedCopy.callLukasModelIncompleteToolCallDiscarded);
      }
      if (cloud && dispatched && result.finishReason!=="refusal" && result.finishReason!=="content_filter")
        input.onHealth?.(route,true,Date.now()-startedAt);
      // Keep object identity for provider-bound reasoning continuation.
      if (matched.weggelassen > 0) result.kontextVoll = true;
      if (media.omitted) result.ausgelasseneWerkzeugbilder = media.omitted;
      else if (media.hasMedia && messages.some(m=>Array.isArray(m.content) &&
        m.content.some(p=>["image_url","input_image"].includes(String(p.type))))) result.sentImage = true;
      return result;
    } catch (err) {
      if (media.hasMedia && isUnsupportedMediaError(err)) throw new MediaError();
      if (cloud) {
        input.signal?.throwIfAborted();
        // Never switch on policy, admission, user cancellation or uncertain tool execution.
        if (!dispatched || !transportFailure(err)) throw err;
        input.onHealth?.(route,false,Date.now()-startedAt);
        lastError=err;
        if(route===mainRoute) primaryError=err;
        if(route.base) fastServerFailed(route.base,route.model,err);
        if(index+1<routes.length) safe(input.onDelta)({art:"neu"});
        continue;
      }
      if (retrying || (err instanceof TruncatedOutputError && !oneTry)) throw err;
      // Cancellation must never trigger another paid provider request.
      input.signal?.throwIfAborted();
      if (err instanceof Error && err.name === "AbortError") throw err;
      // A scoped call may receive a provider error that echoes private input.
      // Keep that text out of shared logs and global model health state.
      if (input.attemptLimit || input.videoReview) throw new Error("Scoped provider request failed");
      lastError = err;
      if (route === mainRoute) primaryError = err;
      const unavailable = isModelUnavailable(err);
      if (route.base) fastServerFailed(route.base, route.model, err);
      // What a customer's own key may not use says nothing about the shared one, and the provider can repeat
      // that customer's words in its error.
      else if (unavailable && !input.providerKey) markModelBroken(route, err);
      if (input.providerKey) logger.warn({ provider: route.provider, model: route.model, status: (err as { status?: unknown })?.status }, "Call with a customer's own key failed");
      else logger.warn({ err, ...route }, "Lukas provider call failed");
      // Auth/budget/rate limit/payload error does not solve a model change. An own server further down
      // needs neither that key nor that balance.
      if (route.provider === "openai" && !unavailable && !routes.slice(index + 1).some((next) => next.base)) throw primaryError ?? err;
    }
  }
  throw primaryError ?? lastError;
}
const brokenModels = new Map<string, number>();
const BROKEN_TTL_MS = 60 * 60 * 1000;
export function isModelBroken(model: string, provider = "openai"): boolean {
  const key = provider + ":" + model;
  const until = brokenModels.get(key);
  if (until === undefined) return false;
  if (Date.now() >= until) { brokenModels.delete(key); return false; }
  return true;
}
function markModelBroken(route: ModelRoute, err: unknown): void {
  brokenModels.set(route.provider + ":" + route.model, Date.now() + BROKEN_TTL_MS);
  logger.warn({ ...route, err }, "Model skipped an hour; profile-faithful replacement is tried");
}
function isModelUnavailable(err: unknown): boolean {
  const e = err as { status?: number; code?: string; error?: { code?: string }; message?: string };
  const message = String(e?.message ?? "").toLowerCase();
  const code = e?.code ?? e?.error?.code;
  if (code === "model_not_found" || code === "invalid_model") return true;
  if (!message.includes("model")) return false;
  return e?.status === 404 || e?.status === 403 ||
    /does not exist|do not have access|unknown model|unsupported model|invalid model|model not found/.test(message);
}

// Preserve the existing module API for consumers.
export { markLastMessage as markiereLetzteNachricht };
export { usageOverview as verbrauchsUebersicht };
export { isTruncated as istAbgeschnitten };
export { extensionLimit as nachschlagGrenze };

// Existing clients still import these public names.
export { TruncatedOutputError as AusgabeAbgeschnitten };

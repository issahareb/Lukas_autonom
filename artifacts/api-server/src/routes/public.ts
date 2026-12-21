// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { routesPublicMessages as localizedCopy } from "../locales/de";
import { merkeVerbrauch as recordUsage } from "../lib/ai/model-client";
import { Router } from "express";
import type { Request, Response } from "express";
import type OpenAI from "openai";
import { db } from "@workspace/db";
import { memoriesTable } from "@workspace/db";
import { desc, eq } from "drizzle-orm";
import { openai } from "@workspace/integrations-openai-ai";
import { reserveDirectAttempt, SpendingDenied } from "@workspace/lukas-core/usage/direct-spend";
import { buildPublicSystemPrompt } from "../lib/public-prompt";
import { anfrageVonWebsite as enquiryFromWebsite } from "../lib/notify";
import { logger } from "../lib/logger";
import { gleicherToken as sameToken } from "../middlewares/safeguards";
import { recordDebugEvent } from "../lib/debug-log";
import { createLiveWebRtcSession, closeLiveSession } from "../lib/ai/live-session";
import { erstelleRateLimiter as createRateLimiter } from "../lib/client-ip";
import { currentSalesPrompt, KONTAKTKARTE_TOOL as CONTACT_CARD_TOOL, bereinigeKontaktkarte as cleanContactCard } from "../lib/sales";
import { faktenFilter as factsFilter } from "../lib/fact-check";
import { merkeFund as recordFund, zaehleAntwort as countAnswer } from "../lib/daily-report";

const router = Router();

// Fast model for the public widget (visitors expect answers in fractions of a second); convertible
// to another model via Env.
/*
 * gpt-4o-mini was the default – a model that holds instructions worse with a long sales guide.
 * gpt-4.1-mini is the same fast with the first token and already runs as a replacement model in the
 * router, so it is unlocked in the account. And then, by the way, you can choose.
 */
const PUBLIC_MODEL = process.env.LUKAS_PUBLIC_MODEL?.trim() || "gpt-4.1-mini";
const SALES_CHAT_MODEL = process.env.LUKAS_VERTRIEBS_CHAT_MODEL?.trim() || PUBLIC_MODEL;
const PUBLIC_FALLBACK_MODEL = process.env.LUKAS_PUBLIC_FALLBACK_MODEL?.trim() || "gpt-4o-mini";

const ELEVENLABS_BASE = "https://api.elevenlabs.io/v1";

// Use the client address resolved by the trusted proxy policy.
const rateLimit = createRateLimiter();

// This list limits browser embedding of the public chat and voice features.
// It is not proof of identity. The separate ElevenLabs webhook authenticates
// server-to-server requests with its own token.
const ALLOWED_WIDGET_HOSTS = [
  ...(process.env.LUKAS_WIDGET_HOSTS ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean),
  "localhost", "127.0.0.1",
];

// LUKAS_VERTRIEBS_CHAT_ORIGINS: comma-separated origins (https://...) of the company website with
// the sales text chat. Voice endpoints keep their own host list. Prompt: lib/sales.ts (together
// with the phone).
const SALES_CHAT_ORIGINS = new Set(
  (process.env.LUKAS_VERTRIEBS_CHAT_ORIGINS ?? "").split(",").map((o) => o.trim().replace(/\/$/, "")).filter((o) => /^https:\/\/[a-z0-9.-]+$/i.test(o)),
);

function isAllowedWidgetOrigin(req: Request): boolean {
  const originHeader = req.headers.origin;
  const refererHeader = req.headers.referer;
  const candidate = originHeader || refererHeader;
  if (!candidate) return false;
  try {
    const host = new URL(candidate).hostname;
    return ALLOWED_WIDGET_HOSTS.includes(host);
  } catch {
    return false;
  }
}

function requireWidgetOrigin(req: Request, res: Response): boolean {
  if (isAllowedWidgetOrigin(req)) return true;
  res.status(403).json({ error: localizedCopy.requireWidgetOriginOriginNotAllowed });
  return false;
}

// Checks
// first/last character, space/mark warning)—so that you can compare in the browser what the server
// actually sees as value without needing railway logs.” Covers both tokens, as Railways Variable
// Editor has already had a line break in both.
function tokenFingerprint(token: string | undefined) {
  if (!token) return { set: false as const };
  return {
    set: true as const,
    length: token.length,
    hasLeadingWhitespace: token !== token.trimStart(),
    hasTrailingWhitespace: token !== token.trimEnd(),
    hasSurroundingQuotes: /^["']/.test(token) || /["']$/.test(token),
  };
}

router.get("/public/token-check", (req, res) => {
  res.json({
    LUKAS_API_TOKEN: tokenFingerprint(process.env.LUKAS_API_TOKEN),
    ELEVENLABS_LLM_TOKEN: tokenFingerprint(process.env.ELEVENLABS_LLM_TOKEN),
  });
});

// Bind each outbound request to the browser connection. Check again
// after the awaited budget reservation, immediately before dispatch.
function visitorSignal(res: Response): AbortSignal {
  if (res.destroyed || res.writableEnded) throw new Error("Visitor disconnected");
  const controller = new AbortController();
  res.once("close", () => { if (!res.writableEnded) controller.abort(); });
  return controller.signal;
}

/** Evaluate in the transport arguments, immediately after the reservation. */
function dispatchSignal(res: Response, signal: AbortSignal): AbortSignal {
  signal.throwIfAborted();
  if (res.destroyed || res.writableEnded) throw new Error("Visitor disconnected");
  return signal;
}

// A follow-up question is optional. Its failure cannot undo the reply.
async function suggestFollowUp(
  convo: OpenAI.Chat.Completions.ChatCompletionMessageParam[],
  answer: string,
  res: Response,
): Promise<string | null> {
  const lastUser = convo[convo.length - 1];
  await reserveDirectAttempt("openai", PUBLIC_MODEL, 40, "portfolio");
  const resp = await openai.chat.completions.create({
    model: PUBLIC_MODEL,
    max_completion_tokens: 40,
    messages: [
      {
        role: "system",
        content:
          localizedCopy.messagesProposeShortNaturalFollowUp +
          localizedCopy.messagesNextCouldAskLukasAppropriate +
          localizedCopy.messagesAnswerOnlyQuestionItselfNo +
          localizedCopy.messagesLikeConversationGermanEnglish,
      },
      { role: "user", content: `Besucher fragte: "${lastUser?.content ?? ""}"` },
      { role: "assistant", content: answer.slice(0, 800) },
    ],
  }, { maxRetries: 0, signal: visitorSignal(res) });
  recordUsage(PUBLIC_MODEL, resp.usage, "openai", "portfolio");
  const suggestion = resp.choices[0]?.message?.content?.trim() ?? "";
  return suggestion.length > 0 && suggestion.length < 160 ? suggestion : null;
}

// The visitor sends the previous public conversation with each request.
router.post("/public/chat", async (req, res) => {
  const salesChat = SALES_CHAT_ORIGINS.has(req.headers.origin ?? "");
  try {
    if (res.destroyed || (!salesChat && !requireWidgetOrigin(req, res))) return;
    if (!rateLimit(req, 20, 5 * 60 * 1000, "chat")) {
      return void res.status(429).json({ error: localizedCopy.tooManyRequestsWaitMinute });
    }

    const raw = Array.isArray(req.body?.messages) ? req.body.messages : null;
    if (!raw || raw.length === 0) {
      return void res.status(400).json({ error: "messages required" });
    }

    const convo: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = raw
      .slice(-20)
      .filter(
        (m: unknown): m is { role: string; content: string } =>
          !!m &&
          typeof m === "object" &&
          ((m as { role?: unknown }).role === "user" ||
            (m as { role?: unknown }).role === "assistant") &&
          typeof (m as { content?: unknown }).content === "string",
      )
      .map((m: { role: string; content: string }) => ({
        role: m.role as "user" | "assistant",
        content: m.content.slice(0, 2000),
      }));
    if (convo.length === 0 || convo[convo.length - 1].role !== "user") {
      return void res.status(400).json({ error: "last message must be from user" });
    }

    const offer = salesChat ? await currentSalesPrompt() : undefined;
    const systemPrompt = offer?.prompt ?? await buildPublicSystemPrompt();
    if (res.destroyed) return;
    const model = salesChat ? SALES_CHAT_MODEL : PUBLIC_MODEL;
    const sourceValue = "portfolio" as const;

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();
    // An early EOF can otherwise look like a complete answer at the client.
    res.write('data: {"requiresCompletion":true}\n\n');

    /*
     * Stable prefix + fixed cache key: the sales guide is byte-equal for all visitors, so it will be
     * read from the cache after the first call – cheaper AND faster on the first token. Replacement
     * model only, as long as nothing has been streamed: after that a second attempt would double a
     * half answer.
     */
    const enquiry = async (m: string) => {
      await reserveDirectAttempt("openai", m, 400, "portfolio");
      return openai.chat.completions.create({
      model: m,
      max_completion_tokens: 400,
      messages: [{ role: "system", content: systemPrompt }, ...convo],
      ...(salesChat ? { tools: [CONTACT_CARD_TOOL], tool_choice: "auto" as const, parallel_tool_calls: false } : {}),
      prompt_cache_key: salesChat ? "lukas-vertriebs-chat" : "lukas-widget-chat",
      stream: true,
      stream_options: { include_usage: true },
      }, { maxRetries: 0, signal: visitorSignal(res) });
    };
    let used = model;
    let stream;
    try {
      stream = await enquiry(model);
    } catch (err) {
      if (res.destroyed || err instanceof SpendingDenied || PUBLIC_FALLBACK_MODEL === model) throw err;
      logger.warn({ err, model }, "Public Chat: Replacement model");
      recordDebugEvent("public/chat", err);
      used = PUBLIC_FALLBACK_MODEL;
      stream = await enquiry(PUBLIC_FALLBACK_MODEL);
    }

    /*
     * Fact checking: satisfiers only go out when they are complete and each number with price,
     * percentage or deadline reference has a source (shared knowledge or the words of the visitor).
     */
    // In the sales chat, only the company knowledge counts as a source, not the guide: its example
    // numbers ("5 minutes") are no promises.
    const filter = factsFilter(
      [offer?.offer ?? systemPrompt, ...convo.filter((m) => m.role === "user").map((m) => String(m.content))],
      (fund) => recordFund("web", fund, true),
    );
    let full = "";
    let toolArguments = "";
    let toolName = "";
    let finishReason: string | null = null;
    const send = (text: string) => {
      if (!text) return;
      full += text;
      res.write(`data: ${JSON.stringify({ content: text })}\n\n`);
    };
    for await (const chunk of stream) {
      if (chunk.usage) recordUsage(used, chunk.usage, "openai", sourceValue);
      const choice = chunk.choices[0];
      if (!choice) continue; // Usage can arrive in a final, choice-free chunk.
      if (finishReason) throw new Error("Unexpected content after completion");
      finishReason = choice.finish_reason ?? null;
      const delta = choice.delta;
      if (delta?.content) send(filter.push(delta.content));
      for (const call of delta?.tool_calls ?? []) {
        if (call.function?.name) toolName = call.function.name;
        if (call.function?.arguments) toolArguments += call.function.arguments;
      }
    }
    // The SDK can reach EOF without a terminal choice. Never confirm or
    // spend on a follow-up for partial, filtered or length-limited replies.
    const cardRequested = salesChat && finishReason === "tool_calls" && toolName === CONTACT_CARD_TOOL.function.name;
    if (!cardRequested && (finishReason !== "stop" || toolName || toolArguments)) {
      throw new Error("Incomplete public reply");
    }
    const card = cardRequested ? cleanContactCard(JSON.parse(toolArguments || "{}")) : null;
    if (cardRequested && !card) throw new Error("Incomplete contact card");
    send(filter.ende());
    if (full.trim()) countAnswer("web");

    // A card is a draft. The sales site asks the visitor to review and submit it.
    if (card) {
      if (!full.trim()) {
        full = cardsSentence(convo[convo.length - 1].content as string);
        res.write(`data: ${JSON.stringify({ content: full })}\n\n`);
      }
      res.write(`data: ${JSON.stringify({ kontaktkarte: card })}\n\n`);
    }

    if (full.trim()) {
      res.write(`data: ${JSON.stringify({ answerComplete: true })}\n\n`);
      const suggestions = !/^(?:off|false|0|no)$/i.test(process.env.LUKAS_WIDGET_SUGGESTIONS?.trim() ?? "");
      if (!salesChat && !res.destroyed && suggestions && req.body?.suggestions !== false) {
        const suggestion = await suggestFollowUp(convo, full, res).catch(() => null);
        if (suggestion && !res.destroyed) res.write(`data: ${JSON.stringify({ suggestion })}\n\n`);
      }
    }

    if (res.destroyed) return;
    res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
    res.end();
  } catch (err) {
    if (res.destroyed) return;
    logger.error({ err }, "Public chat error");
    recordDebugEvent("public/chat", err);
    // The reason is the diagnosis. Visitors do not receive internal error texts (model names,
    // provider answers, paths).
    if (!res.headersSent) {
      res.status(500).json({ error: "Chat failed" });
    } else {
      res.write(`data: ${JSON.stringify({ error: "Stream failed" })}\n\n`);
      res.end();
    }
  }
});

/** Set to the map if the model has only called the tool. */
function cardsSentence(lastMessage: string): string {
  if (/\b(the|and|please|website|price|call)\b/i.test(lastMessage)) return "I've put your details together — check them and send them off.";
  if (/\b(el|la|que|por favor|precio|llamada)\b/i.test(lastMessage)) return "He preparado tus datos: revísalos y envíalos.";
  return localizedCopy.cardsSentenceVePutDetailsTogetherCheck;
}

// Keep provider keys server-side. The widget uses POST so that replies do
// not enter access logs as query parameters. GET serves older embeds.
async function streamTts(text: string, res: Response): Promise<void> {
  const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
  if (!apiKey) return void res.status(503).json({ error: "TTS failed" });
  if (!text.trim()) return void res.status(400).json({ error: "text required" });

  const voiceId = process.env.ELEVENLABS_VOICE_ID ?? "JBFqnCBsd6RMkjVDRZzb";
  const speechModel = process.env.ELEVENLABS_MODEL_ID ?? "eleven_flash_v2_5";
  const signal = AbortSignal.any([visitorSignal(res), AbortSignal.timeout(30000)]);
  await reserveDirectAttempt("elevenlabs-tts", speechModel, text.length, "speech");
  const upstream = await fetch(
    `${ELEVENLABS_BASE}/text-to-speech/${encodeURIComponent(voiceId)}/stream?optimize_streaming_latency=3&output_format=mp3_22050_32`,
    {
      method: "POST",
      redirect: "error",
      headers: { "xi-api-key": apiKey, "Content-Type": "application/json", Accept: "audio/mpeg" },
      body: JSON.stringify({ text, model_id: speechModel }),
      signal: dispatchSignal(res, signal),
    },
  );

  const type = upstream.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (!upstream.ok || !upstream.body || (type && !["audio/mpeg", "audio/mp3", "application/octet-stream"].includes(type))) {
    await upstream.body?.cancel().catch(() => {});
    throw new Error("Speech unavailable");
  }
  const reader = upstream.body.getReader();
  let started = false;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      if (!value.byteLength) continue;
      if (!started) res.setHeader("Content-Type", "audio/mpeg");
      started = true;
      res.write(Buffer.from(value));
    }
    if (!started) throw new Error("Empty speech response");
    res.end();
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function publicSpeech(req: Request, res: Response, input: unknown): Promise<void> {
  if (res.destroyed || res.writableEnded) return;
  res.setHeader("Cache-Control", "no-store");
  if (!requireWidgetOrigin(req, res)) return;
  if (!rateLimit(req, 40, 5 * 60 * 1000, "tts")) {
    return void res.status(429).json({ error: localizedCopy.tooManyRequestsWaitMinute });
  }
  try {
    await streamTts(typeof input === "string" ? input.slice(0, 1000) : "", res);
  } catch (error) {
    if (res.destroyed || res.writableEnded) return;
    const denied = error instanceof SpendingDenied;
    recordDebugEvent("public/tts", denied ? "Budget unavailable" : "Speech unavailable");
    if (res.headersSent) res.destroy(); // A partial audio file cannot indicate success.
    else res.status(denied ? 503 : 502).json({ error: "TTS failed" });
  }
}

router.post("/public/tts", (req, res) => publicSpeech(req, res, req.body?.text));
router.get("/public/tts", (req, res) => publicSpeech(req, res, req.query.text));

// Older embeds can request a short-lived URL for one public agent. The
// server selects that agent even when the caller provides a matching ID.
function validVoiceTicket(value: unknown, agentId: string): value is string {
  if (typeof value !== "string" || !/^wss:\/\/[^\s\\#]+$/i.test(value)) return false;
  try {
    const url = new URL(value);
    const ids = url.searchParams.getAll("agent_id");
    return !url.username && !url.password && !url.port &&
      (url.hostname === "elevenlabs.io" || url.hostname.endsWith(".elevenlabs.io")) &&
      url.pathname !== "/" && [...url.searchParams].some(([name, value]) => name && name !== "agent_id" && value.trim()) &&
      (ids.length === 0 || (ids.length === 1 && ids[0] === agentId));
  } catch {
    return false;
  }
}

router.get("/public/voice-session", async (req, res) => {
  if (res.destroyed || res.writableEnded) return;
  res.setHeader("Cache-Control", "no-store");
  if (!requireWidgetOrigin(req, res)) return;
  if (!rateLimit(req, 20, 5 * 60 * 1000, "voice")) {
    return void res.status(429).json({ error: localizedCopy.tooManyRequestsWaitMinute });
  }
  const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
  const agentId = process.env.ELEVENLABS_AGENT_ID?.trim();
  const requested = req.query.agent_id;
  if (!apiKey || !agentId || (requested !== undefined && requested !== agentId)) {
    return void res.status(404).json({ error: localizedCopy.voiceSessionNotConfigured });
  }
  try {
    const signal = AbortSignal.any([visitorSignal(res), AbortSignal.timeout(15000)]);
    await reserveDirectAttempt("elevenlabs-session", agentId, 1, "speech");
    const upstream = await fetch(
      `${ELEVENLABS_BASE}/convai/conversation/get_signed_url?agent_id=${encodeURIComponent(agentId)}`,
      { headers: { "xi-api-key": apiKey }, redirect: "error", signal: dispatchSignal(res, signal) },
    );
    if (!upstream.ok) {
      await upstream.body?.cancel().catch(() => {});
      throw new Error("Voice session unavailable");
    }
    const data = (await upstream.json()) as { signed_url?: unknown } | null;
    signal.throwIfAborted();
    if (res.destroyed || res.writableEnded) return;
    if (!validVoiceTicket(data?.signed_url, agentId)) throw new Error("Invalid voice ticket");
    res.json({ signedUrl: data.signed_url, agentId });
  } catch (error) {
    // Transport errors can contain the signed URL or a provider response.
    if (res.destroyed || res.writableEnded || res.headersSent) return;
    const denied = error instanceof SpendingDenied;
    if (!denied) logger.warn("Legacy voice ticket unavailable");
    res.status(denied ? 503 : 502).json({ error: localizedCopy.voiceConnectionNotCurrentlyAvailable });
  }
});

// WebRTC uses an SDP offer and a short-lived close capability. The model
// credential stays on the server. The server enforces the 180-second cap.
router.post("/public/live-session", async (req, res) => {
  if (res.destroyed || res.writableEnded || !requireWidgetOrigin(req, res)) return;
  const sdp = req.body?.sdp;
  if (typeof sdp !== "string" || sdp.length > 64_000 ||
      !/^v=0\r?\n/.test(sdp) || !/(?:^|\r?\n)m=audio /.test(sdp) || sdp.includes("\0")) {
    return void res.status(400).json({ error: localizedCopy.validAudioSdpRequired });
  }
  if (!rateLimit(req, 15, 5 * 60 * 1000, "live")) {
    return void res.status(429).json({ error: localizedCopy.tooManyRequestsWaitMinute });
  }
  res.setHeader("Cache-Control", "no-store");
  try {
    const connectionSignal = visitorSignal(res);
    const basePrompt = await buildPublicSystemPrompt();
    if (connectionSignal.aborted || res.destroyed) return;
    // Select fixed prompts only. Never copy a request header into model instructions.
    const preferred = req.headers["accept-language"]?.split(",")[0]?.trim() ?? "";
    const instructions = /^en(?:-[a-z]{2})?$/i.test(preferred)
      ? "Speak natural English in short, easy-to-understand sentences.\n\n" + basePrompt
      : localizedCopy.instructionsSpeakNaturalGermanShortEasy(basePrompt);
    const session = await createLiveWebRtcSession({
      sdp, instructions, visibility: "public", allowTools: false, connectionSignal,
    });
    if (res.destroyed || connectionSignal.aborted) {
      await closeLiveSession(session.sessionId, session.closeToken);
      return;
    }
    res.json({
      sdp: session.sdp, sessionId: session.sessionId, closeToken: session.closeToken,
      model: session.model, voice: session.voice,
    });
  } catch (err) {
    if (res.destroyed || res.writableEnded) return;
    logger.warn("Public WebRTC setup failed");
    recordDebugEvent("public/live-session", "WebRTC setup failed");
    if (!res.headersSent && !res.destroyed) {
      res.status(502).json({ error: localizedCopy.voiceConnectionNotCurrentlyAvailable });
    }
  }
});

router.post("/public/live-session/:sessionId/close", async (req, res) => {
  if (!requireWidgetOrigin(req, res)) return;
  const sessionId = req.params.sessionId;
  const closeToken = req.body?.closeToken;
  if (typeof sessionId !== "string" || !sessionId || sessionId.length > 256 ||
      typeof closeToken !== "string" || closeToken.length < 32 || closeToken.length > 128) {
    return void res.status(400).json({ error: localizedCopy.invalidSitting });
  }
  res.setHeader("Cache-Control", "no-store");
  try {
    const closed = await closeLiveSession(sessionId, closeToken);
    res.sendStatus(closed ? 204 : 404);
  } catch (err) {
    logger.error({ err }, "Public Live Session close error");
    res.status(502).json({ error: localizedCopy.voiceConnectionCouldNotTerminated });
  }
});

router.post("/public/realtime-session", (_req, res) => {
  res.status(410).json({ error: localizedCopy.languageFunctionUpdatedPleaseReload });
});

// QUESTIONS FROM THE WEBSITE — – — the operator’s website (e.g. /request) sends the filled-in form
// here and it appears in the dashboard under “Reportings”. Why come here at all and not by e-mail: a
// mail has no state, it is read or unread, it goes down in the mailbox, and whether a request is
// still unanswered, it is not seen. A message is OPEN until Operator responds — the exact property
// that a request needs. Auth: Bearer QUESTION_TOKEN. No Origin check, because the caller is the
// server route of the site, not the visitor's browser — so there is no Origin at all. The token is
// on both sides as an Env variable and never reaches the browser.
const PROJECT_TYPES = [
  localizedCopy.completelyNewWebsite,
  localizedCopy.reviseExistingWebsite,
  "Automatisierung",
  localizedCopy.increasingVisibility,
] as const;

router.post("/public/anfrage", async (req, res) => {
  try {
    const token = process.env.ANFRAGE_TOKEN?.trim();
    if (!token) {
      recordDebugEvent("public/anfrage", localizedCopy.anfrageTokenMissingCallers);
      return void res.status(503).json({ error: localizedCopy.requestInputNotConfiguredAnfrage });
    }
    const header = req.headers.authorization;
    const provided = header?.startsWith("Bearer ") ? header.slice(7).trim() : undefined;
    if (!sameToken(provided, token)) {
      recordDebugEvent(
        "public/anfrage",
        `401 Unauthorized — Bearer-Header ${header ? localizedCopy.thereButWrongToken : localizedCopy.missingCompletely}`,
      );
      return void res.status(401).json({ error: "Unauthorized" });
    }

    // Big: the website is already throttling per visitor's IP, and the requests are all coming from
    // the same server address, and the limit is only the case that something breaks and sends in
    // circles.
    if (!rateLimit(req, 60, 60 * 60 * 1000, "anfrage")) {
      return void res.status(429).json({ error: "Rate limit" });
    }

    const body = req.body ?? {};
    const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
    const name = str(body.name, 120);
    const email = str(body.email, 200);
    const messageValue = str(body.nachricht ?? body.message, 5000);
    const companyValue = str(body.firma ?? body.company, 160);
    const sourceValue = str(body.quelle ?? body.source, 200);
    const projectTypeRaw = str(body.projektart ?? body.projectType, 120);

    if (!name || !email || !messageValue) {
      return void res.status(422).json({ error: localizedCopy.nameEmailMessageAreMandatory });
    }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(email)) {
      return void res.status(422).json({ error: localizedCopy.emailInvalid });
    }

    // Return to the familiar list instead of accepting free text: the subject is built from it, and
    // a foreign string in it makes the message list unreadable.
    const projectTypeValue =
      PROJECT_TYPES.find((p) => p.toLowerCase() === projectTypeRaw.toLowerCase()) ?? localizedCopy.projectTypeValueRequestWithoutProjectType;

    const row = await enquiryFromWebsite({ name, email, projektart: projectTypeValue, firma: companyValue, nachricht: messageValue, quelle: sourceValue });
    res.status(201).json({ ok: true, id: row.id });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error({ err }, "Request could not be saved");
    recordDebugEvent("public/anfrage", message);
    res.status(500).json({ error: localizedCopy.requestCouldNotSaved });
  }
});

// Checks
// endpoint as his brain → he speaks to Lukas’ persona, mood and curated public memories. Auth:
// Bearer ELEVENLABS_LLM_TOKEN (insert in the ElevenLabs console as API key of the Custom LLM).
router.post("/public/llm/v1/chat/completions", async (req, res) => {
  if (res.destroyed || res.writableEnded) return;
  res.setHeader("Cache-Control", "no-store");
  try {
    // .trim(): Railways Variable Editor sometimes accepts a line break when it is saved (see
    // LUKAS_API_TOKEN-Fix) — tolerated here for the same reason.
    const token = process.env.ELEVENLABS_LLM_TOKEN?.trim();
    if (!token) {
      recordDebugEvent("public/llm", localizedCopy.elevenlabsLlmTokenMissingCallers);
      return void res.status(503).json({ error: localizedCopy.customLlmNotConfiguredElevenlabs });
    }
    const header = req.headers.authorization;
    const provided = header?.startsWith("Bearer ") ? header.slice(7).trim() : undefined;
    if (!sameToken(provided, token)) {
      recordDebugEvent(
        "public/llm",
        `401 Unauthorized — Bearer-Header ${header ? localizedCopy.thereButWrongToken : localizedCopy.missingCompletely}`,
      );
      return void res.status(401).json({ error: "Unauthorized" });
    }

    if (!rateLimit(req, 60, 5 * 60 * 1000, "llm")) {
      return void res.status(429).json({ error: "Rate limit" });
    }

    const signal = visitorSignal(res);
    const rawMessages = Array.isArray(req.body?.messages) ? req.body.messages : [];
    const contentToString = (c: unknown): string => {
      if (typeof c === "string") return c;
      if (Array.isArray(c)) {
        return c
          .map((part) =>
            part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string"
              ? (part as { text: string }).text
              : "",
          )
          .join(" ");
      }
      return "";
    };

    // Foreign system prompts (agent configuration) as additional context, rest as history
    const extraSystem = rawMessages
      .filter((m: { role?: string }) => m?.role === "system")
      .map((m: { content?: unknown }) => contentToString(m.content))
      .join("\n")
      .slice(0, 2000);

    const convo: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = rawMessages
      .filter((m: { role?: string }) => m?.role === "user" || m?.role === "assistant")
      .slice(-20)
      .map((m: { role: string; content?: unknown }) => ({
        role: m.role as "user" | "assistant",
        content: contentToString(m.content).slice(0, 2000) || "...",
      }));
    if (convo.length === 0 || convo[convo.length - 1].role !== "user") {
      convo.push({ role: "user", content: "Hallo" });
    }

    const basePrompt = await buildPublicSystemPrompt();
    const systemPrompt = localizedCopy.systemPromptSpeakFeatureVoiceConversationAbout(`${basePrompt}`, `${extraSystem ? localizedCopy.voiceContext(`${extraSystem}`) : ""}`);

    const messagesForModel: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
      { role: "system", content: systemPrompt },
      ...convo,
    ];

    const id = `chatcmpl-lukas-${Date.now()}`;
    const created = Math.floor(Date.now() / 1000);
    const model = "lukas";
    const wantsStream = req.body?.stream !== false;

    if (res.destroyed || res.writableEnded || signal.aborted) return;
    const request = { model: PUBLIC_MODEL, max_completion_tokens: 300, messages: messagesForModel };
    const options = () => ({ maxRetries: 0, signal: dispatchSignal(res, signal) });

    if (!wantsStream) {
      await reserveDirectAttempt("openai", PUBLIC_MODEL, 300, "portfolio");
      const response = await openai.chat.completions.create(request, options());
      recordUsage(PUBLIC_MODEL, response.usage, "openai", "portfolio");
      if (signal.aborted || res.destroyed) return;
      const choice = response.choices[0];
      const text = choice?.message?.content;
      if (choice?.finish_reason !== "stop" || !text?.trim() || choice.message.tool_calls?.length) {
        throw new Error("Incomplete custom voice reply");
      }
      return void res.json({
        id, object: "chat.completion", created, model,
        choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }],
        usage: {
          prompt_tokens: response.usage?.prompt_tokens ?? 0,
          completion_tokens: response.usage?.completion_tokens ?? 0,
          total_tokens: response.usage?.total_tokens ?? 0,
        },
      });
    }

    // Reserve and establish the stream before committing an HTTP 200.
    await reserveDirectAttempt("openai", PUBLIC_MODEL, 300, "portfolio");
    const stream = await openai.chat.completions.create({
      ...request, stream: true, stream_options: { include_usage: true },
    }, options());
    if (signal.aborted || res.destroyed) return;
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders();
    const chunk = (delta: Record<string, unknown>, finish: string | null = null) =>
      res.write(
        `data: ${JSON.stringify({
          id, object: "chat.completion.chunk", created, model,
          choices: [{ index: 0, delta, finish_reason: finish }],
        })}\n\n`,
      );
    chunk({ role: "assistant" });

    let receivedText = false;
    let finish: string | null = null;
    for await (const event of stream) {
      if (event.usage) recordUsage(PUBLIC_MODEL, event.usage, "openai", "portfolio");
      if (signal.aborted || res.destroyed) return;
      const choice = event.choices[0];
      if (!choice) continue; // An optional final usage frame has no choices.
      if (finish || choice.delta.tool_calls?.length) throw new Error("Unexpected voice content");
      const content = choice.delta.content;
      if (content) {
        if (content.trim()) receivedText = true;
        chunk({ content });
      }
      finish = choice.finish_reason ?? null;
    }
    if (signal.aborted || res.destroyed) return;
    if (!receivedText || finish !== "stop") throw new Error("Incomplete custom voice stream");
    chunk({}, "stop");
    res.write("data: [DONE]\n\n");
    res.end();
  } catch (error) {
    if (res.destroyed || res.writableEnded) return;
    const denied = error instanceof SpendingDenied;
    const message = denied ? "Voice budget unavailable" : "Voice reply unavailable";
    // Keep diagnostic metadata separate from transcripts and provider details.
    logger.warn({ streaming: res.headersSent }, message);
    recordDebugEvent("public/llm", message);
    if (!res.headersSent) {
      res.status(denied ? 503 : 502).json({ error: message });
    } else {
      res.write(`data: ${JSON.stringify({ error: { message, type: "incomplete_response" } })}\n\n`);
      res.end();
    }
  }
});

export default router;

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

// Rate limit per visitor — — The address comes from lib/client-ip.ts: only Koepfe, the Railway or
// Cloudflare itself set.
const rateLimit = createRateLimiter();

// ORIGIN TEST (only for the browser widget, not for the ElevenLabs Custom LLM endpoint — which is
// accessed by ElevenLables on the server side and has no browser original; instead, it is protected
// by ELEVENLABS_LLM_TOKEN) Strategie — — — — — —— - - - — • ÷ – -12 • Fonds Fonds Strategie gitter
// gitter
// Targeted attackers with curl, but prevents the accidental or malicious embedding of the widget on
// a foreign website (the main case that an origin check should cover). LUKAS_WIDGET_HOSTS:
// comma-separated hostnames of the own website(s) on which the personal widget (text and language)
// may run.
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

// Short, favorable additional call AFTER the actual answer: proposes a natural follow-up question,
// appropriate to the exchange just conducted – not generically, but specifically to what Lukas has
// just answered. Mistakes here must never break the chat (see .catch at the call location).
async function suggestFollowUp(
  convo: OpenAI.Chat.Completions.ChatCompletionMessageParam[],
  answer: string,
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
  }, {maxRetries:0});
  recordUsage(PUBLIC_MODEL, resp.usage, "openai", "portfolio");
  const suggestion = resp.choices[0]?.message?.content?.trim() ?? "";
  return suggestion.length > 0 && suggestion.length < 160 ? suggestion : null;
}

// PUBLIC CHAT (SSE) Strategie stateless: the client sends the previous conversation with it.
router.post("/public/chat", async (req, res) => {
  const salesChat = SALES_CHAT_ORIGINS.has(req.headers.origin ?? "");
  try {
    if (!salesChat && !requireWidgetOrigin(req, res)) return;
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
    const model = salesChat ? SALES_CHAT_MODEL : PUBLIC_MODEL;
    const sourceValue = "portfolio" as const;

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();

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
      }, {maxRetries:0});
    };
    let used = model;
    let stream;
    try {
      stream = await enquiry(model);
    } catch (err) {
      if (err instanceof SpendingDenied || PUBLIC_FALLBACK_MODEL === model) throw err;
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
    const send = (text: string) => {
      if (!text) return;
      full += text;
      res.write(`data: ${JSON.stringify({ content: text })}\n\n`);
    };
    for await (const chunk of stream) {
      if (chunk.usage) recordUsage(used, chunk.usage, "openai", sourceValue);
      const delta = chunk.choices[0]?.delta;
      if (delta?.content) send(filter.push(delta.content));
      for (const call of delta?.tool_calls ?? []) {
        if (call.function?.name) toolName = call.function.name;
        if (call.function?.arguments) toolArguments += call.function.arguments;
      }
    }
    send(filter.ende());
    if (full.trim()) countAnswer("web");

    // The card has no effect on the server – the widget shows it, the visitor sends it himself via
    // the contact form of the website.
    if (salesChat && toolName === CONTACT_CARD_TOOL.function.name) {
      let card = null;
      try { card = cleanContactCard(JSON.parse(toolArguments || "{}")); } catch { /* ungueltig: keine Karte */ }
      if (card) {
        if (!full.trim()) {
          full = cardsSentence(convo[convo.length - 1].content as string);
          res.write(`data: ${JSON.stringify({ content: full })}\n\n`);
        }
        res.write(`data: ${JSON.stringify({ kontaktkarte: card })}\n\n`);
      }
    }

    if (full.trim()) {
      res.write(`data: ${JSON.stringify({ answerComplete: true })}\n\n`);
      if (!salesChat) {
        const suggestion = await suggestFollowUp(convo, full).catch(() => null);
        if (suggestion) res.write(`data: ${JSON.stringify({ suggestion })}\n\n`);
      }
    }

    res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
    res.end();
  } catch (err) {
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

// PUBLIC TTS (ElevenLabs proxy, streaming) — — —— —–——— The key remains on the server; the browser
// gets only the audio stream. GET variant allows `new audio(url)` → progressive playback during
// download (first sound much earlier than during blob download).
async function streamTts(text: string, res: Response): Promise<void> {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) {
    return void res.status(503).json({ error: localizedCopy.streamTtsTtsNotConfiguredElevenlabsApi });
  }
  if (!text.trim()) return void res.status(400).json({ error: "text required" });

  const voiceId = process.env.ELEVENLABS_VOICE_ID ?? "JBFqnCBsd6RMkjVDRZzb";
  const speechModel = process.env.ELEVENLABS_MODEL_ID ?? "eleven_flash_v2_5";
  await reserveDirectAttempt("elevenlabs-tts", speechModel, text.length, "speech");
  const upstream = await fetch(
    `${ELEVENLABS_BASE}/text-to-speech/${voiceId}/stream?optimize_streaming_latency=3&output_format=mp3_22050_32`,
    {
      method: "POST",
      redirect: "error",
      headers: {
        "xi-api-key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        text,
        // Flash v2.5: ~75ms model latency — the fastest natural voice
        model_id: speechModel,
      }),
      signal: AbortSignal.timeout(30000),
    },
  );

  if (!upstream.ok || !upstream.body) {
    const errText = await upstream.text().catch(() => "");
    logger.warn({ status: upstream.status, errText: errText.slice(0, 300) }, "ElevenLabs error");
    return void res.status(502).json({ error: "TTS fehlgeschlagen" });
  }

  res.setHeader("Content-Type", "audio/mpeg");
  const reader = upstream.body.getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    res.write(Buffer.from(value));
  }
  res.end();
}

router.post("/public/tts", async (req, res) => {
  try {
    if (!requireWidgetOrigin(req, res)) return;
    if (!rateLimit(req, 40, 5 * 60 * 1000, "tts")) {
      return void res.status(429).json({ error: localizedCopy.tooManyRequestsWaitMinute });
    }
    const text = typeof req.body?.text === "string" ? req.body.text.slice(0, 1000) : "";
    await streamTts(text, res);
  } catch (err) {
    logger.error({ err }, "TTS error");
    recordDebugEvent("public/tts", err);
    if (!res.headersSent) res.status(500).json({ error: "TTS failed" });
    else res.end();
  }
});

router.get("/public/tts", async (req, res) => {
  try {
    if (!requireWidgetOrigin(req, res)) return;
    if (!rateLimit(req, 40, 5 * 60 * 1000, "tts")) {
      return void res.status(429).json({ error: localizedCopy.tooManyRequestsWaitMinute });
    }
    const text = typeof req.query.text === "string" ? req.query.text.slice(0, 1000) : "";
    await streamTts(text, res);
  } catch (err) {
    logger.error({ err }, "TTS error");
    recordDebugEvent("public/tts", err);
    if (!res.headersSent) res.status(500).json({ error: "TTS failed" });
    else res.end();
  }
});

// VOICE-SESSION (ElevenLabs Agents, Legacy) widget.js has not called this since the move to OpenAI
// Realtime (see /public/realtime-session below). Provides the widget with a signed_url for private
// agents (key remains here).
router.get("/public/voice-session", async (req, res) => {
  try {
    if (!requireWidgetOrigin(req, res)) return;
    if (!rateLimit(req, 20, 5 * 60 * 1000, "voice")) {
      return void res.status(429).json({ error: localizedCopy.tooManyRequestsWaitMinute });
    }
    const apiKey = process.env.ELEVENLABS_API_KEY;
    const agentId =
      (typeof req.query.agent_id === "string" ? req.query.agent_id : undefined) ??
      process.env.ELEVENLABS_AGENT_ID;
    if (!apiKey || !agentId) {
      return void res.status(404).json({ error: localizedCopy.voiceSessionNotConfigured });
    }
    await reserveDirectAttempt("elevenlabs-session", agentId, 1, "speech");
    const upstream = await fetch(
      `${ELEVENLABS_BASE}/convai/conversation/get_signed_url?agent_id=${encodeURIComponent(agentId)}`,
      { headers: { "xi-api-key": apiKey }, redirect: "error", signal: AbortSignal.timeout(15000) },
    );
    if (!upstream.ok) {
      const errText = await upstream.text().catch(() => "");
      logger.warn({ status: upstream.status, errText: errText.slice(0, 200) }, "Signed URL failed");
      return void res.status(502).json({ error: "Voice-Session fehlgeschlagen" });
    }
    const data = (await upstream.json()) as { signed_url?: string };
    res.json({ signedUrl: data.signed_url ?? null, agentId });
  } catch (err) {
    logger.error({ err }, "Voice session error");
    recordDebugEvent("public/voice-session", err);
    res.status(500).json({ error: "Voice-Session failed" });
  }
});

// GPT LIVE (public widget) – – — — – —— SDP and an imprint capability arrive at the browser, never
// API keys. The server ends public sessions after 180 seconds, regardless of the browser.
router.post("/public/live-session", async (req, res) => {
  if (!requireWidgetOrigin(req, res)) return;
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
    const basePrompt = await buildPublicSystemPrompt();
    const instructions = localizedCopy.instructionsSpeakNaturalGermanShortEasy(`${basePrompt}`);
    const session = await createLiveWebRtcSession({
      sdp, instructions, visibility: "public", allowTools: false,
    });
    if (res.destroyed) {
      await closeLiveSession(session.sessionId, session.closeToken);
      return;
    }
    res.json({
      sdp: session.sdp, sessionId: session.sessionId, closeToken: session.closeToken,
      model: session.model, voice: session.voice,
    });
  } catch (err) {
    logger.error({ err }, "Public Live Session Error");
    recordDebugEvent("public/live-session", err);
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

    if (!wantsStream) {
      await reserveDirectAttempt("openai", PUBLIC_MODEL, 300, "portfolio");
      const response = await openai.chat.completions.create({
        model: PUBLIC_MODEL,
        max_completion_tokens: 300,
        messages: messagesForModel,
      }, {maxRetries:0});
      recordUsage(PUBLIC_MODEL, response.usage, "openai", "portfolio");
      const text = response.choices[0]?.message?.content ?? "";
      if (!text.trim()) {
        const lastUserMsg = String(convo[convo.length - 1]?.content ?? "").slice(0, 200);
        recordDebugEvent(
          "public/llm",
          localizedCopy.emptyResponseOpenAiModel(`${PUBLIC_MODEL}`, `${response.choices[0]?.finish_reason}`) +
            `nachrichten=${messagesForModel.length}, letzte_user_message="${lastUserMsg}")`,
        );
      }
      return void res.json({
        id,
        object: "chat.completion",
        created,
        model,
        choices: [
          { index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" },
        ],
        usage: {
          prompt_tokens: response.usage?.prompt_tokens ?? 0,
          completion_tokens: response.usage?.completion_tokens ?? 0,
          total_tokens: response.usage?.total_tokens ?? 0,
        },
      });
    }

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders();

    const chunk = (delta: Record<string, unknown>, finish: string | null = null) =>
      res.write(
        `data: ${JSON.stringify({
          id,
          object: "chat.completion.chunk",
          created,
          model,
          choices: [{ index: 0, delta, finish_reason: finish }],
        })}\n\n`,
      );

    chunk({ role: "assistant" });

    await reserveDirectAttempt("openai", PUBLIC_MODEL, 300, "portfolio");
    const stream = await openai.chat.completions.create({
      model: PUBLIC_MODEL,
      max_completion_tokens: 300,
      messages: messagesForModel,
      stream: true,
      stream_options: { include_usage: true },
    }, {maxRetries:0});

    let receivedAnyContent = false;
    let lastFinishReason: string | null | undefined;
    for await (const ev of stream) {
      if (ev.usage) recordUsage(PUBLIC_MODEL, ev.usage, "openai", "portfolio");
      const delta = ev.choices[0]?.delta?.content;
      if (delta) {
        receivedAnyContent = true;
        chunk({ content: delta });
      }
      if (ev.choices[0]?.finish_reason) lastFinishReason = ev.choices[0].finish_reason;
    }

    if (!receivedAnyContent) {
      const lastUserMsg = String(convo[convo.length - 1]?.content ?? "").slice(0, 200);
      recordDebugEvent(
        "public/llm",
        localizedCopy.emptyStreamOpenAiModel(`${PUBLIC_MODEL}`, `${lastFinishReason}`) +
          `nachrichten=${messagesForModel.length}, letzte_user_message="${lastUserMsg}")`,
      );
    }

    chunk({}, "stop");
    res.write("data: [DONE]\n\n");
    res.end();
  } catch (err) {
    logger.error({ err }, "Custom LLM error");
    const rawMessage = err instanceof Error ? err.message : String(err);
    const baseUrl = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL ?? "(Standard: https://api.openai.com/v1)";
    recordDebugEvent("public/llm", `${rawMessage} (model="${PUBLIC_MODEL}", baseURL="${baseUrl}")`);
    if (!res.headersSent) {
      res.status(500).json({ error: "LLM failed" });
    } else {
      res.write("data: [DONE]\n\n");
      res.end();
    }
  }
});

export default router;

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { merkeVerbrauch } from "../lib/ai/model-client";
import { Router } from "express";
import type { Request, Response } from "express";
import type OpenAI from "openai";
import { db } from "@workspace/db";
import { memoriesTable } from "@workspace/db";
import { desc, eq } from "drizzle-orm";
import { openai } from "@workspace/integrations-openai-ai";
import { buildPublicSystemPrompt } from "../lib/public-prompt";
import { anfrageVonWebsite } from "../lib/melden";
import { logger } from "../lib/logger";
import { gleicherToken } from "../middlewares/schutz";
import { recordDebugEvent } from "../lib/debug-log";
import { createLiveWebRtcSession, closeLiveSession } from "../lib/ai/live-session";
import { erstelleRateLimiter } from "../lib/client-ip";
import { websiteChatPrompt, angebotAbschnitt, KONTAKTKARTE_TOOL, bereinigeKontaktkarte } from "../lib/vertrieb";
import { faktenFilter } from "../lib/faktenpruefung";
import { merkeFund, zaehleAntwort } from "../lib/tagesbericht";

const router = Router();

// Schnelles Modell für das öffentliche Widget (Besucher erwarten
// Antworten in Sekundenbruchteilen); per Env auf ein anderes Modell umstellbar.
/*
 * gpt-4o-mini war die Voreinstellung — ein Modell, das bei einem langen
 * Vertriebsleitfaden Anweisungen schlechter haelt. gpt-4.1-mini ist gleich
 * schnell beim ersten Token und laeuft bereits als Ersatzmodell im Router,
 * ist also im Konto freigeschaltet. Per Env weiter frei waehlbar.
 */
const PUBLIC_MODEL = process.env.LUKAS_PUBLIC_MODEL?.trim() || "gpt-4.1-mini";
const VERTRIEBS_CHAT_MODEL = process.env.LUKAS_VERTRIEBS_CHAT_MODEL?.trim() || PUBLIC_MODEL;
const PUBLIC_FALLBACK_MODEL = process.env.LUKAS_PUBLIC_FALLBACK_MODEL?.trim() || "gpt-4o-mini";

const ELEVENLABS_BASE = "https://api.elevenlabs.io/v1";

// ── Rate-Limit pro Besucher ────────────────────────────────────────────────
// Die Adresse kommt aus lib/client-ip.ts: nur Koepfe, die Railway bzw.
// Cloudflare selbst setzen. Der fruehere erste X-Forwarded-For-Eintrag war vom
// Absender frei waehlbar und hebelte die Grenze aus.
const rateLimit = erstelleRateLimiter();

// ── ORIGIN-PRÜFUNG (nur fürs Browser-Widget, nicht für den ElevenLabs-Custom-
// LLM-Endpoint — der wird server-seitig von ElevenLabs aufgerufen und hat
// keinen Browser-Origin; der ist stattdessen über ELEVENLABS_LLM_TOKEN
// geschützt) ─────────────────────────────────────────────────────────────
// Origin/Referer sind von einem nicht-Browser-Client fälschbar — das stoppt
// also keinen gezielten Angreifer mit curl, aber verhindert das versehentliche
// oder böswillige Einbetten des Widgets auf einer fremden Webseite (der
// Hauptfall, den ein Origin-Check abdecken soll). Zusammen mit dem Rate-Limit
// oben ergibt das einen sinnvollen Kostenschutz.
// LUKAS_WIDGET_HOSTS: kommagetrennte Hostnamen der eigenen Website(s), auf
// denen das persoenliche Widget (Text und Sprache) laufen darf.
const ALLOWED_WIDGET_HOSTS = [
  ...(process.env.LUKAS_WIDGET_HOSTS ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean),
  "localhost", "127.0.0.1",
];

// LUKAS_VERTRIEBS_CHAT_ORIGINS: kommagetrennte Origins (https://…) der
// Firmen-Website mit dem Vertriebs-Textchat. Sprach-Endpunkte behalten ihre
// eigene Host-Liste. Prompt: lib/vertrieb.ts (gemeinsam mit dem Telefon).
const VERTRIEBS_CHAT_ORIGINS = new Set(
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
  res.status(403).json({ error: "Origin nicht erlaubt" });
  return false;
}

// ── TOKEN-CHECK (Diagnose, kein Login noetig) ──────────────────────────────
// Zeigt NIE den echten Wert, nur einen Fingerabdruck (Laenge, erstes/letztes
// Zeichen, Leerzeichen/Anfuehrungszeichen-Warnung) -- damit man im Browser
// vergleichen kann, was der Server tatsaechlich als Wert sieht, ohne
// Railway-Logs zu brauchen. Deckt beide Tokens ab, da Railways
// Variablen-Editor bei beiden schon einen Zeilenumbruch angehaengt hat.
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

// Kurzer, günstiger Zusatz-Call NACH der eigentlichen Antwort: schlägt EINE
// natürliche Folgefrage vor, passend zum gerade geführten Austausch — nicht
// generisch, sondern spezifisch auf das an, was Lukas gerade beantwortet hat.
// Fehler hier dürfen den Chat nie kaputt machen (siehe .catch am Call-Ort).
async function suggestFollowUp(
  convo: OpenAI.Chat.Completions.ChatCompletionMessageParam[],
  answer: string,
): Promise<string | null> {
  const lastUser = convo[convo.length - 1];
  const resp = await openai.chat.completions.create({
    model: PUBLIC_MODEL,
    max_completion_tokens: 40,
    messages: [
      {
        role: "system",
        content:
          "Du schlägst EINE kurze, natürliche Folgefrage vor (max. 12 Wörter), die ein Website-Besucher als " +
          "Nächstes an Lukas stellen könnte — passend zum gerade geführten Austausch, nicht generisch. " +
          "Antworte NUR mit der Frage selbst (keine Anführungszeichen, kein Präfix), in derselben Sprache " +
          "wie das Gespräch (Deutsch oder Englisch).",
      },
      { role: "user", content: `Besucher fragte: "${lastUser?.content ?? ""}"` },
      { role: "assistant", content: answer.slice(0, 800) },
    ],
  });
  merkeVerbrauch(PUBLIC_MODEL, resp.usage, "openai", "portfolio");
  const suggestion = resp.choices[0]?.message?.content?.trim() ?? "";
  return suggestion.length > 0 && suggestion.length < 160 ? suggestion : null;
}

// ── PUBLIC CHAT (SSE) ──────────────────────────────────────────────────────
// Stateless: der Client schickt die bisherige Konversation mit.
router.post("/public/chat", async (req, res) => {
  const vertriebsChat = VERTRIEBS_CHAT_ORIGINS.has(req.headers.origin ?? "");
  try {
    if (!vertriebsChat && !requireWidgetOrigin(req, res)) return;
    if (!rateLimit(req, 20, 5 * 60 * 1000, "chat")) {
      return void res.status(429).json({ error: "Zu viele Anfragen — kurz warten." });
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

    const systemPrompt = vertriebsChat ? websiteChatPrompt() : await buildPublicSystemPrompt();
    const model = vertriebsChat ? VERTRIEBS_CHAT_MODEL : PUBLIC_MODEL;
    const quelle = "portfolio" as const;

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();

    /*
     * Stabiler Praefix + fester Cache-Schluessel: der Vertriebsleitfaden ist
     * fuer alle Besucher byte-gleich, also wird er nach dem ersten Aufruf aus
     * dem Cache gelesen — billiger UND schneller beim ersten Token.
     *
     * Ersatzmodell nur, solange noch nichts gestreamt ist: danach wuerde ein
     * zweiter Anlauf eine halbe Antwort doppeln.
     */
    const anfrage = (m: string) => openai.chat.completions.create({
      model: m,
      max_completion_tokens: 400,
      messages: [{ role: "system", content: systemPrompt }, ...convo],
      ...(vertriebsChat ? { tools: [KONTAKTKARTE_TOOL], tool_choice: "auto" as const, parallel_tool_calls: false } : {}),
      prompt_cache_key: vertriebsChat ? "lukas-vertriebs-chat" : "lukas-widget-chat",
      stream: true,
      stream_options: { include_usage: true },
    });
    let verwendet = model;
    let stream;
    try {
      stream = await anfrage(model);
    } catch (err) {
      if (PUBLIC_FALLBACK_MODEL === model) throw err;
      logger.warn({ err, model }, "Oeffentlicher Chat: Ersatzmodell");
      recordDebugEvent("public/chat", err);
      verwendet = PUBLIC_FALLBACK_MODEL;
      stream = await anfrage(PUBLIC_FALLBACK_MODEL);
    }

    /*
     * Faktenpruefung: Saetze gehen erst hinaus, wenn sie vollstaendig sind und
     * jede Zahl mit Preis-, Prozent- oder Fristbezug eine Quelle hat
     * (freigegebenes Wissen oder die Worte des Besuchers). Sonst ersetzt ein
     * ehrlicher Satz die Zusage. Siehe faktenpruefung.ts.
     */
    // Im Verkaufs-Chat zaehlt nur das Firmenwissen als Quelle, nicht der
    // Leitfaden: dessen Beispielzahlen ("5 Minuten") sind keine Zusagen.
    const filter = faktenFilter(
      [vertriebsChat ? angebotAbschnitt("web") : systemPrompt, ...convo.filter((m) => m.role === "user").map((m) => String(m.content))],
      (fund) => merkeFund("web", fund, true),
    );
    let full = "";
    let werkzeugArgumente = "";
    let werkzeugName = "";
    const sende = (text: string) => {
      if (!text) return;
      full += text;
      res.write(`data: ${JSON.stringify({ content: text })}\n\n`);
    };
    for await (const chunk of stream) {
      if (chunk.usage) merkeVerbrauch(verwendet, chunk.usage, "openai", quelle);
      const delta = chunk.choices[0]?.delta;
      if (delta?.content) sende(filter.push(delta.content));
      for (const call of delta?.tool_calls ?? []) {
        if (call.function?.name) werkzeugName = call.function.name;
        if (call.function?.arguments) werkzeugArgumente += call.function.arguments;
      }
    }
    sende(filter.ende());
    if (full.trim()) zaehleAntwort("web");

    // Die Karte hat keine Wirkung auf dem Server — das Widget zeigt sie, der
    // Besucher schickt sie selbst ueber das Kontaktformular der Website ab.
    if (vertriebsChat && werkzeugName === KONTAKTKARTE_TOOL.function.name) {
      let karte = null;
      try { karte = bereinigeKontaktkarte(JSON.parse(werkzeugArgumente || "{}")); } catch { /* ungueltig: keine Karte */ }
      if (karte) {
        if (!full.trim()) {
          full = kartenSatz(convo[convo.length - 1].content as string);
          res.write(`data: ${JSON.stringify({ content: full })}\n\n`);
        }
        res.write(`data: ${JSON.stringify({ kontaktkarte: karte })}\n\n`);
      }
    }

    if (full.trim()) {
      res.write(`data: ${JSON.stringify({ answerComplete: true })}\n\n`);
      if (!vertriebsChat) {
        const suggestion = await suggestFollowUp(convo, full).catch(() => null);
        if (suggestion) res.write(`data: ${JSON.stringify({ suggestion })}\n\n`);
      }
    }

    res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
    res.end();
  } catch (err) {
    logger.error({ err }, "Public chat error");
    recordDebugEvent("public/chat", err);
    // Der Grund steht in der Diagnose. Besucher bekommen keine internen
    // Fehlertexte (Modellnamen, Anbieter-Antworten, Pfade).
    if (!res.headersSent) {
      res.status(500).json({ error: "Chat failed" });
    } else {
      res.write(`data: ${JSON.stringify({ error: "Stream failed" })}\n\n`);
      res.end();
    }
  }
});

/** Satz zur Karte, falls das Modell nur das Werkzeug aufgerufen hat. */
function kartenSatz(letzteNachricht: string): string {
  if (/\b(the|and|please|website|price|call)\b/i.test(letzteNachricht)) return "I've put your details together — check them and send them off.";
  if (/\b(el|la|que|por favor|precio|llamada)\b/i.test(letzteNachricht)) return "He preparado tus datos: revísalos y envíalos.";
  return "Ich habe deine Angaben zusammengestellt — prüf sie kurz und schick sie ab.";
}

// ── PUBLIC TTS (ElevenLabs proxy, Streaming) ───────────────────────────────
// Der Key bleibt auf dem Server; der Browser bekommt nur den Audio-Stream.
// GET-Variante erlaubt `new Audio(url)` → progressives Abspielen während des
// Downloads (erster Ton deutlich früher als beim Blob-Download).
async function streamTts(text: string, res: Response): Promise<void> {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) {
    return void res.status(503).json({ error: "TTS nicht konfiguriert (ELEVENLABS_API_KEY fehlt)" });
  }
  if (!text.trim()) return void res.status(400).json({ error: "text required" });

  const voiceId = process.env.ELEVENLABS_VOICE_ID ?? "JBFqnCBsd6RMkjVDRZzb";
  const upstream = await fetch(
    `${ELEVENLABS_BASE}/text-to-speech/${voiceId}/stream?optimize_streaming_latency=3&output_format=mp3_22050_32`,
    {
      method: "POST",
      headers: {
        "xi-api-key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        text,
        // Flash v2.5: ~75ms Modell-Latenz — die schnellste natürliche Stimme
        model_id: process.env.ELEVENLABS_MODEL_ID ?? "eleven_flash_v2_5",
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
      return void res.status(429).json({ error: "Zu viele Anfragen — kurz warten." });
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
      return void res.status(429).json({ error: "Zu viele Anfragen — kurz warten." });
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

// ── VOICE-SESSION (ElevenLabs Agents, Legacy) ──────────────────────────────
// widget.js ruft das seit der Umstellung auf OpenAI Realtime (siehe
// /public/realtime-session unten) nicht mehr auf. Bleibt bestehen, falls
// ElevenLabs Agents als Stimme später wieder gebraucht werden.
// Liefert dem Widget eine signed_url für private Agents (Key bleibt hier).
router.get("/public/voice-session", async (req, res) => {
  try {
    if (!requireWidgetOrigin(req, res)) return;
    if (!rateLimit(req, 20, 5 * 60 * 1000, "voice")) {
      return void res.status(429).json({ error: "Zu viele Anfragen — kurz warten." });
    }
    const apiKey = process.env.ELEVENLABS_API_KEY;
    const agentId =
      (typeof req.query.agent_id === "string" ? req.query.agent_id : undefined) ??
      process.env.ELEVENLABS_AGENT_ID;
    if (!apiKey || !agentId) {
      return void res.status(404).json({ error: "Voice-Session nicht konfiguriert" });
    }
    const upstream = await fetch(
      `${ELEVENLABS_BASE}/convai/conversation/get_signed_url?agent_id=${encodeURIComponent(agentId)}`,
      { headers: { "xi-api-key": apiKey }, signal: AbortSignal.timeout(15000) },
    );
    if (!upstream.ok) {
      const errText = await upstream.text().catch(() => "");
      logger.warn({ status: upstream.status, errText: errText.slice(0, 200) }, "Signed-URL fehlgeschlagen");
      return void res.status(502).json({ error: "Voice-Session fehlgeschlagen" });
    }
    const data = (await upstream.json()) as { signed_url?: string };
    res.json({ signedUrl: data.signed_url ?? null, agentId });
  } catch (err) {
    logger.error({ err }, "Voice-Session error");
    recordDebugEvent("public/voice-session", err);
    res.status(500).json({ error: "Voice-Session failed" });
  }
});

// ── GPT LIVE (öffentliches Widget) ─────────────────────────────────────────
// SDP und eine Auflege-Capability gelangen zum Browser, niemals API-Keys.
// Ausschließlich öffentlicher Kontext; keine Werkzeuge. Der Server beendet
// öffentliche Sitzungen nach 180 Sekunden unabhängig vom Browser.
router.post("/public/live-session", async (req, res) => {
  if (!requireWidgetOrigin(req, res)) return;
  const sdp = req.body?.sdp;
  if (typeof sdp !== "string" || sdp.length > 64_000 ||
      !/^v=0\r?\n/.test(sdp) || !/(?:^|\r?\n)m=audio /.test(sdp) || sdp.includes("\0")) {
    return void res.status(400).json({ error: "Gültiges Audio-SDP erforderlich." });
  }
  if (!rateLimit(req, 15, 5 * 60 * 1000, "live")) {
    return void res.status(429).json({ error: "Zu viele Anfragen — kurz warten." });
  }
  res.setHeader("Cache-Control", "no-store");
  try {
    const basePrompt = await buildPublicSystemPrompt();
    const instructions = `SPRACHAUSGABE: Sprich natürliches Deutsch in kurzen, gut verständlichen Sätzen.

${basePrompt}`;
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
    logger.error({ err }, "Public-Live-Session error");
    recordDebugEvent("public/live-session", err);
    if (!res.headersSent && !res.destroyed) {
      res.status(502).json({ error: "Sprachverbindung derzeit nicht verfügbar." });
    }
  }
});

router.post("/public/live-session/:sessionId/close", async (req, res) => {
  if (!requireWidgetOrigin(req, res)) return;
  const sessionId = req.params.sessionId;
  const closeToken = req.body?.closeToken;
  if (typeof sessionId !== "string" || !sessionId || sessionId.length > 256 ||
      typeof closeToken !== "string" || closeToken.length < 32 || closeToken.length > 128) {
    return void res.status(400).json({ error: "Ungültige Sitzung." });
  }
  res.setHeader("Cache-Control", "no-store");
  try {
    const closed = await closeLiveSession(sessionId, closeToken);
    res.sendStatus(closed ? 204 : 404);
  } catch (err) {
    logger.error({ err }, "Public-Live-Session close error");
    res.status(502).json({ error: "Sprachverbindung konnte nicht beendet werden." });
  }
});

router.post("/public/realtime-session", (_req, res) => {
  res.status(410).json({ error: "Sprachfunktion aktualisiert — bitte die Seite neu laden." });
});

// ── ANFRAGEN VON DER WEBSITE ───────────────────────────────────────────────
// Die Website des Betreibers (z. B. /anfrage) schickt das ausgefuellte Formular hierher, und es
// erscheint im Dashboard unter "Meldungen".
//
// Warum ueberhaupt hierher und nicht per E-Mail: eine Mail hat keinen Zustand.
// Sie ist gelesen oder ungelesen, sie geht im Postfach unter, und ob eine
// Anfrage noch unbeantwortet ist, sieht man ihr nicht an. Eine Meldung ist
// OFFEN, bis Betreiber geantwortet hat — genau die Eigenschaft, die eine Anfrage
// braucht.
//
// Auth: Bearer ANFRAGE_TOKEN. Kein Origin-Check, denn der Aufrufer ist die
// Server-Route der Website, nicht der Browser des Besuchers — es gibt also
// gar keinen Origin. Der Token liegt auf beiden Seiten als Env-Variable und
// erreicht den Browser nie.
const PROJEKTARTEN = [
  "Komplett neue Website",
  "Bestehende Website überarbeiten",
  "Automatisierung",
  "Sichtbarkeit erhöhen",
] as const;

router.post("/public/anfrage", async (req, res) => {
  try {
    const token = process.env.ANFRAGE_TOKEN?.trim();
    if (!token) {
      recordDebugEvent("public/anfrage", "ANFRAGE_TOKEN fehlt — 503 an Aufrufer");
      return void res.status(503).json({ error: "Anfrage-Eingang nicht konfiguriert (ANFRAGE_TOKEN fehlt)" });
    }
    const header = req.headers.authorization;
    const provided = header?.startsWith("Bearer ") ? header.slice(7).trim() : undefined;
    if (!gleicherToken(provided, token)) {
      recordDebugEvent(
        "public/anfrage",
        `401 Unauthorized — Bearer-Header ${header ? "vorhanden, aber falscher Token" : "fehlt komplett"}`,
      );
      return void res.status(401).json({ error: "Unauthorized" });
    }

    // Grosszuegig: die Website drosselt bereits pro Besucher-IP, und die
    // Anfragen kommen hier alle von derselben Server-Adresse an. Die Grenze
    // faengt nur den Fall ab, dass dort etwas kaputtgeht und im Kreis sendet.
    if (!rateLimit(req, 60, 60 * 60 * 1000, "anfrage")) {
      return void res.status(429).json({ error: "Rate limit" });
    }

    const body = req.body ?? {};
    const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
    const name = str(body.name, 120);
    const email = str(body.email, 200);
    const nachricht = str(body.nachricht ?? body.message, 5000);
    const firma = str(body.firma ?? body.company, 160);
    const quelle = str(body.quelle ?? body.source, 200);
    const projektartRoh = str(body.projektart ?? body.projectType, 120);

    if (!name || !email || !nachricht) {
      return void res.status(422).json({ error: "name, email und nachricht sind Pflicht" });
    }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(email)) {
      return void res.status(422).json({ error: "E-Mail ungültig" });
    }

    // Auf die bekannte Liste zurueckfuehren, statt Freitext zu uebernehmen:
    // der Betreff wird daraus gebaut, und ein fremder String darin macht die
    // Meldungsliste unlesbar.
    const projektart =
      PROJEKTARTEN.find((p) => p.toLowerCase() === projektartRoh.toLowerCase()) ?? "Anfrage ohne Projektart";

    const row = await anfrageVonWebsite({ name, email, projektart, firma, nachricht, quelle });
    res.status(201).json({ ok: true, id: row.id });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error({ err }, "Anfrage konnte nicht gespeichert werden");
    recordDebugEvent("public/anfrage", message);
    res.status(500).json({ error: "Anfrage konnte nicht gespeichert werden" });
  }
});

// ── CUSTOM LLM für ElevenLabs Agents (OpenAI-kompatibel) ───────────────────
// Der ElevenLabs-Agent nutzt diesen Endpoint als Gehirn → er spricht mit
// Lukas' Persona, Stimmung und kuratierten public-Memories.
// Auth: Bearer ELEVENLABS_LLM_TOKEN (in der ElevenLabs-Konsole als API-Key
// des Custom LLM eintragen).
router.post("/public/llm/v1/chat/completions", async (req, res) => {
  try {
    // .trim(): Railways Variablen-Editor haengt beim Speichern manchmal einen
    // Zeilenumbruch an (siehe LUKAS_API_TOKEN-Fix) — hier aus demselben Grund
    // toleriert.
    const token = process.env.ELEVENLABS_LLM_TOKEN?.trim();
    if (!token) {
      recordDebugEvent("public/llm", "ELEVENLABS_LLM_TOKEN fehlt — 503 an Aufrufer");
      return void res.status(503).json({ error: "Custom LLM nicht konfiguriert (ELEVENLABS_LLM_TOKEN fehlt)" });
    }
    const header = req.headers.authorization;
    const provided = header?.startsWith("Bearer ") ? header.slice(7).trim() : undefined;
    if (!gleicherToken(provided, token)) {
      recordDebugEvent(
        "public/llm",
        `401 Unauthorized — Bearer-Header ${header ? "vorhanden, aber falscher Token" : "fehlt komplett"}`,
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

    // Fremde System-Prompts (Agent-Konfiguration) als Zusatzkontext, Rest als Verlauf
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
    const systemPrompt = `${basePrompt}

DU SPRICHST GERADE (Sprach-Konversation über ElevenLabs):
- Antworte SEHR kurz: 1-2 gesprochene Sätze. Keine Listen, kein Markdown, keine Emojis.
- Natürliche gesprochene Sprache, wie am Telefon.
${extraSystem ? `\nZUSATZKONTEXT DES VOICE-AGENTEN:\n${extraSystem}` : ""}`;

    const messagesForModel: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
      { role: "system", content: systemPrompt },
      ...convo,
    ];

    const id = `chatcmpl-lukas-${Date.now()}`;
    const created = Math.floor(Date.now() / 1000);
    const model = "lukas";
    const wantsStream = req.body?.stream !== false;

    if (!wantsStream) {
      const response = await openai.chat.completions.create({
        model: PUBLIC_MODEL,
        max_completion_tokens: 300,
        messages: messagesForModel,
      });
      merkeVerbrauch(PUBLIC_MODEL, response.usage, "openai", "portfolio");
      const text = response.choices[0]?.message?.content ?? "";
      if (!text.trim()) {
        const lastUserMsg = String(convo[convo.length - 1]?.content ?? "").slice(0, 200);
        recordDebugEvent(
          "public/llm",
          `Leere Antwort von OpenAI (model=${PUBLIC_MODEL}, finish_reason=${response.choices[0]?.finish_reason}, ` +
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

    const stream = await openai.chat.completions.create({
      model: PUBLIC_MODEL,
      max_completion_tokens: 300,
      messages: messagesForModel,
      stream: true,
      stream_options: { include_usage: true },
    });

    let receivedAnyContent = false;
    let lastFinishReason: string | null | undefined;
    for await (const ev of stream) {
      if (ev.usage) merkeVerbrauch(PUBLIC_MODEL, ev.usage, "openai", "portfolio");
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
        `Leerer Stream von OpenAI (model=${PUBLIC_MODEL}, finish_reason=${lastFinishReason}, ` +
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

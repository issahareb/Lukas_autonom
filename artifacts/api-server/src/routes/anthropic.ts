// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { runTeamBatch as runToolBatch } from "../lib/team-batch";
import { abschlussNachrichten, gestoppteAntwort, ohneScheinaufrufe } from "../lib/abschluss-verlauf";
import { skippedForCooldown, FailedAttempts, validateToolCall } from "../lib/tool-batch";
import { unsupportedClaims, checkFinalAnswer, correctionHint, selectFinalAnswer, type ToolOutcome } from "../lib/action-receipts";
import { withWorkProgress, workProgressContext, workProgressTask, planWorkBatch, startWorkStep, finishWorkStep, workProgressStatus } from "../lib/work-progress";
import { istMisserfolg } from "../lib/werkzeug-ergebnis";
import { eskalierteRoute } from "../../../../lib/lukas-core/src/modell/eskalation";
import { aktuellerAuftragId, markiereAuftrag, mitVerbrauchsAuftrag, auftragsStatus } from "../lib/verbrauch-auftrag";
import { zugangsFehler, werkzeugeNachFehler, gesperrteWerkzeugNamen, discoveredToolNames, mergeDiscoveredTools } from "../lib/werkzeug-auswahl";
import { Router } from "express";
import type OpenAI from "openai";
import { db } from "@workspace/db";
import { conversations, messages, attachments as attachmentsTable } from "@workspace/db";
import { eq, desc, asc, and, isNull } from "drizzle-orm";
import { allLukasTools, executeLukasTool } from "../lib/lukas-tools";
import { ownerCallGrantFromMessage } from "../lib/owner-call-grant";
import { nimmBilder, entwerteAlteBilder } from "../lib/bildablage";
import { BILD_HINWEIS, werkzeugbildNachricht } from "../../../../lib/lukas-core/src/modell/medien";
import { merkeErfahrung, merkeBewertung } from "../lib/lernen";
import { abnahmeAusChatBewertung } from "../lib/verbrauch-fallstudie";
import { fuehleWerkzeug } from "../lib/emotion-engine";
import { maybeReflect } from "../lib/reflection";
import { buildSystemPrompt } from "../lib/system-prompt";
import { logger } from "../lib/logger";
import { recordDebugEvent } from "../lib/debug-log";
import { attachmentKind } from "./attachments";
import { extractVideoFrames } from "../lib/video-frames";
import { markCurrentInput } from "../lib/memory-evidence";
import { betreiberName } from "../lib/betreiber";
import { rememberAssistantMessage, rememberUserMessage } from "../lib/conversation-memory";
import { routeLukasModel, previousRoutingTask, activeRoutingTask } from "../lib/ai/model-router";
import { callLukasModel } from "../lib/ai/model-client";
import type { StromDelta } from "../../../../lib/lukas-core/src/modell/strom";
import { selbstbild } from "../lib/selbstbild";
import { MAX_WEITER_HINWEISE, WEITER_HINWEIS, wirktUnfertig } from "../lib/weiterarbeiten";
import { renderLukasVoice } from "../lib/ai/voice-renderer";
import type { ToolStep } from "@workspace/db";
import type { Response } from "express";
import { ensureResultReader } from "../lib/result-reader";
import { Arbeitsschleife } from "../lib/arbeitsschleife";
import { withChatCancellation, stoppWuensche, laufendeZuege, stopConversationWork } from "../lib/chat-work-state";
import { sendeEreignis } from "../lib/instanz-bus";
import { toolStep } from "../lib/tool-step";

import { mitRueckfrageKontext, rueckfrageRoutingText } from "../lib/frage-betreiber";

const router = Router();

/*
 * Who really stopped? A closed socket does NOT say that. The stop button closes it, but so does a
 * cell phone hole, as well as an accessed screen or a railway deploy in the middle of the train. As
 * long as both were treated the same way, every radio hole has thrown away minutes of work, so a
 * very express signal: the button calls up its own route, only what is in it is a stop.
 */

/*
 * What trains are really running. The client can't know by itself. If it goes off its line — changed
 * tab, closed screen, wireless hole — "the server is still working" looks just like "the server's
 * finished and the response was lost." So far, he's been advising, ask for two minutes, then give
 * up, and a train that reads a dozen files takes longer than two minutes — and then it said, "Reload
 * the page," even though Lukas was still working. No one has to guess with that information.
 * Consciously in memory and not in the database: the question is "THIS process is working on it",
 * and a restart answers no anyway - then the train really does not run anymore.
 */

router.post("/anthropic/conversations/:id/stop", (req, res) => {
  const id = parseInt(req.params.id);
  if (!Number.isFinite(id)) return void res.status(400).json({ error: "id ungültig" });
  stopConversationWork(id);
  // If the train is running on another instance, the stop must also arrive there.
  void sendeEreignis({ art: "stopp", conversationId: id });
  logger.info({ conversationId: id }, "Stop from the operator");
  res.json({ ok: true });
});


/*
 * One step, as the operator should see him. So far, the chat only "[ execute_command]" went through
 * — the name of the tool and nothing else. What command Lukas sent, what he asked a subagent and
 * what came back was nowhere visible. It is deliberately generous: a tool result can be an entire
 * website, and it belongs neither in the line nor in the database. 4000 characters are enough to
 * understand what happened.
 */

/** First line of an error, short enough for a feeling note. */
function kuerzeGrund(text: string): string {
  return text.split("\n")[0].slice(0, 200);
}


function zeigeSchritt(
  tool: string,
  input: Record<string, unknown>,
  result: string,
  ok: boolean,
  ms: number,
  sende: (nutzlast: unknown) => void,
): ToolStep {
  const schritt = toolStep(tool, input, result, ok, ms);
  // Get out immediately, so you can already see what he just did while watching.
  sende({ step: schritt });
  return schritt;
}

router.get("/anthropic/conversations", async (_req, res) => {
  try {
    const rows = await db.select().from(conversations).orderBy(desc(conversations.createdAt));
    res.json(rows.map((c) => ({ ...c, createdAt: c.createdAt.toISOString() })));
  } catch {
    res.status(500).json({ error: "Failed to get conversations" });
  }
});

router.post("/anthropic/conversations", async (req, res) => {
  try {
    const { title } = req.body;
    if (!title) return void res.status(400).json({ error: "title required" });
    const [row] = await db.insert(conversations).values({ title }).returning();
    res.status(201).json({ ...row, createdAt: row.createdAt.toISOString() });
  } catch {
    res.status(500).json({ error: "Failed to create conversation" });
  }
});

router.get("/anthropic/conversations/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const [conv] = await db.select().from(conversations).where(eq(conversations.id, id));
    if (!conv) return void res.status(404).json({ error: "Conversation not found" });
    const msgs = await db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, id))
      .orderBy(asc(messages.createdAt));
    const seit = laufendeZuege.get(id);
    res.json({
      ...conv,
      createdAt: conv.createdAt.toISOString(),
      messages: msgs.map((m) => ({ ...m, createdAt: m.createdAt.toISOString() })),
      // So that the surface can continue to ask, instead of giving up after two minutes while Lukas
      // is still working.
      laeuft: seit !== undefined,
      laeuftSeit: seit !== undefined ? new Date(seit).toISOString() : null,
    });
  } catch {
    res.status(500).json({ error: "Failed to get conversation" });
  }
});

router.delete("/anthropic/conversations/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const [conv] = await db.select().from(conversations).where(eq(conversations.id, id));
    if (!conv) return void res.status(404).json({ error: "Conversation not found" });
    await db.delete(conversations).where(eq(conversations.id, id));
    res.status(204).end();
  } catch {
    res.status(500).json({ error: "Failed to delete conversation" });
  }
});

/*
 * Operator's thumb on a response. Only on Lukas' own responses in this conversation; the note at
 * "down" lands as a correction in the prompt (lib/lernen.ts, operatorcorrection text).
 */
router.post("/anthropic/conversations/:id/messages/:messageId/feedback", async (req, res) => {
  try {
    const id = Number(req.params.id);
    const messageId = Number(req.params.messageId);
    const gut = req.body?.gut;
    const notiz = typeof req.body?.notiz === "string" ? req.body.notiz : "";
    if (!Number.isInteger(id) || !Number.isInteger(messageId) || typeof gut !== "boolean") {
      return void res.status(400).json({ error: "gut (boolean) erforderlich" });
    }
    const [msg] = await db.select().from(messages).where(eq(messages.id, messageId));
    if (!msg || msg.conversationId !== id || msg.role !== "assistant") {
      return void res.status(404).json({ error: "Antwort nicht gefunden" });
    }
    await merkeBewertung({ conversationId: id, messageId, gut, notiz });
    // In addition, count as acceptance of the order; if this fails, the evaluation remains stored anyway.
    await abnahmeAusChatBewertung(id, messageId, msg.createdAt, gut, notiz)
      .catch(err => logger.warn({ err: err instanceof Error ? err.message : "unbekannt" }, "Acceptance not booked"));
    res.status(204).end();
  } catch (err) {
    logger.warn({ err }, "Assessment not stored");
    res.status(500).json({ error: "Bewertung nicht gespeichert" });
  }
});

router.get("/anthropic/conversations/:id/messages", async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const msgs = await db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, id))
      .orderBy(asc(messages.createdAt));
    res.json(msgs.map((m) => ({ ...m, createdAt: m.createdAt.toISOString() })));
  } catch {
    res.status(500).json({ error: "Failed to get messages" });
  }
});

type AttachmentRow = typeof attachmentsTable.$inferSelect;

async function buildAttachmentParts(
  rows: AttachmentRow[],
  text: string,
): Promise<OpenAI.Chat.Completions.ChatCompletionContentPart[]> {
  const parts: OpenAI.Chat.Completions.ChatCompletionContentPart[] = [];
  if (text.trim()) parts.push({ type: "text", text });

  for (const row of rows) {
    const kind = attachmentKind(row.mimeType, row.filename);
    if (kind === "image") {
      parts.push({ type: "image_url", image_url: { url: `data:${row.mimeType};base64,${row.data}` } });
    } else if (kind === "pdf") {
      parts.push({
        type: "file",
        file: { filename: row.filename, file_data: `data:${row.mimeType};base64,${row.data}` },
      });
    } else if (kind === "text") {
      const decoded = Buffer.from(row.data, "base64").toString("utf-8");
      const clipped = decoded.length > 30000 ? decoded.slice(0, 30000) + "\n\n[... gekürzt]" : decoded;
      parts.push({ type: "text", text: `Datei "${row.filename}":\n\n${clipped}` });
    } else if (kind === "video") {
      const extracted = await extractVideoFrames(row.data, row.filename);
      if (extracted.ok) {
        const duration = extracted.durationSeconds
          ? `${extracted.durationSeconds.toFixed(1)} Sekunden`
          : "unbekannter Länge";
        parts.push({
          type: "text",
          text:
            `[Video "${row.filename}" (${duration}): daraus ${extracted.frames.length} gleichmäßig ` +
            `verteilte Standbilder in zeitlicher Reihenfolge. Du siehst KEIN durchgehendes Video ` +
            `und hörst KEINEN Ton — zwischen zwei Bildern kann etwas passieren, das du nicht ` +
            `siehst. Beschreibe nur, was tatsächlich zu sehen ist.]`,
        });
        for (const frame of extracted.frames) {
          parts.push({ type: "image_url", image_url: { url: `data:image/jpeg;base64,${frame}` } });
        }
      } else {
        // The specific reason belongs here, not only in the log: otherwise Lukas is in the chat and
        // speculates about file paths and permissions, instead of saying what is really broken.
        parts.push({
          type: "text",
          text:
            `[Video "${row.filename}" (${Math.round(row.sizeBytes / 1024)} KB) wurde angehängt, ` +
            `aber die Einzelbild-Extraktion ist fehlgeschlagen. Grund: ${extracted.reason} ` +
            `Du kannst das Video nicht auswerten — nenne {{BETREIBER}} genau diesen Grund, erfinde ` +
            `keinen Inhalt und spekuliere nicht über Dateipfade oder Berechtigungen. ` +
            `Das ist ein Serverproblem, kein Problem mit seiner Datei.]`,
        });
      }
    } else {
      parts.push({
        type: "text",
        text:
          `[Datei "${row.filename}" (${row.mimeType}, ${Math.round(row.sizeBytes / 1024)} KB) ` +
          `wurde angehängt, dieses Format kannst du nicht lesen. Sag das ehrlich.]`,
      });
    }
  }
  return parts;
}

// The old /anthropic path remains composed of compatibility grounds. Internally, it is
// provider-dependent. Special model outputs are NOT streamed directly to the UI; only the uniform
// Lukas output layer is visible.
router.post("/anthropic/conversations/:id/messages", async (req, res) => mitVerbrauchsAuftrag("chat", Number(req.params.id), async () => {
  const turnStartedAt = Date.now();
  /*
   * Signs of life on the line. That's why Lukas did not respond sporadically. On this route, the
   * answer is NOT streamed token by token — it ends up going out in a piece. So, between the last
   * tool and the finished answer, not a single byte flows for minutes. Every proxy before that
   * (Cloudflare caps silent for about 100 seconds) considers the connection dead and closes it. And
   * then nothing came up in the chat, and because it wasn't until the end of the text that you write
   * to the database, the response was gone after the reload, and short answers came through, long
   * ago — just that sporadic. The browser ignores lines that start with ":".
   */
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let laufendeId: number | null = null;
  try {
    const convId = parseInt(req.params.id);
    const { content } = req.body;
    if (!content) return void res.status(400).json({ error: "content required" });
    try { markiereAuftrag(String(content), req.body.fallstudie); }
    catch { auftragsStatus("abgebrochen"); return void res.status(400).json({ error: "Ungültige Fallstudie: serie, fall und abnahme erforderlich." }); }
    res.setHeader("X-Lukas-Auftrag", aktuellerAuftragId() ?? "");
    // This route is behind lukasAuth. Never mint this capability from model output.
    const ownerCallGrant = ownerCallGrantFromMessage(String(content));

    const [conv] = await db.select().from(conversations).where(eq(conversations.id, convId));
    if (!conv) return void res.status(404).json({ error: "Conversation not found" });

    return await withWorkProgress(`conversation:${convId}`, String(content), async () => {
    // From here he works – regardless of whether the line holds.
    laufendeId = convId;
    stoppWuensche.delete(convId);
    const schleife = new Arbeitsschleife();
    laufendeZuege.set(convId, Date.now());

    /*
     * From here, the line is open — IMMEDIATELY. Before that, there were five waits between the
     * request and this place: save message, assign attachments, build system prompt (which gets
     * reminders from the database), load history, and even ffmpeg for a video. All this time, not a
     * single byte went out — no headers, no sign of life — the browser sat there waiting, and if the
     * network wobbled at that moment, the connection was gone before it even got right. Therefore:
     * Headers out and Heartbeat start BEFORE the preliminary work begins.
     */
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    // Nginx and relatives buffer text/event stream and release everything at once only at the end –
    // then the Heartbeat sucks nothing.
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();

    /*
     * Node brings its own alarm clock: server.requestTimeout is set to 5 minutes by default and then
     * cuts the connection — no matter how hard work is done. For an agent who researches and builds,
     * this is no exception, but the normal case. So for this route.
     */
    req.setTimeout(0);
    res.setTimeout(0);

    heartbeat = setInterval(() => {
      if (!res.writableEnded) res.write(": ping\n\n");
    }, 10000);

    const [userMessage] = await db
      .insert(messages)
      .values({ conversationId: convId, role: "user", content })
      .returning();
    // HTTP headers only acknowledge the stream; this acknowledges persisted input.
    if (!res.writableEnded) res.write(`data: ${JSON.stringify({ savedMessageId: userMessage.id })}\n\n`);
    markCurrentInput(userMessage.id, betreiberName(), String(content));
    rememberUserMessage(String(content), "dashboard");

    const pendingAttachments = await db
      .update(attachmentsTable)
      .set({ messageId: userMessage.id })
      .where(and(eq(attachmentsTable.conversationId, convId), isNull(attachmentsTable.messageId)))
      .returning();

    const history = await db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, convId))
      .orderBy(asc(messages.createdAt));
    const routingInput = rueckfrageRoutingText(history, String(content), convId);
    const previousUserText = previousRoutingTask(history, String(content));
    const routingTask = workProgressTask(activeRoutingTask(routingInput, previousUserText));
    const systemPrompt = await buildSystemPrompt(routingTask.slice(0, 1000), { routingTask }) + workProgressContext();

    let expression = "neutral";
    for (const message of history) for (const step of (message.steps ?? []) as ToolStep[]) {
      if (!step.ok || !["set_expression", "mcp_call"].includes(step.tool)) continue;
      try { const result = JSON.parse(step.result); if (result.ok === true && result.surface === "lukas-web-chat" && ["neutral","happy","sad","angry","frustrated","surprised","curious","sleepy","wink"].includes(result.expression)) expression = result.expression; } catch {}
    }
    const convo: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
      { role: "system", content: systemPrompt + `\n${selbstbild(routeLukasModel({ userText: routingInput, previousUserText: routingTask, hasAttachments: pendingAttachments.length > 0, attachmentKinds: pendingAttachments.map((a) => attachmentKind(a.mimeType, a.filename)), usedTools: [], iteration: 1 }))}\nAktueller sichtbarer Gesichtsausdruck dieses Webchats: ${expression}.` },
      ...history.map((m) => ({ role: m.role as "user" | "assistant", content: mitRueckfrageKontext(m, convId) })),
    ];

    if (pendingAttachments.length > 0) {
      const parts = await buildAttachmentParts(pendingAttachments, String(content));
      convo[convo.length - 1] = { role: "user", content: parts };
    }

    const internalDraftPieces: string[] = [];
    // What the tools on this train really delivered — the proof for each “is out” message
    // (lib/action-receipts.ts).
    const ausgaenge: ToolOutcome[] = [];
    let letzteRunde = "";
    let belegGeprueft = false;
    let weiterHinweise = 0;
    // Difficulty of this train for the optional premium escalation (eskalation.ts).
    let fehlrunden = 0;
    let eskaliertAuf: string | null = null;
    const usedTools: string[] = [];
    const blockedTools = new Set<string>();
    const discoveredNames = new Set<string>();
    const schritte: ToolStep[] = [];
    const attachmentKinds = pendingAttachments.map((a) => attachmentKind(a.mimeType, a.filename));

    /*
     * Cancellation and loss of connection are NOT the same. stopped operator has pressed the button
     * (own route above). -> Stop work. connectionway The line is dead — radio gap, screen closed,
     * deploy. -> DO NOT stop. Work to the end and save the response; operator sees it at the next
     * load, only writing to the dead line turns out.
     */
    let verbindungWeg = false;
    res.on("close", () => {
      if (!res.writableEnded) {
        verbindungWeg = true;
        logger.info({ conversationId: convId }, "Connection away – Lukas continues to work");
      }
    });

    const gestoppt = () => stoppWuensche.has(convId);
    let expired = false;
    const outOfTime = () => expired || schleife.remainingMs() <= 0;
    const stopTools = () => gestoppt() || outOfTime();
    const deadlineNotice = "Aufgabenfrist erreicht. Der Zwischenstand ist ungeprüft.";
    const sende = (nutzlast: unknown) => {
      if (!verbindungWeg && !res.writableEnded) {
        res.write(`data: ${JSON.stringify(nutzlast)}\n\n`);
      }
    };

    /*
     * Read live: Answer text Token for token (delta), thought path of the model (think), new start
     * in the replacement model or correction round (restart). Thoughts of a round are stored as a
     * "thought" step BEFORE their tool steps - so the workflow remains in the correct order even
     * after reloading.
     */
    let rundenGedanken: string[] = [];
    const onDelta = (d: StromDelta) => {
      if (d.art === "neu") sende({ neustart: true });
      else if (d.art === "denken") { if (d.text) { rundenGedanken.push(d.text); sende({ denken: d.text }); } }
      else if (d.text) sende({ delta: d.text });
    };
    const gedankenAblegen = (zwischentext?: string) => {
      const text = [rundenGedanken.join("").trim(), zwischentext?.trim() ?? ""].filter(Boolean).join("\n\n");
      rundenGedanken = [];
      if (text) schritte.push({ tool: "gedanke", input: "", result: text.length > 8000 ? text.slice(0, 8000) + "\n\n[…]" : text, ok: true, ms: 0 });
    };

    /*
     * No fixed lap number. If he needs 15 pages or 20 commands, he makes 15 pages and 20 commands.
     * In-circle running helps him with a hint, no brakes — see lib/work loop.ts.
     */
    let nochAmArbeiten = true;
    let unterbrochen: string | undefined;
    // It comes true once a tool has delivered an image — then the router has to choose a model with
    // eyes, even if the operator himself has not taken anything.
    let bilderGesehen = false;
    let bildFehlt = false;
    const failedAttempts = new FailedAttempts();
    let angeboteneTools = await allLukasTools(routingTask, undefined, { stabilKey: `chat-${convId}` });
    while (schleife.darfWeiter() && !gestoppt()) {
      const iteration = schleife.naechsteRunde();
      const route = routeLukasModel({
        userText: routingInput,
        previousUserText: routingTask,
        hasAttachments: pendingAttachments.length > 0 || bilderGesehen,
        attachmentKinds: bilderGesehen ? [...attachmentKinds, "image"] : attachmentKinds,
        usedTools,
        iteration,
      });
      // Heavy task and allowed by the operator: the strongest model for the rest of the train.
      const premium = eskalierteRoute(route, { fehlrunden, weiterHinweise, runde: iteration });
      if (premium) {
        const spec = `${premium.provider}:${premium.model}`;
        if (eskaliertAuf !== spec) {
          eskaliertAuf = spec;
          logger.info({ conversationId: convId, von: `${route.provider}:${route.model}`, auf: spec, grund: premium.reason }, "Escalation to premium model");
          schritte.push({ tool: "gedanke", input: "", result: `Schwere Aufgabe (${premium.reason.replace(/^Eskalation \(|\)$/g, "")}) — ich wechsle auf ${spec}.`, ok: true, ms: 0 });
          sende({ denken: `Wechsle auf ${spec} — die Aufgabe ist schwer.` });
        }
      }
      const rundenRoute = premium ?? route;

      // Only a long result due for compaction needs a task-local reader.
      angeboteneTools = await ensureResultReader(angeboteneTools, blockedTools, convo, allLukasTools);
      if (stopTools()) break;
      sende({ runde: iteration });
      const result = await withChatCancellation(convId, signal => callLukasModel({
        signal,
        quelle: "chat",
        cacheKey: `lukas-${convId}`,
        route: rundenRoute,
        tools: angeboteneTools,
        messages: convo,
        onDelta,
      }), schleife.remainingMs());
      if (gestoppt()) break;
      if (!result || outOfTime()) {
        expired = true;
        break;
      }
      const genutzt = result.route ?? rundenRoute;
      if (result.ausgelasseneWerkzeugbilder) bildFehlt = true;
      sende({ modell: `${genutzt.provider}:${genutzt.model}` });

      schleife.verbucht(result.usage);
      if (result.toolCalls.length === 0) {
        const unbelegt = belegGeprueft ? [] : unsupportedClaims(result.content, ausgaenge);
        unterbrochen = gestoppteAntwort(result);
        if (unterbrochen) {
          workProgressStatus("interrupted");
          break;
        }
        if (!result.content?.trim()) break;
        if (unbelegt.length && schleife.darfWeiter() && !gestoppt()) {
          // One correction round. Validate the final wording again before sending.
          belegGeprueft = true;
          sende({ neustart: true });
          logger.warn({ conversationId: convId, unbelegt, usedTools }, "Success reporting without tool proof — correction round");
          recordDebugEvent("erfolgsbeleg", `Unbelegt: ${unbelegt.join(", ")}`);
          convo.push({ role: "assistant", content: result.content });
          convo.push({ role: "system", content: correctionHint(unbelegt) });
          continue;
        }
        // Sounds like "not finished yet, as next ...": on the same train (lib/continue working.ts).
        if (weiterHinweise < MAX_WEITER_HINWEISE && schleife.darfWeiter() && !gestoppt() && wirktUnfertig(result.content) && schleife.allowContinuation(result.content ?? "")) {
          weiterHinweise++;
          logger.info({ conversationId: convId, weiterHinweise }, "Answer sounds unfinished – continue working");
          sende({ zwischen: true });
          gedankenAblegen(result.content);
          convo.push({ role: "assistant", content: result.content });
          convo.push({ role: "system", content: WEITER_HINWEIS });
          continue;
        }
        if (result.content) internalDraftPieces.push(result.content);
        letzteRunde = result.content;
        nochAmArbeiten = false;
        break;
      }
      if (result.content) internalDraftPieces.push(result.content);
      if (result.content?.trim()) sende({ zwischen: true });
      gedankenAblegen(result.content);

      convo.push({
        role: "assistant",
        content: result.content || null,
        tool_calls: result.toolCalls.map((tc) => ({
          id: tc.id,
          type: "function" as const,
          function: { name: tc.name, arguments: tc.arguments },
        })),
      });

      // Only after the results: nothing can stand between call and result, otherwise the API rejects
      // the entire call.

      const hinweise: Array<{role: "system"; content: string}> = [];

      await planWorkBatch(result.toolCalls);
      const toolMessages = await runToolBatch(result.toolCalls, async (toolCall) => {
        let message: OpenAI.Chat.Completions.ChatCompletionMessageParam;
        usedTools.push(toolCall.name);
        sende({ tool: toolCall.name });

        const checked = validateToolCall(toolCall, angeboteneTools, failedAttempts);
        if ("error" in checked) {
          await finishWorkStep(toolCall, checked.error);
          schritte.push(zeigeSchritt(toolCall.name, {}, checked.error, false, 0, sende));
          return { role: "tool" as const, tool_call_id: toolCall.id, content: checked.error };
        }
        const input = checked.input;
        const begonnen = Date.now();
        await startWorkStep(toolCall);
        if (stopTools()) {
          const cancelled = "Abgebrochen — Werkzeug wurde nicht ausgeführt.";
          await finishWorkStep(toolCall, cancelled, "cancelled");
          return { role: "tool" as const, tool_call_id: toolCall.id, content: cancelled };
        }
        try {
          const toolResult = await executeLukasTool(toolCall.name, input, {
            rawUserMessage: String(content),
            turnStartedAt,
            conversationId: convId,
            ownerCallGrant,
          });
          await finishWorkStep(toolCall, toolResult);
          ausgaenge.push({ name: toolCall.name, ergebnis: String(toolResult) });
          message = { role: "tool", tool_call_id: toolCall.id, content: checked.hinweis ? `${toolResult}\n\n${checked.hinweis}` : toolResult };
          // Remember output — see lib/lernen.ts. No model call, no interpretation, just what
          // happened.
          void merkeErfahrung({
            werkzeug: toolCall.name,
            eingabe: input,
            ergebnis: toolResult,
            conversationId: convId,
          });
          void fuehleWerkzeug({
            werkzeug: toolCall.name,
            eingabe: input,
            gelungen: !istMisserfolg(toolResult),
            runde: iteration,
          });
          schritte.push(
            zeigeSchritt(toolCall.name, input, toolResult, !istMisserfolg(toolResult), Date.now() - begonnen, sende),
          );
        } catch (err) {
          logger.warn({ err, tool: toolCall.name }, "Lukas tool failed");
          const grund = `Fehler: ${err instanceof Error ? err.message : String(err)}`;
          failedAttempts.observeError(toolCall, err);
          const remainingTools = werkzeugeNachFehler(angeboteneTools, toolCall.name, err);
          for (const name of gesperrteWerkzeugNamen(toolCall.name, err)) blockedTools.add(name);
          angeboteneTools = remainingTools;
          if (zugangsFehler(toolCall.name, err)) {
            auftragsStatus("blockiert");
            hinweise.push({ role: "system", content: "Ein Werkzeug wurde aufgerufen, sein Zugang ist jedoch blockiert. Nenne die konkrete Ursache aus dem Werkzeugergebnis und die fehlende Voraussetzung. Behaupte nicht, das Werkzeug sei grundsätzlich nicht vorhanden oder der Versuch sei nicht erfolgt. Keine Wiederholung oder sachfremde Reparaturversuche; andere unabhängige Teilaufträge mit ihren verfügbaren Werkzeugen weiterführen." });
          }
          /*
           * That's exactly what was missing: failed tools were in Railways Log, which nobody reads,
           * and NOT in the diagnosis that Lukas can look at. Therefore, he could neither notice nor
           * report that browse_page failed on the same container twenty times.
           */
          recordDebugEvent(`tool:${toolCall.name}`, err);
          await finishWorkStep(toolCall, grund, true);
          message = {
            role: "tool",
            tool_call_id: toolCall.id,
            content: grund,
          };
          void merkeErfahrung({
            werkzeug: toolCall.name,
            eingabe: input,
            ergebnis: kuerzeGrund(grund),
            gelungen: false,
            conversationId: convId,
          });
          schritte.push(
            zeigeSchritt(toolCall.name, input, grund, false, Date.now() - begonnen, sende),
          );
          if (toolCall.name !== "feel") {
            // The situation decides what becomes of it — see lib/bewertung.ts.
            void fuehleWerkzeug({
              werkzeug: toolCall.name,
              eingabe: input,
              gelungen: false,
              grund: kuerzeGrund(grund),
              runde: iteration,
            });
          }
        }
        return message;
      }, { stopped: stopTools });
      // A partial batch must never be resubmitted as a complete tool exchange.
      if (stopTools()) break;
      convo.push(...toolMessages);
      const answers = toolMessages.map(message => String(message.content ?? ""));
      const failures = answers.map(text => istMisserfolg(text));
      // Measure time after tool execution so a slow tool cannot leave a stale deadline hint.
      hinweise.push(...schleife.hinweise(result.toolCalls), ...failedAttempts.record(result.toolCalls, failures, answers));
      fehlrunden = failures.length > 0 && failures.every(Boolean) && !answers.every(skippedForCooldown) ? fehlrunden + 1 : 0;
      if (result.toolCalls.some(call => call.name === "mcp_find_tool")) {
        const ids = new Set(result.toolCalls.filter(call => call.name === "mcp_find_tool").map(call => call.id));
        for (const message of toolMessages) if (message.role === "tool" && ids.has(message.tool_call_id)) {
          for (const name of discoveredToolNames(String(message.content))) if (discoveredNames.size < 8) discoveredNames.add(name);
        }
        if (discoveredNames.size) angeboteneTools = mergeDiscoveredTools(angeboteneTools, await allLukasTools(undefined, [...discoveredNames]), blockedTools);
      }

      /*
       * Submit screenshots from this round — AFTER all tool results, otherwise the API will reject
       * the call. From now on, this train is considered image-containing so that the router switches
       * to a model with eyes instead of sending the image to a text model.
       */
      const neueBilder = nimmBilder(convId);
      if (neueBilder.length) entwerteAlteBilder(convo);
      for (const bild of neueBilder) {
        bilderGesehen = true;
        convo.push(werkzeugbildNachricht(bild));
      }

      convo.push(...new Map(hinweise.map(h => [h.content, h])).values());

      if (
        internalDraftPieces.length > 0 &&
        !internalDraftPieces[internalDraftPieces.length - 1].endsWith("\n")
      ) {
        internalDraftPieces.push("\n\n");
      }
    }

    const draft = nochAmArbeiten ? internalDraftPieces.join("").trim() : selectFinalAnswer(internalDraftPieces, letzteRunde);

    /*
     * Stop: no more model call (renderLukasVoice would be exactly that). What has been created until
     * then is still stored - otherwise the next turn starts without any trace.
     */
    const saveStoppedTurn = async () => {
      auftragsStatus("abgebrochen");
      workProgressStatus("cancelled");
      stoppWuensche.delete(convId);
      if (draft || schritte.length) {
        await db.insert(messages).values({
          conversationId: convId,
          role: "assistant",
          content: `${draft}\n\n[Von dir gestoppt.]`,
          steps: schritte.length ? schritte : null,
        });
      }
      logger.info({ conversationId: convId, usedTools }, "Chat stopped by the operator");
      if (!res.writableEnded) res.end();
    };
    if (gestoppt()) return await saveStoppedTurn();

    /*
     * If he was still in the middle of the work when he reached the upper limit, the answer is
     * missing — not because something is broken, but because no text is created in a tool round.
     * Without tools, he has nothing left to say but what he found out. That's exactly what happened
     * with "fetch_url, web_search, execute_command × 6": eight rounds of work, and the chat got
     * nothing.
     */
    let abschluss = nochAmArbeiten ? "" : draft;
    if (nochAmArbeiten && !unterbrochen && outOfTime()) {
      workProgressStatus("interrupted");
      unterbrochen = deadlineNotice;
    }
    if (nochAmArbeiten && !unterbrochen) {
      workProgressStatus("interrupted");
      logger.info(
        { conversationId: convId, usedTools, runden: schleife.rundenZahl },
        "Train ended in the middle of work — graduation without tools",
      );
      try {
        const letzte = await withChatCancellation(convId, signal => callLukasModel({
          signal,
          quelle: "chat",
          cacheKey: `lukas-${convId}`,
          route: routeLukasModel({
            userText: routingInput,
            previousUserText: routingTask,
            hasAttachments: pendingAttachments.length > 0 || bilderGesehen,
            attachmentKinds: bilderGesehen ? [...attachmentKinds, "image"] : attachmentKinds,
            usedTools,
            iteration: schleife.rundenZahl,
          }),
          messages: abschlussNachrichten(convo),
        }), schleife.remainingMs());
        if (gestoppt()) return await saveStoppedTurn();
        if (!letzte || outOfTime()) {
          unterbrochen = deadlineNotice;
        } else {
          schleife.verbucht(letzte.usage);
          if (letzte.ausgelasseneWerkzeugbilder) bildFehlt = true;
          unterbrochen = gestoppteAntwort(letzte);
          if (!unterbrochen && !letzte.toolCalls.length) abschluss = ohneScheinaufrufe(letzte.content || "");
        }
      } catch (err) {
        logger.warn({ err, conversationId: convId }, "Final round failed");
      }
    }

    /*
     * The polish must not cost the answer. renderLukasVoice formulates the draft to Lukas' voice. If
     * this fails, the draft goes out unchanged — it already contains everything, only unpolished.
     * The fact that a formulation step can swallow a finished answer was the design error behind it.
     */
    let fullResponse = unterbrochen ? checkFinalAnswer(unterbrochen, ausgaenge) : "";
    if (abschluss) {
      try {
        const polished = schleife.remainingMs() < 15000 ? abschluss : await withChatCancellation(convId, signal => renderLukasVoice({
          signal,
          systemPrompt,
          conversation: convo,
          draft: abschluss,
        }), schleife.remainingMs());
        if (gestoppt()) return await saveStoppedTurn();
        fullResponse = polished ?? abschluss;
      } catch (err) {
        logger.warn({ err, conversationId: convId }, "Output layer failed");
        recordDebugEvent("chat", err);
      }
      if (!fullResponse.trim()) fullResponse = abschluss;
      fullResponse = checkFinalAnswer(fullResponse, ausgaenge, abschluss);
    }

    /*
     * A blank answer is not a result. Nothing was written and nothing was saved beforehand in the
     * case: in the chat it just remained silent, and after reloading it was the question without an
     * answer — without any indication that anything had happened at all. I'd rather say honestly
     * that nothing came out.
     */
    if (bildFehlt && fullResponse) fullResponse = BILD_HINWEIS + "\n\n" + fullResponse;
    const antwort =
      fullResponse ||
      "Ich habe für diese Nachricht keine Antwort zustande gebracht. Das ist ein Fehler auf " +
        "meiner Seite, nicht deiner — schick sie mir nochmal, und schau bei Diagnose nach, " +
        "was dort steht.";

    if (!fullResponse) {
      auftragsStatus("fehler");
      logger.warn({ conversationId: convId, usedTools }, "Chat with no response ended");
      recordDebugEvent("chat", `Leere Antwort nach Werkzeugen: ${usedTools.join(", ") || "keine"}`);
    }

    sende({ content: antwort });
    gedankenAblegen();
    await db.insert(messages).values({
      conversationId: convId,
      role: "assistant",
      content: antwort,
      // The work steps belong to the answer, not to the fluent stream - otherwise they are gone
      // after reloading.
      steps: schritte.length ? schritte : null,
    });
    if (fullResponse) rememberAssistantMessage(fullResponse, "dashboard");

    sende({ done: true });
    if (!res.writableEnded) res.end();
    maybeReflect();
    });
  } catch (err: unknown) {
    auftragsStatus("fehler");
    logger.error({ err }, "Chat error");
    recordDebugEvent("chat", err);
    /*
     * The reason belonged in the chat, not just in the log. "Stream failed" was worthless to the
     * surface: it only knows content, tool and done and quietly threw away the field.
     */
    const grund = err instanceof Error ? err.message : String(err);
    if (!res.headersSent) {
      res.status(500).json({ error: "Failed to send message", detail: grund });
    } else {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify({ error: grund })}\n\n`);
        res.end();
      }
    }
  } finally {
    if (heartbeat) clearInterval(heartbeat);
    // Must happen in the middle of the train in the event of a crash, otherwise the conversation is
    // considered busy forever and the client asks for eternally.
    if (laufendeId !== null) laufendeZuege.delete(laufendeId);
  }
}));

export default router;

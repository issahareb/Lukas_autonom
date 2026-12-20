// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { runTeamBatch as runToolBatch } from "../lib/team-batch";
import { abschlussNachrichten, gestoppteAntwort, ohneScheinaufrufe } from "../lib/abschluss-verlauf";
import { skippedForCooldown, FailedAttempts, validateToolCall } from "../lib/tool-batch";
import { unbelegteErfolge, pruefeEndantwort, korrekturHinweis, waehleEndantwort, type WerkzeugAusgang } from "../lib/erfolgsbeleg";
import { withWorkProgress, workProgressContext, workProgressTask, planWorkBatch, startWorkStep, finishWorkStep, workProgressStatus } from "../lib/work-progress";
import { istMisserfolg } from "../lib/werkzeug-ergebnis";
import { eskalierteRoute } from "../../../../lib/lukas-core/src/modell/eskalation";
import { aktuellerAuftragId, markiereAuftrag, mitVerbrauchsAuftrag, auftragsStatus } from "../lib/verbrauch-auftrag";
import { protectWorkspaceText } from "../lib/workspace-safety";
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
 * Wer hat wirklich gestoppt?
 *
 * Ein geschlossener Socket sagt das NICHT. Der Stopp-Knopf schliesst ihn, ein
 * Mobilfunkloch aber auch, genauso ein zugegangener Bildschirm oder ein
 * Railway-Deploy mitten im Zug. Solange beides gleich behandelt wurde, hat
 * jedes Funkloch minutenlange Arbeit weggeworfen.
 *
 * Deshalb ein ausdrueckliches Signal: der Knopf ruft eine eigene Route auf.
 * Nur was hier drinsteht, ist ein Stopp.
 */

/*
 * Welche Zuege gerade wirklich laufen.
 *
 * Der Client kann das von sich aus nicht wissen. Faellt seine Leitung weg —
 * Tab gewechselt, Bildschirm zu, Funkloch — sieht "der Server arbeitet noch"
 * genauso aus wie "der Server ist fertig und die Antwort ging verloren".
 * Bisher hat er deshalb geraten: zwei Minuten nachfragen, dann aufgeben. Ein
 * Zug, der ein Dutzend Dateien liest, braucht laenger als zwei Minuten — und
 * genau dann stand da "Lad die Seite neu", obwohl Lukas noch am Arbeiten war.
 *
 * Mit dieser Auskunft muss niemand mehr raten.
 *
 * Bewusst im Speicher und nicht in der Datenbank: die Frage lautet "arbeitet
 * DIESER Prozess gerade daran", und die beantwortet ein Neustart ohnehin mit
 * nein — dann laeuft der Zug naemlich wirklich nicht mehr.
 */

router.post("/anthropic/conversations/:id/stop", (req, res) => {
  const id = parseInt(req.params.id);
  if (!Number.isFinite(id)) return void res.status(400).json({ error: "id ungültig" });
  stopConversationWork(id);
  // Laeuft der Zug auf einer anderen Instanz, muss der Stopp auch dort ankommen.
  void sendeEreignis({ art: "stopp", conversationId: id });
  logger.info({ conversationId: id }, "Stopp vom Betreiber");
  res.json({ ok: true });
});


/*
 * Ein Arbeitsschritt, wie ihn Betreiber sehen soll.
 *
 * Bisher lief im Chat nur "[⚙ execute_command]" durch — der Name des
 * Werkzeugs und sonst nichts. Welchen Befehl Lukas abgesetzt hat, was er einen
 * Subagenten gefragt hat und was zurueckkam, war nirgends sichtbar.
 *
 * Gekuerzt wird bewusst grosszuegig: ein Werkzeugergebnis kann eine ganze
 * Webseite sein, und die gehoert weder in die Leitung noch in die Datenbank.
 * 4000 Zeichen reichen, um zu verstehen, was passiert ist.
 */

/** Erste Zeile eines Fehlers, kurz genug fuer eine Gefuehlsnotiz. */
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
  // Sofort raus, damit man beim Zuschauen schon sieht, was er gerade getan hat.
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
      // Damit die Oberflaeche weiterfragen kann, statt nach zwei Minuten
      // aufzugeben, waehrend Lukas noch arbeitet.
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
 * Betreibers Daumen an einer Antwort. Nur an Lukas' eigenen Antworten in dieser
 * Unterhaltung; die Notiz bei "runter" landet als Korrektur im Prompt
 * (lib/lernen.ts, betreiberKorrekturenText).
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
    // Zusaetzlich als Abnahme des Auftrags zaehlen; scheitert das, bleibt die Bewertung trotzdem gespeichert.
    await abnahmeAusChatBewertung(id, messageId, msg.createdAt, gut, notiz)
      .catch(err => logger.warn({ err: err instanceof Error ? err.message : "unbekannt" }, "Abnahme aus Bewertung nicht gebucht"));
    res.status(204).end();
  } catch (err) {
    logger.warn({ err }, "Bewertung nicht gespeichert");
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
        // Der konkrete Grund gehoert hier hin, nicht nur ins Log: sonst steht
        // Lukas im Chat da und spekuliert ueber Dateipfade und Berechtigungen,
        // statt zu sagen, was wirklich kaputt ist.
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

// Der alte /anthropic-Pfad bleibt aus Kompatibilitaetsgruenden bestehen. Intern
// ist er providerunabhaengig. Spezialmodell-Ausgaben werden NICHT direkt an die
// UI gestreamt; sichtbar ist nur die einheitliche Lukas-Ausgabeschicht.
router.post("/anthropic/conversations/:id/messages", async (req, res) => mitVerbrauchsAuftrag("chat", Number(req.params.id), async () => {
  const turnStartedAt = Date.now();
  /*
   * Lebenszeichen auf der Leitung.
   *
   * Das war der Grund, warum Lukas sporadisch gar nicht geantwortet hat. Auf
   * dieser Route wird die Antwort NICHT tokenweise gestreamt — sie geht am Ende
   * in einem Stueck raus. Zwischen dem letzten Werkzeug und der fertigen Antwort
   * fliesst also minutenlang kein einziges Byte. Jeder Proxy davor (Cloudflare
   * kappt bei rund 100 Sekunden Stille) haelt die Verbindung fuer tot und
   * schliesst sie. Im Chat kam dann nichts an, und weil erst am Ende in die
   * Datenbank geschrieben wird, war die Antwort auch nach dem Neuladen weg.
   *
   * Kurze Antworten kamen durch, lange nicht — genau das "sporadisch".
   *
   * Ein SSE-Kommentar alle 10 Sekunden haelt die Leitung offen. Der Browser
   * ignoriert Zeilen, die mit ":" beginnen.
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
    // Ab hier arbeitet er — und zwar unabhaengig davon, ob die Leitung haelt.
    laufendeId = convId;
    stoppWuensche.delete(convId);
    const schleife = new Arbeitsschleife();
    laufendeZuege.set(convId, Date.now());

    /*
     * Ab hier ist die Leitung offen — und zwar SOFORT.
     *
     * Vorher standen zwischen der Anfrage und dieser Stelle fuenf await:
     * Nachricht speichern, Anhaenge zuordnen, Systemprompt bauen (das holt
     * Erinnerungen aus der Datenbank), Verlauf laden, und bei einem Video sogar
     * ffmpeg. Waehrend dieser ganzen Zeit ging kein einziges Byte raus — keine
     * Kopfzeilen, kein Lebenszeichen. Der Browser sass da und wartete, und wenn
     * das Netz in dem Moment wackelte, war die Verbindung weg, bevor sie
     * ueberhaupt richtig stand.
     *
     * Deshalb: Kopfzeilen raus und Heartbeat starten, BEVOR die Vorarbeit
     * beginnt.
     */
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    // Nginx und Verwandte puffern text/event-stream sonst und geben erst am
    // Ende alles auf einmal frei — dann nuetzt auch der Heartbeat nichts.
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();

    /*
     * Node bringt einen eigenen Wecker mit: server.requestTimeout steht
     * standardmaessig auf 5 Minuten und kappt die Verbindung danach — egal wie
     * fleissig gerade gearbeitet wird. Fuer einen Agenten, der recherchiert und
     * baut, ist das keine Ausnahme, sondern der Normalfall. Fuer DIESE Route
     * also aus.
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
    // Was die Werkzeuge in diesem Zug wirklich geliefert haben — der Beleg
    // fuer jede "ist raus"-Meldung (lib/erfolgsbeleg.ts).
    const ausgaenge: WerkzeugAusgang[] = [];
    let letzteRunde = "";
    let belegGeprueft = false;
    let weiterHinweise = 0;
    // Schwierigkeit dieses Zuges fuer die optionale Premium-Eskalation (eskalation.ts).
    let fehlrunden = 0;
    let eskaliertAuf: string | null = null;
    const usedTools: string[] = [];
    const blockedTools = new Set<string>();
    const discoveredNames = new Set<string>();
    const schritte: ToolStep[] = [];
    const attachmentKinds = pendingAttachments.map((a) => attachmentKind(a.mimeType, a.filename));

    /*
     * Abbruch und Verbindungsverlust sind NICHT dasselbe.
     *
     *   gestoppt        Betreiber hat den Knopf gedrueckt (eigene Route oben).
     *                   -> Arbeit beenden.
     *   verbindungWeg   Die Leitung ist tot — Funkloch, Bildschirm zu, Deploy.
     *                   -> NICHT aufhoeren. Zu Ende arbeiten und die Antwort
     *                      speichern; Betreiber sieht sie beim naechsten Laden.
     *                      Nur das Schreiben in die tote Leitung entfaellt.
     */
    let verbindungWeg = false;
    res.on("close", () => {
      if (!res.writableEnded) {
        verbindungWeg = true;
        logger.info({ conversationId: convId }, "Verbindung weg — Lukas arbeitet weiter");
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
     * Live mitlesen: Antworttext Token fuer Token (delta), Denkweg des Modells
     * (denken), Neubeginn bei Ersatzmodell oder Korrekturrunde (neustart).
     * Text einer Runde, die mit Werkzeugen weitergeht, wird zum
     * Zwischenschritt (zwischen). Gedanken einer Runde werden als Schritt
     * "gedanke" VOR deren Werkzeugschritten abgelegt — so bleibt der
     * Arbeitsverlauf auch nach dem Neuladen in der richtigen Reihenfolge.
     */
    let rundenGedanken: string[] = [];
    const isolated = process.env.LUKAS_ISOLATED_WORKSPACE === "workspace";
    const onDelta = (d: StromDelta) => {
      // A secret may span arbitrary delta boundaries. Only emit the masked
      // complete answer in isolated mode. Progress and done events remain.
      if (isolated) return;
      if (d.art === "neu") sende({ neustart: true });
      else if (d.art === "denken") { if (d.text) { rundenGedanken.push(d.text); sende({ denken: d.text }); } }
      else if (d.text) sende({ delta: d.text });
    };
    const gedankenAblegen = (zwischentext?: string) => {
      if (isolated) return;
      const text = [rundenGedanken.join("").trim(), zwischentext?.trim() ?? ""].filter(Boolean).join("\n\n");
      rundenGedanken = [];
      if (text) schritte.push({ tool: "gedanke", input: "", result: text.length > 8000 ? text.slice(0, 8000) + "\n\n[…]" : text, ok: true, ms: 0 });
    };

    /*
     * Keine feste Rundenzahl. Braucht er 15 Seiten oder 20 Befehle, macht er
     * 15 Seiten und 20 Befehle. Gegen Im-Kreis-Laufen hilft ihm ein Hinweis,
     * keine Bremse — siehe lib/arbeitsschleife.ts.
     */
    let nochAmArbeiten = true;
    let unterbrochen: string | undefined;
    // Wird wahr, sobald ein Werkzeug ein Bild geliefert hat — ab dann muss der
    // Router ein Modell mit Augen waehlen, auch wenn Betreiber selbst nichts
    // angehaengt hat.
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
      // Schwere Aufgabe und vom Betreiber erlaubt: fuer den Rest des Zuges das staerkste Modell.
      const premium = eskalierteRoute(route, { fehlrunden, weiterHinweise, runde: iteration });
      if (premium) {
        const spec = `${premium.provider}:${premium.model}`;
        if (eskaliertAuf !== spec) {
          eskaliertAuf = spec;
          logger.info({ conversationId: convId, von: `${route.provider}:${route.model}`, auf: spec, grund: premium.reason }, "Eskalation auf Premium-Modell");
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
        const unbelegt = belegGeprueft ? [] : unbelegteErfolge(result.content, ausgaenge);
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
          logger.warn({ conversationId: convId, unbelegt, usedTools }, "Erfolgsmeldung ohne Werkzeugbeleg — Korrekturrunde");
          recordDebugEvent("erfolgsbeleg", `Unbelegt: ${unbelegt.join(", ")}`);
          convo.push({ role: "assistant", content: result.content });
          convo.push({ role: "system", content: korrekturHinweis(unbelegt) });
          continue;
        }
        // Klingt nach "noch nicht fertig, als Naechstes …": im selben Zug weiter (lib/weiterarbeiten.ts).
        if (weiterHinweise < MAX_WEITER_HINWEISE && schleife.darfWeiter() && !gestoppt() && wirktUnfertig(result.content) && schleife.allowContinuation(result.content ?? "")) {
          weiterHinweise++;
          logger.info({ conversationId: convId, weiterHinweise }, "Antwort klingt unfertig — weiterarbeiten");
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

      // Erst nach den Ergebnissen einfuegen: zwischen Aufruf und Ergebnis darf
      // nichts stehen, sonst weist die API den ganzen Aufruf zurueck.

      const hinweise: Array<{role: "system"; content: string}> = [];

      await planWorkBatch(result.toolCalls);
      const toolMessages = await runToolBatch(result.toolCalls, async (toolCall) => {
        let message: OpenAI.Chat.Completions.ChatCompletionMessageParam;
        usedTools.push(toolCall.name);
        sende({ tool: protectWorkspaceText(toolCall.name) });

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
          // Ausgang merken — siehe lib/lernen.ts. Kein Modellaufruf, keine
          // Deutung, nur was passiert ist.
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
          const grund = protectWorkspaceText(`Fehler: ${err instanceof Error ? err.message : String(err)}`);
          const diagnostic = isolated ? new Error(grund) : err;
          logger.warn({ err: diagnostic, tool: protectWorkspaceText(toolCall.name) }, "Lukas tool failed");
          failedAttempts.observeError(toolCall, err);
          const remainingTools = werkzeugeNachFehler(angeboteneTools, toolCall.name, err);
          for (const name of gesperrteWerkzeugNamen(toolCall.name, err)) blockedTools.add(name);
          angeboteneTools = remainingTools;
          if (zugangsFehler(toolCall.name, err)) {
            auftragsStatus("blockiert");
            hinweise.push({ role: "system", content: "Ein Werkzeug wurde aufgerufen, sein Zugang ist jedoch blockiert. Nenne die konkrete Ursache aus dem Werkzeugergebnis und die fehlende Voraussetzung. Behaupte nicht, das Werkzeug sei grundsätzlich nicht vorhanden oder der Versuch sei nicht erfolgt. Keine Wiederholung oder sachfremde Reparaturversuche; andere unabhängige Teilaufträge mit ihren verfügbaren Werkzeugen weiterführen." });
          }
          /*
           * Auch ins Fehlerprotokoll, nicht nur ins Log.
           *
           * Genau das hat gefehlt: gescheiterte Werkzeuge standen in Railways
           * Log, das niemand liest, und NICHT in der Diagnose, die Lukas
           * ansehen kann. Deshalb konnte er weder merken noch melden, dass
           * browse_page zwanzigmal am selben Container gescheitert ist.
           */
          recordDebugEvent(`tool:${protectWorkspaceText(toolCall.name)}`, diagnostic);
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
            // Die Lage entscheidet, was daraus wird — siehe lib/bewertung.ts.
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
       * Bildschirmfotos aus dieser Runde nachreichen — erst NACH allen
       * Werkzeugergebnissen, sonst weist die API den Aufruf zurueck. Ab jetzt
       * gilt dieser Zug als bildhaltig, damit der Router auf ein Modell mit
       * Augen umschaltet statt das Bild an ein Textmodell zu schicken.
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

    const draft = nochAmArbeiten ? internalDraftPieces.join("").trim() : waehleEndantwort(internalDraftPieces, letzteRunde);

    /*
     * Gestoppt: kein weiterer Modellaufruf (renderLukasVoice waere genau das).
     * Was bis dahin entstanden ist, wird trotzdem gespeichert — sonst faengt
     * der naechste Turn ohne jede Spur an.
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
      logger.info({ conversationId: convId, usedTools }, "Chat vom Betreiber gestoppt");
      if (!res.writableEnded) res.end();
    };
    if (gestoppt()) return await saveStoppedTurn();

    /*
     * Wenn er beim Erreichen der Obergrenze noch mitten in der Arbeit war,
     * fehlt die Antwort — nicht weil etwas kaputt ist, sondern weil in einer
     * Werkzeugrunde kein Text entsteht.
     *
     * Deshalb hier eine letzte Runde OHNE Werkzeuge. Ohne Werkzeuge bleibt ihm
     * nichts als zu formulieren, was er herausgefunden hat. Genau das war der
     * Fall bei "fetch_url, web_search, execute_command × 6": acht Runden
     * Arbeit, und der Chat bekam nichts.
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
        "Zug endete mitten in der Arbeit — Abschluss ohne Werkzeuge",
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
        logger.warn({ err, conversationId: convId }, "Abschlussrunde fehlgeschlagen");
      }
    }

    /*
     * Die Politur darf die Antwort nicht kosten.
     *
     * renderLukasVoice formuliert den Entwurf zu Lukas' Stimme. Scheitert das,
     * geht der Entwurf unveraendert raus — er enthaelt bereits alles, nur
     * ungeschliffen. Dass ein Formulierungsschritt eine fertige Antwort
     * verschlucken kann, war der Konstruktionsfehler dahinter.
     */
    let fullResponse = unterbrochen ? pruefeEndantwort(unterbrochen, ausgaenge) : "";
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
        logger.warn({ err, conversationId: convId }, "Ausgabeschicht fehlgeschlagen");
        recordDebugEvent("chat", err);
      }
      if (!fullResponse.trim()) fullResponse = abschluss;
      fullResponse = pruefeEndantwort(fullResponse, ausgaenge, abschluss);
    }

    /*
     * Eine leere Antwort ist kein Ergebnis.
     *
     * Vorher wurde in dem Fall nichts geschrieben und nichts gespeichert: im
     * Chat blieb es einfach still, und nach dem Neuladen stand dort die Frage
     * ohne Antwort — ohne jeden Hinweis, dass ueberhaupt etwas passiert ist.
     * Lieber ehrlich sagen, dass nichts herauskam.
     */
    if (bildFehlt && fullResponse) fullResponse = BILD_HINWEIS + "\n\n" + fullResponse;
    fullResponse = protectWorkspaceText(fullResponse);
    const antwort =
      fullResponse ||
      "Ich habe für diese Nachricht keine Antwort zustande gebracht. Das ist ein Fehler auf " +
        "meiner Seite, nicht deiner — schick sie mir nochmal, und schau bei Diagnose nach, " +
        "was dort steht.";

    if (!fullResponse) {
      auftragsStatus("fehler");
      logger.warn({ conversationId: convId, usedTools }, "Chat ohne Antwort beendet");
      recordDebugEvent("chat", `Leere Antwort nach Werkzeugen: ${usedTools.join(", ") || "keine"}`);
    }

    sende({ content: antwort });
    gedankenAblegen();
    await db.insert(messages).values({
      conversationId: convId,
      role: "assistant",
      content: antwort,
      // Die Arbeitsschritte gehoeren an die Antwort, nicht in den fluechtigen
      // Stream — sonst sind sie nach dem Neuladen weg.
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
     * Der Grund gehoert in den Chat, nicht nur ins Log.
     *
     * "Stream failed" war fuer die Oberflaeche wertlos: sie kennt nur content,
     * tool und done und hat das Feld stillschweigend weggeworfen. Ein Fehler sah
     * damit genauso aus wie Schweigen.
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
    // Muss auch bei einem Absturz mitten im Zug passieren, sonst gilt die
    // Unterhaltung fuer immer als beschaeftigt und der Client fragt ewig nach.
    if (laufendeId !== null) laufendeZuege.delete(laufendeId);
  }
}));

export default router;

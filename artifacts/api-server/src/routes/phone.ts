// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { moduleEnabled } from "../lib/modules";
import { routesPhoneMessages as localizedCopy } from "../locales/de";
/*
 * Phone: the webhook for calls and number management. The webhook is deliberately in its own router.
 * It is mounted — like the WhatsApp webhook, for the same reason — BEFORE lukasAuth: OpenAI calls it
 * and can not send a private bearer token. Instead, it is secured by the signed delivery; without a
 * guild signature, nothing happens here.
 */
import multer from "multer";
import { toFile } from "openai";
import { HintTranscripts } from "../lib/ai/hint-transcripts";
import { phoneHint, getActiveCallForHint } from "../lib/phone-notice";
import { Router, type RequestHandler } from "express";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { isTelnyx, telnyxReady, telnyxSignature, telnyxXml, telnyxStatus, checkPhoneContext } from "../lib/telnyx";
import { z } from "zod";
import { db } from "@workspace/db";
import { phoneNumbers } from "@workspace/db";
import { desc, eq } from "drizzle-orm";
import { openai } from "@workspace/integrations-openai-ai";
import { reserveDirectAttempt } from "@workspace/lukas-core/usage/direct-spend";
import {
  acceptCall, rejectCall, numberFromSip, normalize, lastCalls, log, twilioAccess,
  twilioStatus, twilioConfigure, startCall,
} from "../lib/phone";
import { logger } from "../lib/logger";
import { LiveSessionError } from "../lib/ai/live-error";
import { sameToken } from "../middlewares/safeguards";
import { validSmsReference } from "../lib/sms-report";
import { recordInboundSms } from "../lib/sms-inbound";
import { checkSmsDelivery, receiptToken } from "../lib/sms-delivery";
import { SmsInputError, sendSms, listSms, hasSmsCredentials, receiveSms } from "../lib/sms";
import { notifyOperator } from "../lib/notify";
import { recordDebugEvent } from "../lib/debug-log";
import { telnyxStatusInbox, updateCall } from "../lib/phone-status";
import { telnyxRecordingInbox, loadPhoneRecording, PhoneRecordingError } from "../lib/phone-recording";

import { businessCallEnabled, claimBusinessCall, handleBusinessCall, handleBusinessReplay } from "../lib/business-call";
import { handleCallMonitoring, handleMonitorTicket } from "../lib/call-monitor";

export const phoneWebhookRouter = Router();

const phoneModuleGuard: RequestHandler = (req,_res,next) => {
  const sms = /^\/(?:lukas\/)?sms(?:\/|$)/i.test(req.path);
  if (!moduleEnabled(sms ? "sms" : "phone")) return next("router");
  next();
};
phoneWebhookRouter.use(phoneModuleGuard);
phoneWebhookRouter.post("/telefon/telnyx/aufnahme", async (req, res) => {
  const raw = (req as typeof req & { rawBody?: Buffer }).rawBody;
  if (!isTelnyx() || !telnyxSignature(raw, req.get("telnyx-timestamp") ?? "", req.get("telnyx-signature-ed25519") ?? "")) {
    return void res.status(401).send(localizedCopy.invalidSignature);
  }
  const id = typeof req.query.anruf === "string" ? req.query.anruf : "";
  if (!/^[a-f0-9-]{36}$/.test(id)) return void res.status(400).send(localizedCopy.invalidCallId);
  try {
    await telnyxRecordingInbox(req.body ?? {}, id);
    res.status(200).send("ok");
  } catch {
    logger.warn({ route: "telnyx/aufnahme" }, "Recording delivery not yet processed");
    res.status(503).send("Zustellung wiederholen");
  }
});

phoneWebhookRouter.post("/telefon/telnyx/status", async (req, res) => {
  const raw = (req as typeof req & { rawBody?: Buffer }).rawBody;
  if (!isTelnyx() || !telnyxSignature(raw, req.get("telnyx-timestamp") ?? "", req.get("telnyx-signature-ed25519") ?? "")) {
    return void res.status(401).send(localizedCopy.invalidSignature);
  }
  const id = typeof req.query.anruf === "string" ? req.query.anruf : undefined;
  if (id && !/^[a-f0-9-]{36}$/.test(id)) return void res.status(400).send(localizedCopy.invalidCallId);
  try {
    const tracked = await telnyxStatusInbox(req.body ?? {}, id);
    logger.info({ route: "telnyx/status", tracked }, "Telnyx call status processed");
    res.status(200).send("ok");
  } catch (err) {
    logger.warn({ err, route: "telnyx/status" }, "Telnyx call status not yet processed");
    res.status(503).send("Statuszustellung wiederholen");
  }
});

phoneWebhookRouter.post("/telefon/telnyx/texml", async (req, res) => {
  const raw = (req as typeof req & { rawBody?: Buffer }).rawBody;
  if (!telnyxSignature(raw, req.get("telnyx-timestamp") ?? "", req.get("telnyx-signature-ed25519") ?? "")) {
    logger.warn({ route: "telnyx/texml", outcome: "rejected", reason: "invalid_signature", httpStatus: 401 }, "Telnyx-TeXML input rejected");
    return void res.status(401).send(localizedCopy.invalidSignature);
  }
  // A valid signature from another application in this account is not enough.
  const checks = {
    providerSelected: isTelnyx(), configured: telnyxReady(),
    connectionMatches: req.body?.ConnectionId === process.env.TELNYX_APP_ID,
    destinationMatches: req.body?.To === process.env.TELNYX_NUMMER,
  };
  if (!checks.providerSelected || !checks.configured || !checks.connectionMatches || !checks.destinationMatches) {
    logger.warn({ route: "telnyx/texml", outcome: "rejected", reason: "configuration_mismatch", httpStatus: 403, ...checks }, "Telnyx-TeXML input rejected");
    return void res.status(403).type("text/xml").send('<Response><Reject/></Response>');
  }
  try {
    const sourceValue = typeof req.body.From === "string" && /^\+[1-9]\d{5,14}$/.test(req.body.From) ? req.body.From : "";
    res.setHeader("Cache-Control", "no-store");
    const direct = claimBusinessCall(req.body.CallSid);
    if (direct) return void res.type("text/xml").send(direct);
    res.type("text/xml").send(telnyxXml(sourceValue, "eingehend"));
    logger.info({ route: "telnyx/texml", outcome: "xml_returned", httpStatus: 200 }, "Telnyx-TeXML for SIP forwarding");
  } catch {
    logger.warn({ route: "telnyx/texml", outcome: "rejected", reason: "xml_generation_failed", httpStatus: 503 }, "Telnyx-TeXML could not be created");
    res.status(503).type("text/xml").send('<Response><Reject/></Response>');
  }
});

// Provider retries must not accept the same OpenAI call twice.
const processedCalls = new Map<string, number>();
const runningCalls = new Map<string, Promise<void>>();
const LiveIncoming = z.object({
  type: z.literal("live.transport.incoming"),
  data: z.object({
    type: z.literal("sip"),
    session_id: z.string().min(1).max(256).regex(/^[^\x00-\x20\x7f]+$/),
    sip_headers: z.array(z.object({
      name: z.string().max(256), value: z.string().max(8192),
    })).max(128),
  }),
});

// A delivery webhook is a wake-up signal. The provider account must confirm
// the receipt in a separate read-only request before we change any status.
phoneWebhookRouter.post("/sms/delivery", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const expected = receiptToken();
  if (!expected) return void res.sendStatus(404);
  if (typeof req.query.token !== "string" || !sameToken(req.query.token, expected)) return void res.sendStatus(401);
  const reference: unknown = req.body?.message_id;
  if (!validSmsReference(reference)) return void res.sendStatus(400);
  try {
    const result = await checkSmsDelivery({
      reference,
      correlation: req.body?.custom_string,
      recipient: req.body?.to,
    });
    // The response contains no message identifiers, statuses or contacts.
    res.sendStatus(result === "unavailable" || result === "no-report" ? 503 : 204);
  } catch {
    logger.warn("SMS report verification temporarily unavailable");
    res.sendStatus(503);
  }
});

// A configured token and a stable inbound ID let us acknowledge only
// after storing the reply and its notice together. A token authenticates
// the channel. The displayed sender and contents remain untrusted.
phoneWebhookRouter.post("/sms/eingehend", async (req, res) => {
  const expected = process.env.LUKAS_CLICKSEND_WEBHOOK_TOKEN?.trim();
  res.setHeader("Cache-Control", "no-store");
  if (expected && (typeof req.query.token !== "string" || !sameToken(req.query.token, expected))) {
    return void res.status(401).send("Unauthorized");
  }
  if (expected && validSmsReference(req.body?.message_id)) {
    try {
      await recordInboundSms(req.body);
      res.status(200).send("ok");
    } catch {
      logger.warn("Inbound SMS could not be committed");
      res.status(503).send("Temporary storage failure");
    }
    return;
  }

  // Without a verified channel and an ID we cannot safely distinguish
  // a retry from a new reply. Preserve the legacy acknowledgement.
  res.status(200).send("ok");

  try {
    const inbox = await receiveSms((req.body ?? {}) as Record<string, unknown>);
    /*
     * 'Assume', not 'stored': whether we could drop the message is our problem. Arrived it one way
     * or another, and operator should see it — especially in the case of a database scan, because
     * then the message is the only trace.
     */
    if (inbox.angenommen && inbox.stufe !== "gesperrt") {
      await notifyOperator({
        betreff: localizedCopy.betreffCatchSms(`${inbox.nummer}`),
        text: inbox.text,
      }).catch(() => {});
    }
  } catch (err) {
    recordDebugEvent("sms/eingehend", err);
  }
});

phoneWebhookRouter.post("/telefon/eingehend", async (req, res) => {
  const rawBody = (req as typeof req & { rawBody?: Buffer }).rawBody;
  if (!rawBody) return void res.status(400).send(localizedCopy.noBody);
  let event: unknown;
  try {
    // unwrap is asynchronous: only after valid signature and time stamp.
    event = await openai.webhooks.unwrap(rawBody.toString("utf8"), req.headers as Record<string, string>);
  } catch (err) {
    recordDebugEvent("telefon/webhook", err);
    return void res.status(401).send(localizedCopy.invalidSignature);
  }
  if (!event || typeof event !== "object" ||
      (event as { type?: unknown }).type !== "live.transport.incoming") {
    // The same SIP call can also generate a real-time event, accept only live; the first accept
    // decides on the protocol.
    return void res.status(200).send("ignoriert");
  }
  const parsed = LiveIncoming.safeParse(event);
  if (!parsed.success) return void res.status(400).send(localizedCopy.invalidLiveEvent);
  const { session_id: sessionId, sip_headers: headers } = parsed.data.data;
  const nowValue = Date.now();
  for (const [id, time] of processedCalls) {
    if (nowValue - time > 600_000) processedCalls.delete(id);
  }
  if (processedCalls.has(sessionId)) return void res.status(200).send(localizedCopy.alreadyWorked);

  let work = runningCalls.get(sessionId);
  if (!work) {
    if (runningCalls.size >= 100) return void res.status(503).send("kurz erneut versuchen");
    work = (async () => {
      const sourceValue = headers.find(h => h.name.toLowerCase() === "from")?.value ?? "";
      const contextHeader = headers.find(h => h.name.toLowerCase() === "x-lukas-context")?.value ?? "";
      const context = checkPhoneContext(contextHeader);
      if (isTelnyx() && !context) {
        await rejectCall(sessionId, localizedCopy.telnyxCallWithoutValidConversation);
        return;
      }
      const number = context?.nummer ?? numberFromSip(sourceValue);
      try {
        const tier = await acceptCall(sessionId, number, context ?? undefined);
        logger.info({ sessionId, stufe: tier }, "Live call accepted");
      } catch (err) {
        recordDebugEvent("telefon/annehmen", err);
        await log({
          richtung: context?.richtung ?? "eingehend", nummer: number, ergebnis: "fehlgeschlagen",
          detail: localizedCopy.detailLiveAcceptanceConnectionVoiceBackend,
        });
        // After successful acceptance, the manager terminates in the event of connection errors.
        if (err instanceof LiveSessionError && err.accepted) {
          if (context?.richtung === "ausgehend") await updateCall(context.id, { sipStatus: "failed" });
          return;
        }
        // A timeout does not prove that OpenAI did not accept, so it does not reject a call that may
        // have already been made.
        throw err;
      }
    })();
    runningCalls.set(sessionId, work);
  }
  try {
    // First to secure the assumption, then to confirm; simultaneous repetitions wait for the same
    // work and do not trigger a second acceptance.
    await work;
    processedCalls.set(sessionId, Date.now());
    if (processedCalls.size > 2000) {
      processedCalls.delete(processedCalls.keys().next().value!);
    }
    res.status(200).send("ok");
  } catch (err) {
    logger.error({ err, sessionId }, "Live adoption failed");
    res.status(503).send("Annahme fehlgeschlagen; Zustellung wiederholen");
  } finally {
    if (runningCalls.get(sessionId) === work) runningCalls.delete(sessionId);
  }
});

// Management (behind LUKAS_API_TOKEN)

const router = Router();
router.use(phoneModuleGuard);

const serialize = (r: typeof phoneNumbers.$inferSelect) => ({
  id: r.id,
  nummer: r.nummer,
  name: r.name,
  stufe: r.stufe,
  darfAngerufenWerden: r.darfAngerufenWerden,
  mithoerenZustimmung: r.mithoerenZustimmung,
  mithoerenQuelle: r.mithoerenQuelle,
  mithoerenBestaetigtAm: r.mithoerenBestaetigtAm?.toISOString() ?? null,
  aufnahmeZustimmung: r.aufnahmeZustimmung,
  aufnahmeQuelle: r.aufnahmeQuelle,
  aufnahmeBestaetigtAm: r.aufnahmeBestaetigtAm?.toISOString() ?? null,
  notiz: r.notiz,
  zuletztGesehen: r.zuletztGesehen?.toISOString() ?? null,
  createdAt: r.createdAt.toISOString(),
});

router.get("/lukas/telefon", async (_req, res) => {
  try {
    const [numbers, calls] = await Promise.all([
      db.select().from(phoneNumbers).orderBy(desc(phoneNumbers.createdAt)),
      lastCalls(30),
    ]);
    res.json({
      nummern: numbers.map(serialize),
      anrufe: calls.map((a) => ({ ...a, createdAt: a.createdAt.toISOString() })),
      // So that the dashboard can say what is missing instead of silently doing nothing.
      anbieter: isTelnyx() ? "telnyx" : "twilio",
      bereit: {
        businessCall: businessCallEnabled(),
        webhook: Boolean(process.env.OPENAI_WEBHOOK_SECRET),
        anrufen: isTelnyx() ? telnyxReady() : Boolean(twilioAccess() && process.env.TWILIO_NUMMER && process.env.OPENAI_PROJECT_ID),
      },
    });
  } catch (err) {
    logger.error({ err }, "Loading phone numbers failed");
    res.status(500).json({ error: "Failed to load phone numbers" });
  }
});

router.post("/lukas/telefon/business-call", handleBusinessCall);
router.post("/lukas/telefon/business-call/replay", handleBusinessReplay);
router.get("/lukas/telefon/business-call/replay", handleBusinessReplay);
router.delete("/lukas/telefon/business-call/replay", handleBusinessReplay);
router.get("/lukas/telefon/anrufe/:id/live", handleCallMonitoring);
router.post("/lukas/telefon/anrufe/:id/live-ticket", handleMonitorTicket);
router.post("/lukas/telefon/anrufe/:id/hinweis", async (req, res) => {
  try {
    const parsed = z.object({ text: z.string().trim().min(1).max(2000) }).parse(req.body);
    res.json({ message: await phoneHint(Number(req.params.id), parsed.text) });
  } catch (err) { res.status(409).json({ error: err instanceof Error ? err.message : localizedCopy.notificationNotSubmitted }); }
});
const whisperUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 4 * 1024 * 1024, files: 1 } });
const hints = new HintTranscripts();
const whisperBusy = new Set<number>();
router.post("/lukas/telefon/anrufe/:id/einfluestern", (req, res, next) => {
  whisperUpload.single("audio")(req, res, err => err ? res.status(400).json({ error: localizedCopy.voiceRecordingTooLargeInvalid }) : next());
}, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0 || !req.file || req.file.size < 100 || !/^(audio|video)\/(mp4|mpeg|webm|ogg|wav|x-wav)(;|$)/i.test(req.file.mimetype)) {
    return void res.status(400).json({ error: localizedCopy.pleaseIncludeShortSpeechNote });
  }
  if (whisperBusy.has(id) || whisperBusy.size >= 4) return void res.status(429).json({ error: localizedCopy.voiceIndicationStillBeingProcessed });
  whisperBusy.add(id);
  try {
    const call = await getActiveCallForHint(id);
    const upload = req.file;
    const text = await hints.read(req.headers.authorization, id, call.kontextId!, upload.mimetype, upload.buffer, async () => {
      const file = await toFile(upload.buffer, upload.mimetype.includes("mp4") ? "hinweis.mp4" : upload.mimetype.includes("webm") ? "hinweis.webm" : "hinweis.wav", { type: upload.mimetype });
      await reserveDirectAttempt("openai-transcription", "gpt-4o-mini-transcribe", upload.size, "speech");
      const result = await openai.audio.transcriptions.create({ model: "gpt-4o-mini-transcribe", file, language: "de" }, { timeout: 30000, maxRetries: 0 });
      return result.text.trim();
    });
    res.json({ text, message: await phoneHint(id, text) });
  } catch { res.status(409).json({ error: localizedCopy.speechNotProvidedPleaseTry }); }
  finally { whisperBusy.delete(id); }
});


router.get("/lukas/telefon/anrufe/:id/aufnahme", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) return void res.status(400).json({ error: localizedCopy.invalidCallId2 });
  res.setHeader("Cache-Control", "private, no-store");
  try {
    const media = await loadPhoneRecording(id);
    if (!media) return void res.status(404).json({ error: localizedCopy.noRecordingAvailableYet });
    const type = media.headers.get("content-type")?.split(";")[0];
    res.setHeader("Content-Type", type?.startsWith("audio/") ? type : "application/octet-stream");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Disposition", localizedCopy.inlineFilenameCall(`${id}`, `${type?.includes("wav") ? "wav" : "mp3"}`));
    await pipeline(Readable.fromWeb(media.body! as import("node:stream/web").ReadableStream), res);
  } catch (err) {
    logger.warn({ anrufId: id, code: err instanceof PhoneRecordingError ? err.code : "stream_failed",
      httpStatus: err instanceof PhoneRecordingError ? err.httpStatus : undefined }, "Phone recording failed");
    if (!res.headersSent) res.status(502).json({ error: localizedCopy.recordingCouldNotLoadedPlease });
    else res.destroy();
  }
});

/*
 * The same three calls as in the script, with no command line — and without the credentials ending
 * up somewhere they don't belong: the server has them as environment variables anyway.
 */
router.get("/lukas/telefon/telnyx", async (_req, res) => {
  try { res.json(await telnyxStatus()); }
  catch (err) { res.status(502).json({ error: err instanceof Error ? err.message : localizedCopy.telnyxNotReachable }); }
});

router.get("/lukas/telefon/twilio", async (_req, res) => {
  try {
    res.json(await twilioStatus());
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Fehler" });
  }
});

router.post("/lukas/telefon/einrichten", async (req, res) => {
  const number = String((req.body ?? {}).nummer ?? "").trim();
  if (!number.startsWith("+")) {
    return void res.status(400).json({ error: localizedCopy.indicateNumberForm });
  }
  try {
    res.json({ schritte: await twilioConfigure(number) });
  } catch (err) {
    logger.error({ err }, "Twilio facility failed");
    res.status(400).json({ error: err instanceof Error ? err.message : "Fehler" });
  }
});

/*
 * Test call. DO NOT deliberately bypass the approval list — you need to have the number unlocked
 * beforehand, otherwise the dashboard would be a way to bypass the lock it manages itself.
 */
/*
 * SMS. Deliberately, here, and not in your own file: it's the same thing as the phone — a number, a
 * contact, the same block list.
 */
function smsId(value: unknown): number | undefined {
  return typeof value === "string" && /^[1-9]\d{0,9}$/.test(value) && Number(value) <= 2147483647
    ? Number(value) : undefined;
}

router.get("/lukas/sms", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const id = smsId(req.query.id);
  if (req.query.id !== undefined && !id) return void res.status(400).json({ error:"Invalid SMS ID." });
  try {
    const lines = await listSms(50, id);
    res.json({
      bereit: hasSmsCredentials(),
      deliveryWebhookConfigured: Boolean(receiptToken()),
      nachrichten: lines.map(({ deliverySignal: _privateSignal, actionId: _privateAction,
        deliveryReminderMinutes: _privateDelay, ...z }) => ({ ...z, createdAt: z.createdAt.toISOString() })),
    });
  } catch (err) {
    logger.error("SMS list could not be read");
    res.status(500).json({ error: localizedCopy.smsCouldNotLoaded });
  }
});

router.post("/lukas/sms/:id/delivery", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const id = smsId(req.params.id);
  if (!id) return void res.status(400).json({ error:"Invalid SMS ID." });
  try {
    const result = await checkSmsDelivery({ id });
    res.status(result === "ineligible" ? 409 : result === "unavailable" ? 503 : 200).json({ result });
  } catch {
    logger.warn("SMS status check unavailable");
    res.status(503).json({ result:"unavailable" });
  }
});

router.post("/lukas/sms", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const resultValue = await sendSms({
      an: typeof req.body?.an === "string" ? req.body.an : "",
      text: typeof req.body?.text === "string" ? req.body.text : "",
      // Operator typed himself from the dashboard — that’s his own message, not one formulated by
      // Lukas.
      quelle: "dashboard",
    });
    res.status(resultValue.ok ? 200 : 502).json(resultValue);
  } catch (err) {
    if (err instanceof SmsInputError) return void res.status(400).json({ error: err.message });
    logger.warn("Dashboard SMS request failed");
    res.status(503).json({ status:"uncertain" });
  }
});

router.post("/lukas/telefon/testanruf", async (req, res) => {
  const number = String((req.body ?? {}).nummer ?? "").trim();
  if (!number) return void res.status(400).json({ error: localizedCopy.numberMissing });
  try {
    res.json({ meldung: await startCall(number, localizedCopy.meldungTestCallDashboard) });
  } catch (err) {
    logger.error({ err }, "Test call failed");
    res.status(400).json({ error: err instanceof Error ? err.message : "Fehler" });
  }
});

const NumberBody = z.object({
  nummer: z.string().min(4).max(32),
  name: z.string().max(80).optional(),
  stufe: z.enum(["privat", "oeffentlich", "gesperrt"]).optional(),
  darfAngerufenWerden: z.boolean().optional(),
  mithoerenZustimmung: z.boolean().optional(),
  mithoerenQuelle: z.enum(["", "email", "homepage", "schriftlich"]).optional(),
  aufnahmeZustimmung: z.boolean().optional(),
  aufnahmeQuelle: z.enum(["", "email", "homepage", "bestaetigt"]).optional(),
  notiz: z.string().max(300).optional(),
});

function monitorValues(data: Partial<z.infer<typeof NumberBody>>) {
  if (data.mithoerenZustimmung === undefined) return {};
  return { mithoerenZustimmung: data.mithoerenZustimmung,
    mithoerenQuelle: data.mithoerenZustimmung ? data.mithoerenQuelle || "schriftlich" : "",
    mithoerenBestaetigtAm: data.mithoerenZustimmung ? new Date() : null };
}

function recordingValues(data: z.infer<typeof NumberBody> | Partial<z.infer<typeof NumberBody>>) {
  if (data.aufnahmeZustimmung === undefined) return {};
  return { aufnahmeZustimmung: data.aufnahmeZustimmung,
    aufnahmeQuelle: data.aufnahmeZustimmung ? data.aufnahmeQuelle || "bestaetigt" : "",
    aufnahmeBestaetigtAm: data.aufnahmeZustimmung ? new Date() : null };
}

router.post("/lukas/telefon", async (req, res) => {
  const parsed = NumberBody.safeParse(req.body ?? {});
  if (!parsed.success) return void res.status(400).json({ error: localizedCopy.numberRequired });

  const number = normalize(parsed.data.nummer);
  if (number.length < 6) {
    return void res.status(400).json({ error: localizedCopy.doesnTLookLikePhone });
  }

  try {
    // Twice the same number with different levels would be a random result.
    const [existing] = await db
      .select()
      .from(phoneNumbers)
      .where(eq(phoneNumbers.nummer, number))
      .limit(1);
    if (existing) {
      return void res.status(409).json({ error: localizedCopy.numberAlreadyList });
    }

    const [row] = await db
      .insert(phoneNumbers)
      .values({
        nummer: number,
        name: parsed.data.name ?? "",
        stufe: parsed.data.stufe ?? "oeffentlich",
        darfAngerufenWerden: parsed.data.darfAngerufenWerden ?? false,
        ...recordingValues(parsed.data), ...monitorValues(parsed.data),
        notiz: parsed.data.notiz ?? "",
      })
      .returning();
    res.status(201).json(serialize(row));
  } catch (err) {
    logger.error({ err }, "Creating a phone number failed");
    res.status(500).json({ error: "Failed to create" });
  }
});

router.patch("/lukas/telefon/:id", async (req, res) => {
  const id = Number.parseInt(String(req.params.id), 10);
  const parsed = NumberBody.partial().safeParse(req.body ?? {});
  if (!Number.isInteger(id) || !parsed.success) {
    return void res.status(400).json({ error: localizedCopy.invalidityEntry });
  }
  try {
    const { aufnahmeQuelle: _source, mithoerenQuelle: _monitorSource, ...rest } = parsed.data;
    const valuesValue: Record<string, unknown> = { ...rest, ...recordingValues(parsed.data), ...monitorValues(parsed.data) };
    if (typeof parsed.data.nummer === "string") {
      const number = normalize(parsed.data.nummer);
      if (!/^[1-9]\d{5,14}$/.test(number)) return void res.status(400).json({ error: localizedCopy.numberCountryCodeRequired });
      const [previous] = await db.select().from(phoneNumbers).where(eq(phoneNumbers.id, id)).limit(1);
      const [duplicate] = await db.select().from(phoneNumbers).where(eq(phoneNumbers.nummer, number)).limit(1);
      if (duplicate && duplicate.id !== id) return void res.status(409).json({ error: localizedCopy.numberAlreadyList });
      valuesValue.nummer = number;
      if (number !== previous?.nummer && parsed.data.mithoerenZustimmung === undefined) Object.assign(valuesValue, monitorValues({ mithoerenZustimmung: false }));
      if (number !== previous?.nummer && parsed.data.aufnahmeZustimmung === undefined) Object.assign(valuesValue, recordingValues({ aufnahmeZustimmung: false }));
    }
    const [row] = await db
      .update(phoneNumbers)
      .set(valuesValue)
      .where(eq(phoneNumbers.id, id))
      .returning();
    if (!row) return void res.status(404).json({ error: localizedCopy.notFound });
    res.json(serialize(row));
  } catch (err) {
    logger.error({ err }, "Change phone number failed");
    res.status(500).json({ error: "Failed to update" });
  }
});

router.delete("/lukas/telefon/:id", async (req, res) => {
  const id = Number.parseInt(String(req.params.id), 10);
  if (!Number.isInteger(id)) return void res.status(400).json({ error: localizedCopy.invalidId });
  try {
    await db.delete(phoneNumbers).where(eq(phoneNumbers.id, id));
    res.status(204).end();
  } catch (err) {
    logger.error({ err }, "Deleting a phone number failed");
    res.status(500).json({ error: "Failed to delete" });
  }
});

export default router;

// Preserve the existing module API for consumers.
export { phoneWebhookRouter as telefonWebhookRouter };

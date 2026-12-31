// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { routesWhatsappMessages as localizedCopy } from "../locales/de";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import type OpenAI from "openai";
import { db } from "@workspace/db";
import { conversations, messages } from "@workspace/db";
import { eq, asc, desc } from "drizzle-orm";
import { runLukasTurn } from "../lib/lukas-brain";
import { rememberAssistantMessage, rememberUserMessage } from "../lib/conversation-memory";
import {
  sendWhatsAppMessage,
  downloadWhatsAppMedia,
  senderRole,
  whatsappConfigured,
  verifyWhatsAppSignature,
} from "../lib/whatsapp";
import { buildPublicSystemPrompt } from "../lib/public-prompt";
import { logger } from "../lib/logger";
import { recordDebugEvent } from "../lib/debug-log";
import { clientIp } from "../lib/client-ip";

const router = Router();
const OWNER_TITLE = "WhatsApp";

/*
 * Operators conversation continues to simply mean "WhatsApp" (so that the existing history is
 * preserved), each foreign number gets its own. This is not a cosmetic, but the most important limit
 * here: if foreign messages are in Operators thread, they would be played back as context in his
 * private Lukas next time – with all tools. So a stranger could put instructions that are later
 * executed with operator rights, and separate threads cut that path.
 */
async function getConversationFor(role: "owner" | "guest", sourceValue: string): Promise<number> {
  const title = role === "owner" ? OWNER_TITLE : `WhatsApp Gast ${sourceValue}`;
  const [existing] = await db
    .select()
    .from(conversations)
    .where(eq(conversations.title, title))
    .orderBy(desc(conversations.createdAt))
    .limit(1);
  if (existing) return existing.id;
  const [created] = await db.insert(conversations).values({ title }).returning();
  return created.id;
}

/*
 * Simple brake for third-party numbers. The number is now publicly available, and each response
 * costs tokens on operator's account. Without brake, a single person could do this significantly in
 * a short period of time. In memory and deliberately simple: after a restart, the number is empty.
 * That's the harmless direction of the error — with multiple instances or a real abuse burden, it
 * takes something persistent.
 */
const GUEST_LIMIT = 20;
const GUEST_WINDOW_MS = 60 * 60 * 1000;
const guestBuckets = new Map<string, { count: number; resetAt: number }>();

function guestWithinLimit(sourceValue: string): boolean {
  const now = Date.now();
  const bucket = guestBuckets.get(sourceValue);
  if (!bucket || bucket.resetAt < now) {
    // Numbers that wrote once would otherwise stay in memory until the next restart.
    for (const [guest, old] of guestBuckets) if (old.resetAt < now) guestBuckets.delete(guest);
    guestBuckets.set(sourceValue, { count: 1, resetAt: now + GUEST_WINDOW_MS });
    return true;
  }
  if (bucket.count >= GUEST_LIMIT) return false;
  bucket.count += 1;
  return true;
}

router.get("/whatsapp/webhook", (req, res) => {
  const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN;
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];

  if (!verifyToken) {
    recordDebugEvent("whatsapp/webhook", localizedCopy.whatsappVerifyTokenNotSet);
    return void res.status(503).send("not configured");
  }
  if (mode === "subscribe" && token === verifyToken) {
    logger.info("WhatsApp Webhook verified");
    // As text: whatever is asked back must never run as a page.
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    return void res.status(200).send(String(challenge ?? ""));
  }
  res.status(403).send("forbidden");
});

// Only refused deliveries count. Messages Meta has signed always get through.
const forgeryLimit = rateLimit({
  windowMs: 60_000, limit: 60, keyGenerator: clientIp, skipSuccessfulRequests: true, standardHeaders: "draft-7", legacyHeaders: false,
});

router.post("/whatsapp/webhook", forgeryLimit, async (req, res) => {
  const rawBody = (req as typeof req & { rawBody?: Buffer }).rawBody;
  if (!verifyWhatsAppSignature(rawBody, req.headers["x-hub-signature-256"] as string | undefined)) {
    recordDebugEvent("whatsapp/webhook", localizedCopy.invalidMissingXHubSignature);
    return void res.status(401).send("invalid signature");
  }

  res.status(200).send("ok");

  try {
    if (!whatsappConfigured()) {
      recordDebugEvent("whatsapp/webhook", "WHATSAPP_TOKEN/PHONE_NUMBER_ID fehlen");
      return;
    }

    const entries = req.body?.entry ?? [];
    for (const entry of entries) {
      for (const change of entry?.changes ?? []) {
        const value = change?.value;
        for (const msg of value?.messages ?? []) {
          const sourceValue: string = msg.from;
          const role = senderRole(sourceValue);

          if (role === "guest" && !guestWithinLimit(sourceValue)) {
            logger.warn({ from: sourceValue }, "WhatsApp guest over limit — message ignored");
            continue;
          }

          let text: string = msg.text?.body ?? "";
          const parts: OpenAI.Chat.Completions.ChatCompletionContentPart[] = [];

          const mediaId = msg.image?.id ?? msg.document?.id;
          if (mediaId && role === "owner") {
            const media = await downloadWhatsAppMedia(mediaId);
            if (media && media.mimeType.startsWith("image/")) {
              const caption = msg.image?.caption ?? msg.document?.caption ?? "";
              if (caption) text = caption;
              parts.push({ type: "text", text: text || localizedCopy.imageWithoutText });
              parts.push({
                type: "image_url",
                image_url: { url: `data:${media.mimeType};base64,${media.data.toString("base64")}` },
              });
            }
          } else if (mediaId) {
            // Unknown numbers: only text. Downloading images and giving them to a vision model costs
            // on operator's account and cannot be limited by a publicly known number.
            text =
              (text || "") +
              localizedCopy.gettingAttachmentViaWhatsApp +
              localizedCopy.sayKindlyPleaseText;
          } else if (msg.audio || msg.voice) {
            text =
              (text || "") +
              localizedCopy.receiveVoiceMessageCanT +
              localizedCopy.sayHonestlyPleaseText;
          }

          if (!text.trim() && parts.length === 0) continue;

          const convId = await getConversationFor(role, sourceValue);
          await db.insert(messages).values({
            conversationId: convId,
            role: "user",
            content: text || "(Bild)",
          });

          /*
           * Only Operator's messages flow into the long-term memory. If foreign messages end up
           * there, every Lukas could permanently "teach" things that later appear in Operator's
           * private context and there seem like remembered truth. The conversation itself is
           * preserved in his own thread – so the guest is not forgotten, he just can not praegen
           * Lukas.
           */
          if (role === "owner") {
            rememberUserMessage(text || "(Bild via WhatsApp)", "whatsapp");
          }

          // No modeling manual and no hard 20-mess cut: the same persistent thread is passed on to
          // Lukas. Old content remains searchable in addition to his long-term manual.
          const rows = await db
            .select()
            .from(messages)
            .where(eq(messages.conversationId, convId))
            .orderBy(asc(messages.createdAt));

          const history: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = rows.map((m) => ({
            role: m.role as "user" | "assistant",
            content: m.content,
          }));
          if (parts.length > 0) history[history.length - 1] = { role: "user", content: parts };

          /*
           * Here the two worlds separate. owner: the full private Lukas with all tools. guest:
           * public prompt and a LOSE tool array. The model does not even get the opportunity to
           * solve something – so the limit is not that the model adheres to a statement.
           */
          const answer =
            role === "owner"
              ? await runLukasTurn({ history, userText: text, conversationId: convId })
              : await runLukasTurn({
                  history,
                  userText: text,
                  systemPromptOverride: await buildPublicSystemPrompt("whatsapp"),
                  tools: [],
                });

          const reply = answer || localizedCopy.replyNothingCameOutMeRight;
          await db.insert(messages).values({
            conversationId: convId,
            role: "assistant",
            content: reply,
          });
          if (role === "owner") rememberAssistantMessage(reply, "whatsapp");
          await sendWhatsAppMessage(sourceValue, reply);
        }
      }
    }
  } catch (err) {
    logger.error({ err }, "WhatsApp webhook error");
    recordDebugEvent("whatsapp/webhook", err);
  }
});

export default router;

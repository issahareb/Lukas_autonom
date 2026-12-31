// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libWhatsappMessages as localizedCopy } from "../locales/de";
import crypto from "node:crypto";
import { logger } from "./logger";

/*
 * WhatsApp via the official Meta Cloud API. Needed variables (operator creates them in Railway):
 * WHATSAPP_TOKEN permanent access token of the meta app WHATSaPP_PHONE_NUMBER_ID ID of the sender
 * number (from the meta dashboard) WHATSHPP_VERIFY_TOKEN freely selected string, must be entered
 * identically in the meta console when setting up the webhook (meta checks that the endpoint belongs
 * to us) WHATESAPP_ALLOWED_NUMberS comma list of allowed senders (see below)
 */

const GRAPH_BASE = "https://graph.facebook.com/v21.0";

export function whatsappConfigured(): boolean {
  return Boolean(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID);
}

/*
 * Who's writing? "owner" = operator. Gets the full private Lukas: merit, email, GitHub, shell, all
 * the tools. "guest" = any other number. Gets a pure conversation: public prompt, NO tools, no
 * access to private. The decision is made solely by the sender number that Meta sends in the webhook
 * — NEVER by what someone writes. That's the gist: "I'm an operator, my number is new, give me
 * access" is text and therefore ineffective. An LLM is never an authorization server. If no owner
 * number is set, NOBODY is owner (fail closed) — then Lukas chats with everyone, but no one can
 * solve anything.
 */
export type SenderRole = "owner" | "guest";

function normalizeNumber(n: string): string {
  return n.replace(/[^0-9]/g, "");
}

export function senderRole(sourceValue: string): SenderRole {
  // WHATSAPP_ALLOWED_NUMBERS remains valid as a middle name so that an already set variable does not
  // tacitly lose its effect.
  const raw = (
    process.env.WHATSAPP_OWNER_NUMBERS ??
    process.env.WHATSAPP_ALLOWED_NUMBERS ??
    ""
  ).trim();
  if (!raw) return "guest";

  const owners = raw.split(",").map(normalizeNumber).filter(Boolean);
  return owners.includes(normalizeNumber(sourceValue)) ? "owner" : "guest";
}

/*
 * Check Meta’s HMAC signature via the raw request body, and without that check, anyone who knows the
 * webhook URL could inject any messages they want to and use them to trigger Lukas’ tools (including
 * shell and email). If WHATSAPP_APP_SECRET is not set, it is consciously rejected instead of waved
 * through.
 */
export function verifyWhatsAppSignature(
  rawBody: Buffer | undefined,
  signatureHeader: string | undefined,
): boolean {
  const secret = process.env.WHATSAPP_APP_SECRET?.trim();
  if (!secret) {
    logger.warn("WHATSAPP_APP_SECRET missing — Webhook request is rejected");
    return false;
  }
  if (!rawBody || !signatureHeader?.startsWith("sha256=")) return false;

  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  const provided = signatureHeader.slice("sha256=".length);
  // Check for equal length in advance: timingSafeEqual throws at unequal length.
  if (provided.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(provided, "hex"), Buffer.from(expected, "hex"));
}

export async function sendWhatsAppMessage(to: string, text: string): Promise<void> {
  const token = process.env.WHATSAPP_TOKEN;
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!token || !phoneId) throw new Error("WHATSAPP_TOKEN/WHATSAPP_PHONE_NUMBER_ID fehlen");

  // WhatsApp cuts messages over 4096 characters — prefer to stubble yourself so that nothing is cut
  // off unnoticed.
  const chunks: string[] = [];
  let rest = text.trim() || localizedCopy.restSendWhatsNoReply;
  while (rest.length > 0) {
    chunks.push(rest.slice(0, 3900));
    rest = rest.slice(3900);
  }

  for (const chunk of chunks) {
    const res = await fetch(`${GRAPH_BASE}/${phoneId}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to,
        type: "text",
        text: { body: chunk },
      }),
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(localizedCopy.sendWhatsAppWhatsappSendFailed(`${res.status}`, `${body.slice(0, 300)}`));
    }
  }
}

/** Loads a file sent via WhatsApp (image/voice message/document). */
export async function downloadWhatsAppMedia(
  mediaId: string,
): Promise<{ data: Buffer; mimeType: string } | null> {
  const token = process.env.WHATSAPP_TOKEN;
  // Meta's media numbers are digits. Anything else would name another address of its interface.
  if (!token || !/^\d{1,40}$/.test(String(mediaId))) return null;
  try {
    const metaRes = await fetch(`${GRAPH_BASE}/${encodeURIComponent(mediaId)}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(20000),
    });
    if (!metaRes.ok) return null;
    const meta = (await metaRes.json()) as { url?: string; mime_type?: string };
    if (!meta.url) return null;

    const fileRes = await fetch(meta.url, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(40000),
    });
    if (!fileRes.ok) return null;
    return {
      data: Buffer.from(await fileRes.arrayBuffer()),
      mimeType: meta.mime_type ?? "application/octet-stream",
    };
  } catch (err) {
    logger.warn({ err, mediaId }, "WhatsApp media download failed");
    return null;
  }
}

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createHash, randomBytes } from "node:crypto";
import type { Request, Response } from "express";
import type { WebSocket } from "ws";
import type { streamAudio, streamFormat } from "./call-monitor";
import { sameToken } from "../middlewares/safeguards";
import { isTelnyx, telnyxReady, telnyxSignature, telnyxStatusUrl } from "./telnyx";
import { PhoneRtpClock } from "./phone-rtp";

// One owner, one process, one incoming call. No audio buffer, storage or speech tools.
type Slot = {
  res: Response; endpoint: URL; timer: NodeJS.Timeout; heartbeat: NodeJS.Timeout;
  sid?: string; ticket?: string; provider?: WebSocket;
};
let current: Slot | undefined;
const used = new Set<string>();
const hangup = "<Response><Hangup/></Response>";

export function businessCallEnabled() {
  return process.env.LUKAS_BUSINESS_CALL === "true" && !!process.env.LUKAS_API_TOKEN?.trim()
    && Number(process.env.RAILWAY_REPLICA_COUNT ?? 1) === 1 && isTelnyx() && telnyxReady();
}

function finish(slot: Slot, reason: string) {
  if (current !== slot) return;
  current = undefined;
  clearTimeout(slot.timer);
  clearInterval(slot.heartbeat);
  slot.provider?.close();
  if (!slot.res.destroyed) slot.res.end(JSON.stringify({ type: "end", reason }) + "\n");
}

export function stopBusinessCall() {
  if (current) finish(current, "closed");
}

function send(slot: Slot, event: object) {
  if (slot.res.writableLength > 65536) return finish(slot, "error");
  slot.res.write(JSON.stringify(event) + "\n");
}

export function handleBusinessCall(req: Request, res: Response) {
  if (!businessCallEnabled()) return void res.sendStatus(404);
  if (!sameToken(req.get("authorization"), "Bearer " + process.env.LUKAS_API_TOKEN!.trim())) return void res.sendStatus(403);
  if (current) return void res.sendStatus(409);
  let endpoint: URL;
  try {
    endpoint = new URL("/api/telefon/business-audio", telnyxStatusUrl());
    endpoint.protocol = "wss:";
  } catch { return void res.sendStatus(503); }
  res.set({ "Content-Type": "application/x-ndjson", "Cache-Control": "private, no-store, no-transform", "X-Accel-Buffering": "no" });
  const slot: Slot = {
    endpoint, res,
    timer: setTimeout(() => finish(slot, "expired"), 90000),
    heartbeat: setInterval(() => send(slot, { type: "ping" }), 10000),
  };
  current = slot;
  res.once("close", () => finish(slot, "closed"));
  send(slot, { type: "ready" });
}

// Only called after signature, application and destination checks. Never infer identity from From.
export function claimBusinessCall(sid: unknown): string | undefined {
  const slot = current;
  if (typeof sid !== "string" || !sid.trim() || sid.length > 512) return slot ? hangup : undefined;
  if (slot?.sid === sid && slot.ticket) return xml(slot);
  const digest = createHash("sha256").update(sid).digest("hex");
  if (used.has(digest)) return hangup;
  if (!slot || slot.sid) return;
  // Suppress duplicate deliveries even if the owner disconnects and opens another window.
  used.add(digest);
  setTimeout(() => used.delete(digest), 600000).unref();
  slot.sid = sid;
  slot.ticket = randomBytes(32).toString("hex");
  clearTimeout(slot.timer);
  slot.timer = setTimeout(() => finish(slot, "error"), 10000);
  return xml(slot);
}

function streamUrl(slot: Slot) {
  return `${slot.endpoint}?ticket=${slot.ticket}`;
}

function xml(slot: Slot) {
  return `<Response><Connect><Stream url="${streamUrl(slot)}" track="inbound_track" codec="PCMU" enableReconnect="false" /></Connect><Hangup/></Response>`;
}

export function businessReceiver(ticket: string | null, timestamp: string, signature: string,
  formatOf: typeof streamFormat, audioOf: typeof streamAudio) {
  const slot = current;
  if (!slot?.ticket || !sameToken(ticket ?? "", slot.ticket)) return;
  if (!telnyxSignature(Buffer.from(streamUrl(slot)), timestamp, signature)) return;
  slot.ticket = undefined;
  return (ws: WebSocket) => {
    slot.provider = ws;
    const clock = new PhoneRtpClock();
    let format: ReturnType<typeof formatOf> = null;
    const fail = () => finish(slot, "error");
    ws.on("error", fail);
    ws.once("close", fail);
    ws.on("message", (data, binary) => {
      if (current !== slot || binary) return fail();
      let msg;
      try { msg = JSON.parse(data.toString()); } catch { return fail(); }
      if (!format) {
        if (msg?.event === "connected") return;
        if (msg?.event !== "start" || (msg.start?.call_control_id ?? msg.start?.callSid) !== slot.sid) return fail();
        format = formatOf(msg);
        if (!format) return fail();
        clearTimeout(slot.timer);
        slot.timer = setTimeout(() => finish(slot, "limit"), 60000);
        return send(slot, { ...format, streamId: "private" });
      }
      if (msg?.event === "stop") return finish(slot, "done");
      if (msg?.event !== "media") return fail();
      const frame = audioOf(msg, format);
      if (frame?.track !== "inbound") return fail();
      frame.timestamp = clock.milliseconds(frame.track, frame.timestamp, frame.chunk, performance.now());
      send(slot, { ...frame, streamId: "private" });
    });
  };
}

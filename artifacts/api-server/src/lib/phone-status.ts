// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libPhoneMessages, libPhoneStatusMessages as localizedCopy } from "../locales/de";
import { executions } from "./execution";
import { randomUUID } from "node:crypto";
import { db, phoneCalls, messages, conversations, type PhoneCall } from "@workspace/db";
import { and, desc, eq, gte, ilike, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { currentCall } from "./current-call";
import { phoneNumber } from "./phone-number";

const terminal = new Set(["completed", "busy", "no-answer", "failed", "canceled"]);
const rank: Record<string, number> = { "": 0, queued: 1, initiated: 1, ringing: 2, "in-progress": 3 };
const failure = new Set(["busy", "no-answer", "failed", "canceled"]);
export function nextStatus(old: string, newValue: string): string {
  if (terminal.has(old)) return old;
  if (terminal.has(newValue) || (rank[newValue] ?? -1) > (rank[old] ?? 0)) return newValue;
  return old;
}
export function callResult(r: Pick<PhoneCall, "zielStatus" | "sipStatus" | "liveBereit">): string {
  if (r.zielStatus === "busy") return "besetzt";
  if (r.zielStatus === "no-answer") return "keine_antwort";
  if (r.zielStatus === "failed") return "fehlgeschlagen";
  if (r.zielStatus === "canceled") return "abgebrochen";
  if (failure.has(r.sipStatus)) return "verbindungsfehler";
  if (r.zielStatus === "completed" || r.sipStatus === "completed") return "beendet";
  if (r.liveBereit && r.sipStatus === "in-progress" && r.zielStatus === "in-progress") return "verbunden";
  if (r.zielStatus === "in-progress") return "angenommen";
  if (r.zielStatus === "ringing") return "klingelt";
  return "gewaehlt";
}
export const CALL_LABEL: Record<string, string> = {
  gewaehlt: localizedCopy.gewaehltCallStartedAcceptanceNotYet, klingelt: "Es klingelt",
  angenommen: localizedCopy.angenommenTargetHasAcceptedCallConnection,
  verbunden: localizedCopy.verbundenCallAcceptedConnectedLukas, beendet: localizedCopy.beendetCallEnded,
  besetzt: localizedCopy.besetztTargetOccupied, keine_antwort: localizedCopy.noReply, fehlgeschlagen: localizedCopy.fehlgeschlagenCallFailed,
  abgebrochen: localizedCopy.abgebrochenCallCancelled, verbindungsfehler: localizedCopy.verbindungsfehlerConnectionLukasFailed,
  unbekannt: localizedCopy.unbekanntCurrentCallStatusNotConfirmed,
};

export async function newTrackedCall(numberValue: string, trigger: string, conversationId?: number,
  recording?: Pick<PhoneCall, "aufnahmeZustimmung" | "aufnahmeQuelle" | "aufnahmeBestaetigtAm">,
  monitor?: Pick<PhoneCall, "mithoerenZustimmung" | "mithoerenQuelle" | "mithoerenBestaetigtAm">): Promise<string> {
  const contextId = randomUUID();
  await db.insert(phoneCalls).values({ executionId:executions.getStore()?.action, kontextId: contextId, nummer: numberValue, anlass: trigger, richtung: "ausgehend",
    ergebnis: "gewaehlt", zielStatus: "queued", conversationId: conversationId && conversationId > 0 ? conversationId : null,
    ...recording, ...monitor, aufnahmeStatus: recording?.aufnahmeZustimmung ? "angefordert" : "aus" });
  return contextId;
}

/** The row lock also serializes duplicate/out-of-order callbacks across replicas. */
export async function updateCall(contextId: string, patch: Partial<Pick<PhoneCall,
  "providerSid" | "sipSid" | "zielStatus" | "sipStatus" | "liveBereit" | "dauer" | "detail" | "stufe">>): Promise<void> {
  await db.transaction(async tx => {
    const [old] = await tx.select().from(phoneCalls).where(eq(phoneCalls.kontextId, contextId)).for("update");
    if (!old && executions.getStore() && patch.providerSid)throw Error("Lost phone reservation");
    if (!old) return; // Old calls and incoming sessions have no tracked row.
    const newValue = { ...old, ...patch,
      zielStatus: nextStatus(old.zielStatus, patch.zielStatus ?? ""),
      sipStatus: nextStatus(old.sipStatus, patch.sipStatus ?? ""),
      liveBereit: old.liveBereit || patch.liveBereit === true,
    };
    newValue.ergebnis = callResult(newValue);
    await tx.update(phoneCalls).set({ ...patch, zielStatus: newValue.zielStatus, sipStatus: newValue.sipStatus,
      liveBereit: newValue.liveBereit, ergebnis: newValue.ergebnis, updatedAt: new Date() }).where(eq(phoneCalls.id, old.id));
    // The carrier may report completion before the live session saves its reason.
    const mailbox = newValue.detail === libPhoneMessages.detailSaveEndMailboxDetectedCallTerminated;
    const firstMailbox = mailbox && old.detail !== newValue.detail;
    if ((firstMailbox || old.ergebnis !== newValue.ergebnis) && newValue.ergebnis !== "klingelt" && old.conversationId) {
      // Conversation may have been deleted while the call was running.
      const [chat] = await tx.select({ id: conversations.id }).from(conversations)
        .where(eq(conversations.id, old.conversationId)).for("key share");
      if (chat) await tx.insert(messages).values({ conversationId: chat.id, role: "assistant",
        content: localizedCopy.updateCallCall(`${old.nummer}`, `${mailbox ? libPhoneMessages.detailSaveEndMailboxDetectedCallTerminated.replace(/\.$/, "") : CALL_LABEL[newValue.ergebnis] ?? newValue.ergebnis}`, `${newValue.dauer != null ? ` Dauer: ${newValue.dauer} Sekunden.` : ""}`, `${newValue.ergebnis === "angenommen" ? localizedCopy.possiblyVoicemail : ""}`) });
    }
  });
}

const statusFilter = z.object({
  suche: z.string().trim().max(120).default(""),
  richtung: z.enum(["alle", "eingehend", "ausgehend"]).default("alle"),
  von: z.iso.datetime({ offset: true }).optional(),
  bis: z.iso.datetime({ offset: true }).optional(),
  limit: z.number().int().min(1).max(50).default(10),
  offset: z.number().int().min(0).max(10000).default(0),
}).strict().refine(f => !f.von || !f.bis || Date.parse(f.von) < Date.parse(f.bis), localizedCopy.statusFilterMustBefore);

export async function phoneStatus(input: Record<string, unknown> = {}): Promise<string> {
  const f = statusFilter.parse(input);
  const literal = f.suche.replace(/[\\%_]/g, "\\$&");
  const numberValue = phoneNumber(f.suche) || f.suche.replace(/\D/g, "");
  const phoneSearch = /^[+\d\s()./-]+$/.test(f.suche) && numberValue.length > 0;
  const rows = await db.select().from(phoneCalls).where(and(
    f.richtung === "alle" ? undefined : eq(phoneCalls.richtung, f.richtung),
    f.von ? gte(phoneCalls.createdAt, new Date(f.von)) : undefined,
    f.bis ? lt(phoneCalls.createdAt, new Date(f.bis)) : undefined,
    f.suche ? or(
      ilike(phoneCalls.nummer, `%${phoneSearch ? numberValue : literal}%`),
      ilike(phoneCalls.anlass, `%${literal}%`),
      ilike(phoneCalls.detail, `%${literal}%`),
      sql`exists (select 1 from lukas_telefon_nummern k where k.nummer = ${phoneCalls.nummer} and k.name ilike ${`%${literal}%`})`,
    ) : undefined,
  )).orderBy(desc(phoneCalls.createdAt), desc(phoneCalls.id)).limit(f.limit + 1).offset(f.offset);
  return JSON.stringify({ anbieter: process.env.LUKAS_TELEFON_ANBIETER ?? "twilio",
    filter: f, weitereTreffer: rows.length > f.limit,
    naechsterOffset: rows.length > f.limit && f.offset + f.limit <= 10000 ? f.offset + f.limit : null,
    suchgrenzeErreicht: rows.length > f.limit && f.offset + f.limit > 10000,
    hinweis: localizedCopy.hinweisPhoneStatusCurrentRetrievalStoredCallLogs,
    anrufe: rows.slice(0, f.limit).map(r => currentCall(r)).map(r => ({ id: r.kontextId ?? r.id, anruf_id: r.id, nummer: r.nummer ? "+" + r.nummer : localizedCopy.nummerAnrufeNotTransmitted, anlass: r.anlass,
      richtung: r.richtung, begonnen: r.createdAt, zeitDeutschland: r.createdAt ? r.createdAt.toLocaleString("de-DE", { timeZone: "Europe/Berlin" }) : null,
      status: CALL_LABEL[r.ergebnis] ?? r.ergebnis, zielStatus: r.zielStatus, sipStatus: r.sipStatus,
      liveBereit: r.liveBereit, dauer: r.dauer, detail: r.detail, aufnahmeStatus: r.aufnahmeStatus, zuletzt: r.updatedAt })) });
}

/** Only called after verifying the Telnyx signature on the exact body bytes. */
export async function telnyxStatusInbox(body: Record<string, unknown>, contextId?: string): Promise<boolean> {
  const sid = typeof body.CallSid === "string" ? body.CallSid : "";
  if (!sid || sid.length > 512) throw new Error(localizedCopy.telnyxStatusInboxCallSidMissing);
  if (body.ConnectionId && body.ConnectionId !== process.env.TELNYX_APP_ID) throw new Error("Falsche Anwendung");
  const [r] = await db.select().from(phoneCalls).where(contextId
    ? eq(phoneCalls.kontextId, contextId) : eq(phoneCalls.providerSid, sid)).limit(1);
  if (!r || !r.kontextId) {
    if (body.To === process.env.TELNYX_NUMMER) return false; // Incoming, untracked call.
    throw new Error(localizedCopy.telnyxStatusInboxCallNotYetAssigned); // Retry if callback beat the dial response.
  }
  if (contextId) {
    if (!r.providerSid || body.ParentCallSid !== r.providerSid || (r.sipSid && r.sipSid !== sid)) throw new Error("Falsches SIP-Bein");
  } else if (body.From !== process.env.TELNYX_NUMMER || body.To !== "+" + r.nummer) throw new Error(localizedCopy.telnyxStatusInboxWrongTarget);
  const raw = typeof body.CallStatus === "string" ? body.CallStatus : "";
  const status = raw === "answered" ? "in-progress" : raw;
  if (!(status in rank) && !terminal.has(status)) return false;
  const n = Number(body.CallDuration);
  const duration = body.CallDuration != null && Number.isInteger(n) && n >= 0 && n <= 86400 ? n : undefined;
  await updateCall(r.kontextId, contextId ? { sipSid: sid, sipStatus: status }
    : { zielStatus: status, ...(duration == null ? {} : { dauer: duration }) });
  return true;
}

// Preserve the existing module API for consumers.
export { nextStatus as naechsterStatus };
export { callResult as anrufErgebnis };
export { CALL_LABEL as ANRUF_LABEL };
export { newTrackedCall as neuerVerfolgterAnruf };
export { updateCall as aktualisiereAnruf };
export { phoneStatus as telefonStatus };
export { telnyxStatusInbox as telnyxStatusEingang };

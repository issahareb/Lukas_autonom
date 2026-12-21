// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libPhoneNoticeMessages as localizedCopy } from "../locales/de";
import { db, phoneCalls } from "@workspace/db";
import { eq } from "drizzle-orm";
import { whisperLivePhone } from "./ai/live-session";

const ended = new Set(["completed", "busy", "no-answer", "failed", "canceled"]);
export async function getActiveCallForHint(id: number, conversationId?: number) {
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error(localizedCopy.hintCallInvalidCallId);
  const [call] = await db.select().from(phoneCalls).where(eq(phoneCalls.id, id)).limit(1);
  if (!call?.kontextId || call.richtung !== "ausgehend" || ended.has(call.zielStatus) || ended.has(call.sipStatus)) throw new Error(localizedCopy.hintCallCallNoLongerRunning);
  if (conversationId !== undefined && call.conversationId !== conversationId) throw new Error(localizedCopy.hintCallCallNotPartChatUse);
  return call;
}
export async function phoneHint(id: number, text: string, conversationId?: number): Promise<string> {
  if (!text.trim() || text.length > 2000) throw new Error(localizedCopy.phoneHintNoteMaximumCharactersRequired);
  const call = await getActiveCallForHint(id, conversationId);
  const delivered = whisperLivePhone(call.kontextId!, text, !call.liveBereit);
  if (delivered === "queued") return localizedCopy.phoneHintNoteCallLukasReceivesWhen;
  if (!delivered) throw new Error(localizedCopy.phoneHintLukasNotYetConnectedCall);
  return localizedCopy.phoneHintInterlocutorDoesNotHearVoice;
}

// Preserve the existing module API for consumers.
export { getActiveCallForHint as hinweisAnruf };
export { phoneHint as telefonHinweis };

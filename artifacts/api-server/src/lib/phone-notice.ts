// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { db, telefonAnrufe as phoneCalls } from "@workspace/db";
import { eq } from "drizzle-orm";
import { fluestereLiveTelefon as whisperLivePhone } from "./ai/live-session";

const ended = new Set(["completed", "busy", "no-answer", "failed", "canceled"]);
async function hintCall(id: number, conversationId?: number) {
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error("Ungültige Anruf-ID.");
  const [call] = await db.select().from(phoneCalls).where(eq(phoneCalls.id, id)).limit(1);
  if (!call?.kontextId || call.richtung !== "ausgehend" || ended.has(call.zielStatus) || ended.has(call.sipStatus)) throw new Error("Dieser Anruf läuft nicht mehr.");
  if (conversationId !== undefined && call.conversationId !== conversationId) throw new Error("Der Anruf gehört nicht zu diesem Chat. Nutze das Hinweisfeld beim Anruf im Telefonbereich.");
  return call;
}
async function phoneHint(id: number, text: string, conversationId?: number): Promise<string> {
  if (!text.trim() || text.length > 2000) throw new Error("Hinweis mit maximal 2000 Zeichen erforderlich.");
  const call = await hintCall(id, conversationId);
  const delivered = whisperLivePhone(call.kontextId!, text, !call.liveBereit);
  if (delivered === "queued") return "Hinweis für diesen Anruf vorgemerkt; Lukas erhält ihn beim Verbindungsaufbau (bis zu zwei Minuten).";
  if (!delivered) throw new Error("Lukas ist noch nicht mit diesem Anruf verbunden. Bitte erneut senden, sobald das Gespräch läuft.");
  return "Hinweis an Lukas übermittelt. Der Gesprächspartner hört deine Stimme nicht.";
}

// Preserve the existing module API for consumers.
export { hintCall as hinweisAnruf };
export { phoneHint as telefonHinweis };

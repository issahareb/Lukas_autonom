// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { contextIndex } from "@workspace/lukas-core/agent/context-space";
import { privateKnowledgeAllowed, cleanKnowledge } from "@workspace/lukas-core/agent/knowledge-privacy";
import { db } from "@workspace/db";
import { memoriesTable } from "@workspace/db";
import { logger } from "./logger";
import { operatorName } from "./operator";

// Canonical dashboard messages stay in chat history. Only index significant
// evidence separately, with the original speaker and channel, never as a fact.
import { durableFact, memoryIntent } from "@workspace/lukas-core/agent/memory-intent";
export const CONVERSATION_CATEGORY = "conversation";
export type ConversationSource = "dashboard" | "whatsapp" | "voice";
export type ConversationRole = "user" | "assistant";

/*
 * Messages that don't have anything to remember. A "?" or an "ok" is conversational leadership, not
 * content. Then it says "Operator: ?" in the memory, which doesn't help with any later searches, and
 * it pushes real memories off the list. That's what you saw in the dashboard. Consciously, just
 * because "no.", "merge" or a phone number are short, but still important, but only what does not
 * bear any statement without reference is sorted out.
 */
const WITHOUT_CONTENT = [
  /^[?!.,;:\s]+$/, // reine Satzzeichen
  /*
   * Yes/No/No are consciously NOT in there. They're short, but they're a decision — and a lost
   * decision weighs more than a trivial memory too much. The exam records that; my first throw had
   * sorted out "no."
   */
  /^(ok|okay|oki|jo|joa|hm+|äh+|ah+|aha|jup|jap|yep|k|kk)[?!.\s]*$/i,
  /^(danke|thx|top|super|nice|geil|passt|alles klar|verstanden)[?!.\s]*$/i,
  /^(hi|hey|hallo|moin|servus|tschüss|ciao|bye|gn8|gute nacht)[?!.\s]*$/i,
  /^(\p{Extended_Pictographic}|\s)+$/u, // nur Emoji
];

export function isWorthRemembering(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  // Everything from a full set does not even come into the exam.
  if (t.length > 40) return true;
  return !WITHOUT_CONTENT.some((re) => re.test(t));
}

export async function rememberConversationMessage(
  content: string,
  role: ConversationRole,
  source: ConversationSource = "dashboard",
): Promise<void> {
  if (!privateKnowledgeAllowed()) return;
  const text = cleanKnowledge(content.trim());
  if (!text) return;
  if (!isWorthRemembering(text) || !durableFact(text) || memoryIntent(text) === "declined") return;
  // A dashboard user's turn is already searchable in messages. Keep independent
  // voice/WhatsApp evidence and explicit corrections, not generated chatter.
  if (role === "user" && source === "dashboard") return;
  if (role === "assistant" && !/^(?:korrektur|correction)\b/i.test(text)) return;
  try {
    const prefix = role === "user" ? operatorName() : "Lukas";
    await db.insert(memoriesTable).values({
      content: `${prefix}: ${text}`.slice(0, 4000),
      category: CONVERSATION_CATEGORY,
      ...contextIndex(text.slice(0, 4000), CONVERSATION_CATEGORY),
      // Chat recordings remain weighted lower than curated facts.
      importance: text.length > 200 ? 4 : 3,
      tags: ["chat", source, role],
    });
  } catch (err) {
    // Memory must never stop the actual chat.
    logger.warn({ err, source, role }, "Message could not be written in memory");
  }
}

export async function rememberUserMessage(
  content: string,
  source: ConversationSource = "dashboard",
): Promise<void> {
  return rememberConversationMessage(content, "user", source);
}

export async function rememberAssistantMessage(
  content: string,
  source: ConversationSource = "dashboard",
): Promise<void> {
  return rememberConversationMessage(content, "assistant", source);
}

// Preserve the existing module API for consumers.
export { isWorthRemembering as istErinnerungswert };

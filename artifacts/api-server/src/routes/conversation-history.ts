// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { Router } from "express";
import { db, conversations, messages } from "@workspace/db";
import { eq, desc, asc, sql } from "drizzle-orm";
import { cleanKnowledge, privateKnowledgeAllowed } from "@workspace/lukas-core/agent/knowledge-privacy";
import { routesAnthropicMessages as localizedCopy } from "../locales/de";
import { runningTurns } from "../lib/chat-work-state";
import { conversationTitle } from "../lib/plain-line";
import { noticeSubjects } from "../lib/read-notices";
import { recordRating } from "../lib/learning";
import { reviewFromChatRating } from "../lib/usage-case-study";
import { logger } from "../lib/logger";

const router = Router();

const MAX_ID = 2147483647;
const idOf = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= MAX_ID ? value : undefined;

/** The chats, the one with the newest message first. It also says where Lukas works and where an answer waits. */
router.get("/anthropic/conversations", async (_req, res) => {
  try {
    const [rows, first, last] = await Promise.all([
      db.select().from(conversations),
      db.selectDistinctOn([messages.conversationId], { id: messages.conversationId, content: sql<string>`left(${messages.content}, 400)` })
        .from(messages).where(eq(messages.role, "user")).orderBy(messages.conversationId, asc(messages.id)),
      db.selectDistinctOn([messages.conversationId], { id: messages.conversationId, message: messages.id, role: messages.role, at: messages.createdAt })
        .from(messages).orderBy(messages.conversationId, desc(messages.id)),
    ]);
    const opening = new Map(first.map((m) => [m.id, m.content])), newest = new Map(last.map((m) => [m.id, m]));
    res.json(rows.map(({ seen, ...c }) => {
      const end = newest.get(c.id), running = runningTurns.has(c.id);
      return {
        ...c, title: conversationTitle(c.title, opening.get(c.id)), createdAt: c.createdAt.toISOString(), updatedAt: (end?.at ?? c.createdAt).toISOString(),
        running, unread: !running && seen !== null && end?.role === "assistant" && end.message > seen,
      };
    }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id - a.id));
  } catch {
    res.status(500).json({ error: "Failed to get conversations" });
  }
});

/** Somebody has the chat in front of them. Without a number everything in it counts as looked at. */
router.post("/anthropic/conversations/:id/seen", async (req, res) => {
  try {
    const id = idOf(Number(req.params.id)), upTo = req.body?.messageId;
    if (!id || upTo !== undefined && !idOf(upTo)) return void res.status(400).json({ error: localizedCopy.idInvalid });
    // Never beyond what is there, so that the next answer is still new. An older window takes nothing back.
    const [row] = await db.update(conversations).set({
      seen: sql`greatest(${conversations.seen}, least((SELECT coalesce(max(m.id), 0) FROM lukas_messages m WHERE m.conversation_id = ${id}), ${upTo ?? MAX_ID}::int))`,
    }).where(eq(conversations.id, id)).returning({ id: conversations.id });
    if (!row) return void res.status(404).json({ error: "Conversation not found" });
    res.status(204).end();
  } catch {
    res.status(500).json({ error: "Failed to mark the conversation" });
  }
});

router.post("/anthropic/conversations", async (req, res) => {
  try {
    const { title } = req.body;
    if (!title) return void res.status(400).json({ error: "title required" });
    const [row] = await db.insert(conversations).values({ title, seen: 0 }).returning();
    const { seen: _seen, ...created } = row;
    res.status(201).json({ ...created, createdAt: row.createdAt.toISOString() });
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
    const since = runningTurns.get(id);
    const subjects = await noticeSubjects([...new Set(msgs.flatMap((m) => m.noticeId ?? []))]);
    const { seen: _seen, ...rest } = conv;
    res.json({
      ...rest,
      title: conversationTitle(conv.title, msgs.find((m) => m.role === "user")?.content),
      createdAt: conv.createdAt.toISOString(),
      messages: msgs.map((m) => ({ ...m, createdAt: m.createdAt.toISOString(),
        ...(m.noticeId ? { noticeSubject: subjects.get(m.noticeId) ?? null } : {}) })),
      // So that the surface can continue to ask, instead of giving up after two minutes while Lukas
      // is still working.
      laeuft: since !== undefined,
      laeuftSeit: since !== undefined ? new Date(since).toISOString() : null,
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
 * "down" lands as a correction in the prompt (lib/learning.ts, operatorcorrection text).
 */
router.post("/anthropic/conversations/:id/messages/:messageId/feedback", async (req, res) => {
  try {
    const id = Number(req.params.id);
    const messageId = Number(req.params.messageId);
    const positive = req.body?.gut;
    if (!privateKnowledgeAllowed()) return void res.sendStatus(403);
    // Both recall and the separate job review consume the same sanitized copy.
    const note = typeof req.body?.notiz === "string" ? cleanKnowledge(req.body.notiz) : "";
    if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647 ||
        !Number.isSafeInteger(messageId) || messageId < 1 || messageId > 2147483647 || typeof positive !== "boolean") {
      return void res.status(400).json({ error: "gut (boolean) erforderlich" });
    }
    const [msg] = await db.select().from(messages).where(eq(messages.id, messageId));
    if (!msg || msg.conversationId !== id || msg.role !== "assistant") {
      return void res.status(404).json({ error: localizedCopy.answerNotFound });
    }
    await recordRating({ conversationId: id, messageId, gut: positive, notiz: note });
    // In addition, count as acceptance of the order; if this fails, the evaluation remains stored anyway.
    await reviewFromChatRating(id, messageId, msg.createdAt, positive, note)
      .catch(err => logger.warn({ kind: err instanceof Error ? err.name : "unknown" }, "Acceptance not booked"));
    res.status(204).end();
  } catch (err) {
    logger.warn({ kind: err instanceof Error ? err.name : "unknown" }, "Assessment not stored");
    res.status(500).json({ error: localizedCopy.assessmentNotStored });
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

export default router;

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { attachments, conversations, db, messages, type ToolStep } from "@workspace/db";
import { personalPlan } from "@workspace/lukas-core/model/plan-scope";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import type OpenAI from "openai";
import { classifyOutboundData } from "../../../../lib/lukas-core/src/agent/outbound-data.mjs";
import { routesAnthropicMessages as copy } from "../locales/de";
import { attachmentKind } from "../routes/attachments";
import { withClarificationContext } from "./ask-operator";
import { beginPersonalTurn } from "./chat-work-state";
import { rememberAssistantMessage, rememberUserMessage } from "./conversation-memory";
import { parseDayCommand } from "./day-briefing";
import { parseGoalCommand } from "./goal-command";
import type { runLukasTurn } from "./lukas-brain";
import { fitsMessage } from "./media-capacity";
import { markCurrentInput } from "./memory-evidence";
import { attachFilms } from "./motion-video";
import { operatorName } from "./operator";
import { GrantError } from "./plan-oauth";
import { markExternalContent } from "./policy";
import { parseSmsStatusQuestion } from "./sms-status-question";
import { WorkBusy } from "./work-progress";

type Turn = Parameters<typeof runLukasTurn>[0];
type File = typeof attachments.$inferSelect;
type Request = {
  id: string; conversation: number; attachmentIds: number[];
  accepted(messageId: number): void;
  cancel(): void;
  validate(text: string): void;
};

function localOnly(text: string) {
  return parseDayCommand(text) || parseGoalCommand(text) || parseSmsStatusQuestion(text);
}

function part(file: File): OpenAI.Chat.Completions.ChatCompletionContentPart {
  const bytes = Buffer.from(file.data, "base64");
  if (bytes.length !== file.sizeBytes || !bytes.length || bytes.toString("base64") !== file.data)
    throw new GrantError("invalid");
  if (attachmentKind(file.mimeType, file.filename) === "text") {
    let text: string;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
    catch { throw new GrantError("invalid"); }
    if (text.includes("\0") || classifyOutboundData([file.filename, text]) !== "ordinary") throw new GrantError("policy");
    const clipped = text.length > 30000 ? text.slice(0, 30000) + copy.clippedBuildAttachmentAbbreviated : text;
    return { type: "text", text: copy.buildAttachmentPartsFile(file.filename, clipped) };
  }
  const mime = bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a" ? "image/png" :
    bytes.subarray(0, 3).toString("hex") === "ffd8ff" ? "image/jpeg" :
    /^GIF8[79]a$/.test(bytes.toString("latin1", 0, 6)) ? "image/gif" :
    bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP" ? "image/webp" : "";
  if (!mime || mime !== file.mimeType) throw new GrantError("invalid");
  return { type: "image_url", image_url: { url: "data:" + mime + ";base64," + file.data } };
}

/** Called under the same advisory lock as an ordinary dashboard message. Rejected
 * selections roll back the user message and every draft link together. */
async function admit(request: Request, prompt: string, model: string, signal: AbortSignal) {
  const { conversation: conversationId, attachmentIds: ids } = request;
  return db.transaction(async tx => {
    const [chat] = await tx.select({ id: conversations.id }).from(conversations)
      .where(eq(conversations.id, conversationId)).for("update");
    if (!chat) throw new GrantError("conflict");
    const prior = await tx.select().from(messages).where(eq(messages.conversationId, conversationId))
      .orderBy(asc(messages.createdAt), asc(messages.id));
    const history: Turn["history"] = [];
    let omit = false;
    for (const row of prior) {
      // Remember the turn UUID alongside the displayed model across server restarts.
      if (row.modell && "personalTurn" in row.modell && row.modell.personalTurn === request.id)
        throw new GrantError("conflict");
      if (row.role !== "user" && row.role !== "assistant") throw new GrantError("policy");
      // Owner-only command results and linked notices are never forwarded.
      if (row.role === "user") omit = !!row.noticeId || !!localOnly(row.content);
      if (!omit) history.push({ role: row.role, content: withClarificationContext(row, conversationId) });
    }
    const pending = and(eq(attachments.conversationId, conversationId), isNull(attachments.messageId),
      isNull(attachments.origin), inArray(attachments.id, ids));
    if (ids.length) {
      const meta = await tx.select({ filename: attachments.filename, mime: attachments.mimeType, sizeBytes: attachments.sizeBytes })
        .from(attachments).where(pending).for("update");
      if (meta.length !== ids.length) throw new GrantError("conflict");
      let encoded = 0;
      for (const file of meta) {
        const kind = attachmentKind(file.mime, file.filename);
        if (kind === "image" && /^image\/(jpeg|gif|webp|png)$/.test(file.mime))
          encoded += 4 * Math.ceil(file.sizeBytes / 3) + file.mime.length + 13;
        else if (kind !== "text") throw new GrantError("invalid");
      }
      if (encoded > 16 * 1024 * 1024 || !fitsMessage(meta.map(row => ({ sizeBytes: row.sizeBytes, video: false }))))
        throw new GrantError("invalid");
    }
    const modell = { modell: "ChatGPT · " + model, auto: false, denktiefe: null, personalTurn: request.id };
    const [user] = await tx.insert(messages).values({ conversationId, role: "user", content: prompt, modell })
      .returning({ id: messages.id });
    if (!user) throw new GrantError("unavailable");
    if (ids.length) {
      const linked = await tx.update(attachments).set({ messageId: user.id }).where(pending).returning();
      if (linked.length !== ids.length) throw new GrantError("conflict");
      const ordered = new Map(linked.map(file => [file.id, file]));
      history.push({ role: "user", content: [{ type: "text", text: prompt }, ...ids.map(id => part(ordered.get(id)!))] });
    } else history.push({ role: "user", content: prompt });
    signal.throwIfAborted();
    return { history, id: user.id };
  });
}

/** No HTTP lifetime here. The caller supplies the one authenticated plan binding. */
export async function runPersonalConversation(request: Request, opts: Turn, turn: typeof runLukasTurn) {
  const plan = personalPlan(), { conversation: conversationId } = request;
  if (!plan || !opts.signal || localOnly(opts.userText)) throw new GrantError("policy");
  const release = beginPersonalTurn(conversationId, request.id, request.cancel);
  if (!release) throw new GrantError("conflict");
  let saved: number | undefined;
  const steps: ToolStep[] = [];
  try {
    return await turn({
      ...opts, conversationId, history: [],
      async onToolStep(step) {
        if (classifyOutboundData([step.input, step.result]) === "ordinary") steps.push(step);
        await opts.onToolStep?.(step);
      },
      personalConversation: {
        async admit() {
          await plan.check();
          const user = await admit(request, opts.userText, plan.model, plan.signal);
          saved = user.id;
          request.accepted(user.id);
          await plan.check();
          if (request.attachmentIds.length) await markExternalContent(conversationId, "attachment_read");
          markCurrentInput(user.id, operatorName(), opts.userText);
          await rememberUserMessage(opts.userText, "dashboard");
          return user.history;
        },
        async save(text) {
          await plan.check();
          request.validate(text);
          await db.transaction(async tx => {
            const [last] = await tx.select({ id: messages.id }).from(messages)
              .where(eq(messages.conversationId, conversationId)).orderBy(desc(messages.id)).limit(1);
            if (!saved || last?.id !== saved) throw new GrantError("conflict");
            const [answer] = await tx.insert(messages).values({
              conversationId, role: "assistant", content: text, steps: steps.length ? steps : null,
            }).returning({ id: messages.id });
            if (!answer) throw new GrantError("unavailable");
            await attachFilms(tx, conversationId, answer.id);
            plan.signal.throwIfAborted();
          });
          await rememberAssistantMessage(text, "dashboard");
        },
      },
    });
  } catch (error) {
    if (error instanceof WorkBusy) throw new GrantError("conflict");
    throw error;
  } finally { release(); }
}

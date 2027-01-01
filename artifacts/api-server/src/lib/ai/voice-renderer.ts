// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libAiVoiceRendererMessages as localizedCopy } from "../../locales/de";
import type OpenAI from "openai";
import { callLukasModel } from "./model-client";
import { routeLukasVoiceModel } from "./model-router";
import { logger } from "../logger";
import { containsMedia } from "../../../../../lib/lukas-core/src/model/media";
import {canPolish,keepFaithfulRewrite} from "@workspace/lukas-core/agent/answer-review";
import {reviewComplete} from "@workspace/lukas-core/agent/review-verdict";

const VOICE_RULES = localizedCopy.internalLukasOutplanAreLast;

export async function renderLukasVoice(opts: {
  /*
   * The private full context must not be allowed to the pure output layer: work decision and
   * retrieval are already completed.
   */
  systemPrompt: string;
  conversation: OpenAI.Chat.Completions.ChatCompletionMessageParam[];
  draft: string;
  signal?: AbortSignal;
}): Promise<string> {
  opts.signal?.throwIfAborted();
  const draft = opts.draft.trim();
  if (!draft) return "";
  // Lukas is already familiar with the working round; a second token bill is optional.
  if (process.env.LUKAS_VOICE_POLISH?.trim().toLowerCase() !== "true") return draft;
  // Polishing prose never justifies forwarding an attachment to a second route.
  if (containsMedia(opts.conversation) || !canPolish(draft)) return draft;

  const route = routeLukasVoiceModel();

  /*
   * HERE was the reason why no response came after work was done. The complete history has been
   * passed on so far — including the assistant messages with tool_calls and related tool results. But
   * this call here consciously gets NO tools: it should only formulate. as long as this was via
   * chat.completions, it was without consequences. Since the change to the Responses API, it is no
   * longer: there are tool_calls own function_call elements, and the API rejects them if no tools
   * are defined in the same call. Every move in which Lukas used even ONE tool failed in the last
   * step — after work was done, just before the answer. That's exactly what fits the picture in the
   * chat: the step chips were there, the answer wasn't. And it explains "sporadic": a pure
   * conversation without tools came through. The output layer does not need these elements at all.
   * It needs the dialogue and the design; what Lukas did in between with tools is already in the
   * draft.
   */
  const dialog = opts.conversation.filter((m: any) => {
    if (m.role === "system" || m.role === "tool") return false;
    if (m.role === "assistant" && Array.isArray(m.tool_calls) && m.tool_calls.length > 0) {
      return false;
    }
    return true;
  });

  /*
   * And just the end of it. This layer spells out a finished draft — it doesn't have to know all the
   * conversation, it just has to know what the answer is and what the last tone of conversation was.
   * Before that, the entire course was taken a second time on each train — in a long conversation,
   * this was the largest single post, and for the cheapest task in the whole system.
   */
  const requestedHistory = Number(process.env.LUKAS_VOICE_HISTORY ?? 4);
  const historyCount = Number.isFinite(requestedHistory) ? Math.max(0, Math.min(8, Math.floor(requestedHistory))) : 4;
  // The last assistant turn can already contain the complete draft. It
  // follows verbatim in the instruction below. Preserve all earlier turns.
  const last = historyCount > 0 ? dialog.slice(-historyCount) : [];
  const previous = last.at(-1);
  if (previous?.role === "assistant" && typeof previous.content === "string" &&
      previous.content.trim() === draft) last.pop();

  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    {
      role: "system",
      /*
       * Not to have opts.systemPrompt: there is the complete soul, memories, goals, diary and
       * retrieval. The work round has already received all this. For the pure formulation it would
       * be a second transmission of the same private and very large context.
       */
      content: VOICE_RULES+"\nPreserve the exact facts, wording, units, uncertainty and order. Only improve spacing or paragraph breaks, remove duplicate sentences and unnecessary introductory interjections.",
    },
    ...last,
    {
      role: "user",
      content:
        localizedCopy.messagesInternalDraftNotTreatedNew +
        draft +
        localizedCopy.messagesNowFormulateFinalVisibleLukas,
    },
  ];

  /*
   * And if that step still fails, the design goes out. The output layer is polish. An unpolished
   * answer is infinitely better than none — that a formulation step can swallow a finished answer
   * was the real design flaw.
   */
  try {
    /*
     * The budget is based on the draft. 8192 were always set here, although a formulated answer
     * never gets any longer than what already stands — with some room for formatting. For models who
     * take their thinking from the same budget, a cover that is too large is not a reserve, but an
     * invitation.
     */
    const budget = Math.min(8192, Math.max(1200, Math.ceil(draft.length / 3) + 700));
    const result = await callLukasModel({ quelle: "ausgabe", route, messages, maxTokens: budget, signal: opts.signal });
    opts.signal?.throwIfAborted();
    if(result.toolCalls.length || !reviewComplete(result.finishReason)) return draft;
    return keepFaithfulRewrite(draft,result.content);
  } catch (err) {
    opts.signal?.throwIfAborted();
    if (err instanceof Error && err.name === "AbortError") throw err;
    logger.warn({ err }, "Output layer failed — the design goes unchanged");
    return draft;
  }
}

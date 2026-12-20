// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type OpenAI from "openai";
import { logger } from "../logger";
import { BILD_MARKE } from "./image-marker";
import { activeRoutingTask, previousRoutingTask } from "./model-router";
import { kontextObergrenze } from "./context-tier";

/*
 * The value was 220,000 characters — about 60,000 tokens — and when a thread reaches this size, it's
 * paid again every round in full length, and a move with ten rounds of tools ten times. For a model
 * window, it was meant to be generous; for the bill, it's the most expensive item ever. Short
 * conversations take only 32,000 characters by default. Code, analysis, research, and complex
 * contracts keep 60,000. What lies in front of it is NOT lost: the raw course remains completely in
 * the database, relevant locations come back via targeted memory retrieval.
 */
const DEFAULT_MAX_CONTEXT_CHARS = 32_000;
const DEFAULT_COMPLEX_CONTEXT_CHARS = 60_000;
const SCHNITT_STUFE = 4;

function contentCost(content: unknown): number {
  if (typeof content === "string") return content.length;
  if (!Array.isArray(content)) return 200;

  let total = 0;
  for (const part of content as any[]) {
    if (part?.type === "text") total += String(part.text ?? "").length;
    else if (part?.type === "image_url") total += 2500; // Build tokens instead of Base64 length.
    else if (part?.type === "file") total += 8000;
    else total += 500;
  }
  return total;
}

function messageCost(message: OpenAI.Chat.Completions.ChatCompletionMessageParam): number {
  const m = message as any;
  let total = 100 + contentCost(m.content);
  if (Array.isArray(m.tool_calls)) {
    total += m.tool_calls.reduce(
      (sum: number, tc: any) =>
        sum + String(tc?.function?.name ?? "").length + String(tc?.function?.arguments ?? "").length + 100,
      0,
    );
  }
  return total;
}

/*
 * WHAT THE BORDERS PAY — and why that has changed. So far, the system prompt counted. It is 16,000
 * to 25,000 characters long with soul, tool rules, memories and state; from 32,000, thus for the
 * actual course often remained under 10,000 — two or three changes. Lukas "forgot" so in the middle
 * of the conversation, what was just talked about, and that was not a model error, but this
 * calculation. Who sets LUKAS_CONTEXT_MAX_CHARS, continues to set a ALL boundary including system
 * prompt – an express cost limit remains one.
 */
function kontextGrenze(messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[], faktor = 1): { grenze: number; gesamt: boolean } {
  const explizit = Number(process.env.LUKAS_CONTEXT_MAX_CHARS);
  const basis = Number.isFinite(explizit) && explizit > 0
    ? { grenze: Math.max(12_000, Math.floor(explizit)), gesamt: true }
    : { grenze: maxContextChars(messages), gesamt: false };
  // Higher context level: baseline times factor, capped by the upper limit, but never below the
  // baseline (context-level.ts).
  if (!(faktor > 1)) return basis;
  return { ...basis, grenze: Math.max(basis.grenze, Math.min(Math.floor(basis.grenze * faktor), kontextObergrenze())) };
}

function maxContextChars(messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[]): number {

  // The last real user messages determine the depth, a short "continued" after a code search must
  // not throw away the necessary context, the history and all memories remain unchanged.
  const users = messages.filter(m => m.role === "user" && !isToolImage(m));
  const current = users.at(-1);
  const text = typeof current?.content === "string" ? current.content : Array.isArray(current?.content)
    ? current.content.filter(p => p.type === "text").map(p => (p as { text: string }).text).join("\n") : "";
  const aufgabe = activeRoutingTask(text, previousRoutingTask(users, text)).slice(-4000);
  const komplex = /repo|github|typescript|javascript|python|code|programmier|implementier|skript|debug|deploy|fehler|recherch|analys|strategie|architektur|verglei|audit|projekt|website|webseite|https?:|datei|dokument|konzept|mehrere|schritt.fuer.schritt/i.test(aufgabe) ||
    Boolean(current && typeof current.content !== "string");
  if (!komplex) return DEFAULT_MAX_CONTEXT_CHARS;
  const configured = Number(process.env.LUKAS_CONTEXT_COMPLEX_MAX_CHARS ?? DEFAULT_COMPLEX_CONTEXT_CHARS);
  return Number.isFinite(configured) && configured > 0
    ? Math.max(DEFAULT_MAX_CONTEXT_CHARS, Math.floor(configured))
    : DEFAULT_COMPLEX_CONTEXT_CHARS;
}

function isToolImage(message: OpenAI.Chat.Completions.ChatCompletionMessageParam): boolean {
  return Array.isArray(message.content) && message.content.some((p: any) =>
    p?.type === "text" && String(p.text ?? "").includes(BILD_MARKE));
}

/**
 * Everything stays permanently in DB/Memory. Only if a thread becomes larger than the active model
 * window, a suffix is packed for THIS model call. The current turn always stays in; old relevant
 * positions already come back from the original archive via buildSystemPrompt -> memoryContextFor.
 */
export function fitLukasContext(
  messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[],
  faktor = 1,
): OpenAI.Chat.Completions.ChatCompletionMessageParam[] {
  return passeKontextAn(messages, faktor).messages;
}

/** Like fitLukasContext, but additionally reports how many messages have been omitted. */
export function passeKontextAn(
  messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[],
  faktor = 1,
): { messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[]; weggelassen: number } {
  const { grenze, gesamt } = kontextGrenze(messages, faktor);
  const systemMessages = messages.filter((m) => m.role === "system");
  const nonSystem = messages.filter((m) => m.role !== "system");
  const systemCost = systemMessages.reduce((sum, message) => sum + messageCost(message), 0);
  const verlaufCost = nonSystem.reduce((sum, message) => sum + messageCost(message), 0);
  if ((gesamt ? systemCost + verlaufCost : verlaufCost) <= grenze) return { messages, weggelassen: 0 };

  const budget = gesamt ? Math.max(0, grenze - systemCost - 1500) : grenze;
  // Entire dialogs instead of individual messages: current question and all related tool
  // calls/results remain together.
  const groups: typeof nonSystem[] = [];
  for (const message of nonSystem) {
    const toolImage = isToolImage(message);
    if ((message.role === "user" && !toolImage) || groups.length === 0) groups.push([]);
    groups[groups.length - 1].push(message);
  }
  const kosten = groups.map((g) => g.reduce((sum, m) => sum + messageCost(m), 0));
  let start = groups.length;
  let used = 0;
  for (let i = groups.length - 1; i >= 0; i--) {
    // Protect the immediately preceding exchange as well as the current one.
    // Optional memory must not displace the answer a follow-up refers to.
    if (groups.length - i > 2 && used + kosten[i] > budget) break;
    start = i;
    used += kosten[i];
  }
  /*
   * CUT IN STAGE instead of train-by-train. If the beginning of the history trails with each message
   * by a change, the prefix is different each time — the provider cache then NEVER hits the history,
   * and each move pays for it. The cut therefore jumps in steps of CUT_STAGE: for a few messages,
   * the beginning remains byte-like and is read at cache price.
   */
  const stufe = Math.ceil(start / SCHNITT_STUFE) * SCHNITT_STUFE;
  start = Math.min(stufe, Math.max(0, groups.length - 2));
  const kept = groups.slice(start).flat();
  used = kosten.slice(start).reduce((a, b) => a + b, 0);
  while (kept[0]?.role === "tool") kept.shift();
  if ((gesamt ? systemCost : 0) + used > grenze) {
    logger.info({ systemCost, currentTurnCost: used, grenze }, "Current train exceeds contextual goal; remains complete");
  }

  const dropped = nonSystem.length - kept.length;
  // No eviction in a long single turn. Keep the original prefix, including
  // the position of safety and progress messages. No spurious archive hint.
  if (dropped === 0) return { messages, weggelassen: 0 };
  const archiveHint: OpenAI.Chat.Completions.ChatCompletionSystemMessageParam = {
    role: "system",
    content:
      `KONTEXTFENSTER-HINWEIS: ${dropped} ältere Nachrichten dieses Threads sind aus Platzgründen ` +
      `nicht wörtlich in diesem einzelnen Modellaufruf enthalten. Sie sind NICHT vergessen oder gelöscht: ` +
      `sie liegen im kanonischen Chat-Archiv und im Lukas-Gedächtnis. Relevante alte Originalstellen wurden ` +
      `für die aktuelle Frage bereits per Memory-Retrieval gesucht; bei weiterer Unsicherheit nutze query_memory.`,
  };

  logger.info({ verlaufCost, systemCost, grenze, gesamt, dropped, kept: kept.length }, "Lukas context window packed");
  return { messages: [...systemMessages, archiveHint, ...kept], weggelassen: dropped };
}

/*
 * The changing part is HERED BACK HISTORY. The system prompt ends on state of mind, reminders,
 * budget — things that change with each message. If this was before the course, the prefix was new
 * every time: the course (for long conversations of the largest posts) was NEVER read from the cache
 * between two messages. The core and all the earlier changes are byte-like to the last message.
 * content is better: reminders of the question are right in front of her. Only for providers who
 * accept system inputs in the middle of the process clean (OpenAI). Anthropic collects all system
 * parts upstairs anyway and has its own cache brands; local chat templates do not always tolerate
 * it.
 */
export function wechselndenTeilHinterVerlauf(
  messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[],
  trenner: string,
): OpenAI.Chat.Completions.ChatCompletionMessageParam[] {
  const idx = messages.findIndex((m) => m.role === "system" && typeof m.content === "string" && m.content.includes(trenner));
  if (idx < 0) return messages;
  const [stabil, ...rest] = (messages[idx].content as string).split(trenner);
  const wechselnd = rest.join("\n").trim();
  let ziel = -1;
  for (let i = messages.length - 1; i > idx; i--) {
    if (messages[i].role === "user" && !isToolImage(messages[i])) { ziel = i; break; }
  }
  const out = [...messages];
  if (ziel < 0 || !wechselnd) {
    out[idx] = { role: "system", content: wechselnd ? `${stabil}\n${wechselnd}` : stabil };
    return out;
  }
  out[idx] = { role: "system", content: stabil.trimEnd() };
  out.splice(ziel, 0, { role: "system", content: `AKTUELLER STAND (gilt für die folgende Nachricht):\n${wechselnd}` });
  return out;
}

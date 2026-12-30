// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
/*
 * The chat is designed to create the answer instead of showing it on the piece and to make the
 * thinking path visible where the provider delivers it (OpenAI: Reasoning summary,
 * OpenRouter/DeepSeek: reasoning). Streaming is only done if a caller onDelta enters; all other ways
 * (phone, benchmarks, background work) remain with the previous single call. The helpers here put
 * together the same result from the stream that the single call would deliver: text, tool calls,
 * consumption.
 */

export type StreamDelta = { art: "text" | "denken"; text: string } | { art: "neu" };
export type OnDelta = (d: StreamDelta) => void;

/** Read Server-Sent Events: provides name and data line(s) for each event. */
export async function* sseEvents(body: ReadableStream<Uint8Array> | null): AsyncGenerator<{ event?: string; data: string }> {
  if (!body) return;
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let puffer = "";
  let event: string | undefined;
  let dataValue: string[] = [];
  const out = function* () {
    if (dataValue.length) yield { event, data: dataValue.join("\n") };
    event = undefined; dataValue = [];
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (value) puffer += decoder.decode(value, { stream: true });
    let i: number;
    while ((i = puffer.indexOf("\n")) >= 0) {
      const line = puffer.slice(0, i).replace(/\r$/, "");
      puffer = puffer.slice(i + 1);
      if (line === "") { yield* out(); continue; }
      if (line.startsWith(":")) continue;
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) dataValue.push(line.slice(5).replace(/^ /, ""));
    }
    if (done) break;
  }
  if (puffer.trim().startsWith("data:")) dataValue.push(puffer.trim().slice(5).trim());
  yield* out();
}

/** Surely pass on: an error in the display must never cost the model call. */
export function safe(onDelta: OnDelta | undefined): OnDelta {
  return (d) => { try { onDelta?.(d); } catch { /* Anzeige egal */ } };
}

export type ChatStreamResult = {
  id?: string;
  model?: string;
  content: string;
  toolCalls: Array<{ id: string; name: string; arguments: string }>;
  finishReason: string;
  usage?: any;
  reasoningDetails?: unknown[];
};

/**
 * OpenAI-compatible /chat/completions with stream:true (OpenRouter, Ollama, vLLM, Gemini
 * compatibility).
 */
/*
 * Open models such as Qwen or DeepSeek write their thoughts into the answer, between <think> and
 * </think>, unless their server separates them. Nobody asked for them as an answer.
 */
const OPEN = "<think>", CLOSE = "</think>";
export function withoutThinking(content: string): string {
  return content.replace(/^\s*<think>[\s\S]*?(?:<\/think>\s*|$)/, "");
}
function separateThinking(emit: OnDelta): { push: (text: string) => void; end: () => void } {
  let state: "start" | "think" | "after" | "answer" = "start", held = "";
  const push = (text: string) => {
    held += text;
    if (state === "start") {
      const begin = held.trimStart();
      if (begin.length < OPEN.length && OPEN.startsWith(begin)) return;
      if (begin.startsWith(OPEN)) { state = "think"; held = begin.slice(OPEN.length); } else state = "answer";
    }
    if (state === "think") {
      const end = held.indexOf(CLOSE);
      // The end mark may arrive in pieces.
      const ready = end >= 0 ? end : Math.max(0, held.length - CLOSE.length + 1);
      if (ready) emit({ art: "denken", text: held.slice(0, ready) });
      held = held.slice(end >= 0 ? end + CLOSE.length : ready);
      if (end < 0) return;
      state = "after";
    }
    if (state === "after") {
      held = held.trimStart();
      if (!held) return;
      state = "answer";
    }
    if (held) emit({ art: "text", text: held });
    held = "";
  };
  const end = () => { if (held) emit({ art: state === "think" ? "denken" : "text", text: held }); held = ""; };
  return { push, end };
}

/** `onStart` runs once, with the first event of the answer. */
export async function readChatStream(body: ReadableStream<Uint8Array> | null, onDelta: OnDelta, onStart?: () => void): Promise<ChatStreamResult> {
  const erg: ChatStreamResult = { content: "", toolCalls: [], finishReason: "stop" };
  const tools = new Map<number, { id: string; name: string; arguments: string }>();
  const reasoningPath: any[] = [];
  let done = false, finish = false, malformed = false;
  const answer = separateThinking((delta) => { if (delta.art === "text") erg.content += delta.text; onDelta(delta); });
  for await (const { data } of sseEvents(body)) {
    onStart?.();
    onStart = undefined;
    if (data === "[DONE]") { done = true; break; }
    let chunk: any;
    try { chunk = JSON.parse(data); } catch { malformed = true; continue; }
    if (chunk.error) throw new Error(`Stream: ${JSON.stringify(chunk.error).slice(0, 500)}`);
    if (chunk.id && !erg.id) erg.id = String(chunk.id);
    if (chunk.model && !erg.model) erg.model = String(chunk.model);
    // Some compatible endpoints split totals and cache details across events.
    // These are cumulative snapshots, never increments.
    if (chunk.usage) {
      const usage = erg.usage ??= {};
      for (const [k, v] of Object.entries(chunk.usage)) {
        if (v == null || k === "__proto__") continue;
        if (k.endsWith("_tokens_details") && typeof v === "object" && !Array.isArray(v)) {
          // A later partial snapshot may contain explicit null placeholders.
          const fields = Object.entries(v).filter(([key, value]) => key !== "__proto__" && value != null);
          usage[k] = { ...usage[k], ...Object.fromEntries(fields) };
        } else usage[k] = v;
      }
    }
    const choice = chunk.choices?.[0];
    if (!choice) continue;
    const delta = choice.delta ?? {};
    if (typeof delta.content === "string" && delta.content) answer.push(delta.content);
    const think = typeof delta.reasoning === "string" ? delta.reasoning : typeof delta.reasoning_content === "string" ? delta.reasoning_content : "";
    if (think) onDelta({ art: "denken", text: think });
    if (Array.isArray(delta.reasoning_details)) {
      for (const part of delta.reasoning_details) addReasoningPathAn(reasoningPath, part);
    }
    for (const tc of delta.tool_calls ?? []) {
      const idx = Number(tc.index ?? tools.size);
      const w = tools.get(idx) ?? { id: "", name: "", arguments: "" };
      if (tc.id) w.id = String(tc.id);
      if (tc.function?.name) w.name += String(tc.function.name);
      if (tc.function?.arguments) w.arguments += String(tc.function.arguments);
      tools.set(idx, w);
    }
    if (choice.finish_reason) { finish = true; erg.finishReason = String(choice.finish_reason); }
  }
  answer.end();
  // A dropped tool fragment could otherwise turn missing arguments into {}.
  // Some compatible servers send a terminal choice instead of a DONE marker.
  if (tools.size && (malformed || (!finish && !done) ||
      (finish && !["stop", "tool_calls", "function_call"].includes(erg.finishReason)))) {
    throw new Error("Incomplete tool call stream");
  }
  erg.toolCalls = [...tools.entries()].sort((a, b) => a[0] - b[0]).map(([i, w]) => ({
    id: w.id || `tool_${Date.now()}_${i}`, name: w.name, arguments: w.arguments || "{}",
  })).filter((w) => w.name);
  if (reasoningPath.length) erg.reasoningDetails = reasoningPath;
  return erg;
}

/** Add streamed reasoning_details (OpenRouter) to complete entries. */
function addReasoningPathAn(list: any[], part: any): void {
  if (!part || typeof part !== "object") return;
  const last = list[list.length - 1];
  const same = last && last.type === part.type && (last.index ?? null) === (part.index ?? null) && (last.id ?? null) === (part.id ?? last.id ?? null);
  if (!same) { list.push({ ...part }); return; }
  for (const field of ["text", "summary", "data"]) {
    if (typeof part[field] === "string") last[field] = (last[field] ?? "") + part[field];
  }
  for (const [k, v] of Object.entries(part)) if (!["text", "summary", "data"].includes(k) && v != null) last[k] = v;
}

export type AnthropicStreamResult = { id?: string; model?: string; content: any[]; stop_reason?: string; usage: any };

/** Combine Anthropic /v1/messages with stream:true to the usual response form. */
export async function readAnthropicStream(body: ReadableStream<Uint8Array> | null, onDelta: OnDelta): Promise<AnthropicStreamResult> {
  const erg: AnthropicStreamResult = { content: [], usage: {} };
  const json: string[] = [];
  for await (const { event, data } of sseEvents(body)) {
    let e: any;
    try { e = JSON.parse(data); } catch { continue; }
    const typeValue = e.type ?? event;
    if (typeValue === "error") throw new Error(`Anthropic Stream: ${JSON.stringify(e.error ?? e).slice(0, 500)}`);
    if (typeValue === "message_start") {
      erg.id = e.message?.id; erg.model = e.message?.model;
      Object.assign(erg.usage, e.message?.usage ?? {});
    } else if (typeValue === "content_block_start") {
      erg.content[e.index] = { ...e.content_block };
      if (e.content_block?.type === "text") erg.content[e.index].text = e.content_block.text ?? "";
      json[e.index] = "";
    } else if (typeValue === "content_block_delta") {
      const block = erg.content[e.index];
      const d = e.delta ?? {};
      if (d.type === "text_delta" && block) {
        block.text = (block.text ?? "") + d.text;
        onDelta({ art: "text", text: d.text });
      } else if (d.type === "thinking_delta") {
        onDelta({ art: "denken", text: d.thinking });
      } else if (d.type === "input_json_delta") {
        json[e.index] = (json[e.index] ?? "") + (d.partial_json ?? "");
      }
    } else if (typeValue === "content_block_stop") {
      const block = erg.content[e.index];
      if (block?.type === "tool_use") {
        try { block.input = json[e.index] ? JSON.parse(json[e.index]) : (block.input ?? {}); } catch { block.input = {}; }
      } else if (block?.type === "thinking") onDelta({ art: "denken", text: "\n\n" });
    } else if (typeValue === "message_delta") {
      if (e.delta?.stop_reason) erg.stop_reason = e.delta.stop_reason;
      for (const [k, v] of Object.entries(e.usage ?? {})) if (v != null) erg.usage[k] = v;
    }
  }
  erg.content = erg.content.filter(Boolean);
  return erg;
}

// Preserve the existing module API for consumers.
export type { StreamDelta as StromDelta };
export { sseEvents as sseEreignisse };
export { safe as sicher };
export type { ChatStreamResult as ChatStromErgebnis };
export { readChatStream as leseChatStrom };
export type { AnthropicStreamResult as AnthropicStromErgebnis };
export { readAnthropicStream as leseAnthropicStrom };

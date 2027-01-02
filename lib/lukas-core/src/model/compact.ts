// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import { modelCompactMessages as localizedCopy } from "../locales/de.ts";
import { questionEvidence } from "./evidence-windows.ts";
import { analysisCache } from "./reusable-analysis.ts";
import type OpenAI from "openai";
import { storeResult, previewResult, resultCapacity, restrictedView } from "./result-store.ts";
import { contextAnchors, messageTextChars } from "./context-facts.ts";

type Message = OpenAI.Chat.Completions.ChatCompletionMessageParam;
type Depth = { geschont?: number; abZeichen?: number };

function setting(value: unknown, fallback: number): number {
  const n = Number(value);
  return value !== "" && Number.isSafeInteger(n) && n >= 0 ? n : fallback;
}

const threshold = setting(process.env.LUKAS_VERDICHTEN_AB, 4000);
const head = setting(process.env.LUKAS_VERDICHTEN_KOPF, 1200);
const tail = setting(process.env.LUKAS_VERDICHTEN_FUSS, 400);
const recent = setting(process.env.LUKAS_VERDICHTEN_GESCHONT, 2);
export const COMPACTED_MARKER = "[…gekürzt…]";

// Opt-in for long tool runs. A larger conversation window need not
// re-send every old tool body. Original results remain in the task store.
const compactProfile = process.env.LUKAS_VERDICHTEN_PROFIL === "kompakt";
function retention(messages: readonly Message[], depth?: Depth) {
  if (!compactProfile) return {
    protect: Math.max(recent, setting(depth?.geschont, 0)),
    min: Math.max(threshold, setting(depth?.abZeichen, 0)),
  };
  // The model must see every result from the latest batch at least once.
  // Progress notices may follow tool messages before the next request.
  let batch = 0;
  for (let i = messages.length - 1; i >= 0; --i) {
    if (messages[i].role === "system") continue;
    if (messages[i].role !== "tool") break;
    batch++;
  }
  return { protect: Math.max(2, recent, batch), min: threshold };
}

// Compress only runs of byte-for-byte identical complete lines. Preserve both
// edges, exact counts, newlines, and every changed line. A new transcript view
// is built for each call. The stored tool outcome itself stays untouched.
const runMarker = "[…identische Zeile ";
function foldRepeatedLines(text: string): string {
  if (text.length < 640 || text.length > 256_000 || !text.includes("\n") || text.includes(runMarker)) return text;
  let start = 0, outputStart = 0;
  let out = "";
  while (start < text.length) {
    const next = text.indexOf("\n", start) + 1;
    if (!next) break;
    const line = text.slice(start, next);
    let end = next;
    while (text.startsWith(line, end)) end += line.length;
    const count = (end - start) / line.length;
    if (count >= 5 && end - next - line.length >= 512) {
      out += text.slice(outputStart, next) + runMarker + localizedCopy.foldRepeatedLinesOther + (count - 2) + " Mal…]\n";
      outputStart = end - line.length;
    }
    start = end;
  }
  return outputStart ? out + text.slice(outputStart) : text;
}

// Offsets are UTF-16 indices, matching lies_ergebnis. Never split a surrogate pair.
// Local navigation index over the omitted range, never a new assertion.
// Offsets always refer to the unmodified original. Do not copy arbitrary
// untrusted text into instructions or split a file to obtain these counts.
const cachedIndex = analysisCache<string>();
function evidenceIndex(text: string, start: number, end: number) {
  return cachedIndex(JSON.stringify(["offsets-v1",start,end]),text,() => scanEvidence(text,start,end));
}
function scanEvidence(text: string, start: number, end: number) {
  const pattern = /^(?:diff --git |@@ |───── |(?:export (?:default )?)?(?:async )?(?:class|function|interface|def|type) [\w$]+|(?:FAIL|ERROR|FATAL|Fehler)\b|https?:\/\/|[ \t]{1,6}https?:\/\/)/gm;
  const offsets: number[] = [];
  pattern.lastIndex = start;
  while (offsets.length < 10) {
    const found = pattern.exec(text);
    if (!found || found.index >= end) break;
    offsets.push(found.index);
  }
  return offsets.length ? "[Datei-, Symbol-, Diff-, Fehler- oder Linkpositionen im Original: " + offsets.join(", ") + "]\n" : "";
}

function shorten(createFrom:typeof storeResult, text: string, retrievable: boolean, source?: string, requireOriginal = false, question = ""): string {
  if (text.length <= head + tail + 64) return text;
  const start = head - Number(head > 0 && /[\uD800-\uDBFF]/.test(text[head - 1]));
  const end = text.length - tail + Number(tail > 0 && /[\uDC00-\uDFFF]/.test(text[text.length - tail]));
  const ref = retrievable ? createFrom(text, undefined, source) : undefined;
  if ((compactProfile || requireOriginal) && !ref) return text;
  const notice = ref
    ? 'lies_ergebnis({ref:"' + ref + '", offset:' + start + '})'
    : localizedCopy.noticeShortenNoLocalRetrieval;
  const gap = "\n" + COMPACTED_MARKER + " " + (end - start) + localizedCopy.gapShortenSignsWouldPaidAgain + notice + "\n";
  if (gap.length >= end - start) return text;
  const anchors = contextAnchors(text, start, end, Math.min(740, end-start-gap.length-1));
  const index = ref ? evidenceIndex(text, start, end) : "";
  const extra = gap.length + anchors.length + index.length < end - start ? index : "";
  const excerpts=ref && question && source && /^(?:browse_page|fetch_url|github_read_path|read_file|read_document|lies_datei)$/.test(source)
    ? questionEvidence(text,question,start,end) : "";
  const room=end-start-gap.length-anchors.length-extra.length;
  return text.slice(0, start) + gap + anchors + extra + (excerpts.length<room ? excerpts : "") + text.slice(end);
}

function eligible(message: Message, min: number): message is OpenAI.Chat.Completions.ChatCompletionToolMessageParam & {content: string} {
  return message.role === "tool" && typeof message.content === "string" &&
    message.content.length > Math.max(min, head + tail + 64) &&
    !message.content.includes(COMPACTED_MARKER);
}

/** Only ask the application for a reader when a long result ages out.
 * Short exact duplicates refer to an earlier, complete turn-local copy. */
export function needsResultReader(messages: readonly Message[], depth?: Depth): boolean {
  const { min, protect: keep } = retention(messages, depth);
  let protect = keep;
  for (let i = messages.length - 1; i >= 0; --i) {
    const message = messages[i];
    if (message.role === "tool" && protect-- <= 0 && eligible(message, min) &&
        foldRepeatedLines(message.content).length > Math.max(min, head + tail + 64)) return true;
  }
  return false;
}

/**
 * How many results have been shortened so far when that happens in batches.
 *
 * Shortening one more result in every round changes text the provider has just stored, so nothing
 * after it is ever read from the cache. In a batch the text stays as sent until enough has piled
 * up. Reading along the transcript gives the same places in every later round.
 */
function shortenedInBatches(results: readonly string[], min: number, protect: number, batch: number): number {
  let done = 0, waiting = 0;
  for (let i = 0; i < results.length - protect; ++i) {
    if (results[i].length > min) waiting += results[i].length;
    if (waiting > batch) { done = i + 1; waiting = 0; }
  }
  return done;
}

/** Characters of old results that may wait before they are shortened together, for providers that
 * sell repeated text cheaper. */
export const COMPACTION_BATCH = setting(process.env.LUKAS_VERDICHTEN_BUENDEL, 40_000);

/** Prepare a disposable view of the transcript. Only tool text changes.
 * Keep call/result ordering, the original inputs, and the newest results.
 * An increased depth can always recover the original text. */
// Only IDs already past the protected tail can enter a first-use handoff.
export function handoffCandidates(messages:Message[], retrievable:boolean, depth?:Depth) {
  const ids=new Set<string>();
  if(!retrievable) return ids;
  const {min,protect}=retention(messages,depth);
  let protectedLeft=protect;
  for(let i=messages.length-1;i>=0;i--){
    const m=messages[i];
    if(m.role==="tool" && protectedLeft--<=0 && eligible(m,min)) ids.add(m.tool_call_id);
  }
  return ids;
}

export function compactToolResults(messages:Message[], retrievable=true, depth?:Depth,
    batch=0, handoffReads?:ReadonlySet<string>):Message[] {
  return compactView(storeResult,messages,retrievable,depth,batch,handoffReads);
}

export function immediateCompactChars(messages:Message[],retrievable:boolean,depth?:Depth) {
  return messageTextChars(compactView(previewResult,messages,retrievable,depth));
}

function compactView(
  createFrom:typeof storeResult,
  messages: Message[],
  retrievable = true,
  depth?: Depth,
  batch = 0,
  handoffReads?: ReadonlySet<string>,
): Message[] {
  messages = restrictedView(messages);
  const { min, protect: recentResults } = retention(messages, depth);
  let keep = recentResults;
  if (batch > 0 && !compactProfile) {
    const results = messages.filter(m => m.role === "tool").map(m => typeof m.content === "string" ? m.content : "");
    keep = Math.max(keep, results.length - shortenedInBatches(results, min, keep, batch));
  }
  let protect = keep;
  const retained = new Set<number>();
  const early = new Set<number>();
  const addressable = new Set<string>();
  const foldedByText = new Map<string, string>();
  for (let i = messages.length - 1; i >= 0; --i) {
    const message = messages[i];
    if (message.role !== "tool") continue;
    const normallyKept = protect-- > 0;
    // A changed model cannot reuse the old model's cached prefix. Compact
    // earlier successful reads once, keeping the latest batch and depth limits.
    // A handoff keeps the same representation past the batch threshold.
    // Otherwise an old duplicate can suddenly become a reference to a
    // different message and invalidate every later byte.
    const transition = retrievable && protect < keep - recentResults &&
      handoffReads?.has(message.tool_call_id) && eligible(message, min);
    if (transition) early.add(i);
    if (normallyKept && !transition) retained.add(i);
    // Never print a reference that this very pass would evict.
    else if (retrievable && addressable.size < resultCapacity && eligible(message, min)) {
      const folded = foldedByText.get(message.content) ?? foldRepeatedLines(message.content);
      foldedByText.set(message.content, folded);
      if (folded.length > Math.max(min, head + tail + 64)) addressable.add(message.content);
    }
  }
  const seen = new Map<string, number>();
  const sources = new Map<string,string>();
  let question="";
  let changed = false;
  const view = messages.map((message, index) => {
    if (message.role === "assistant") for (const call of message.tool_calls ?? []) {
      if (call.type === "function") sources.set(call.id,call.function.name);
    }
    if (message.role === "user") {
      seen.clear();
      question=typeof message.content==="string" ? message.content : "";
    }
    if (message.role !== "tool" || retained.has(index) || typeof message.content !== "string") return message;
    const original = message.content;
    if (original.includes(COMPACTED_MARKER)) return message;
    if (early.has(index)) {
      if (!addressable.has(original)) return message;
      const content = shorten(createFrom, original, true, sources.get(message.tool_call_id), true, question);
      if (content === original) return message;
      changed = true;
      return { ...message, content };
    }
    const previous = seen.get(original);
    if (previous !== undefined) {
      changed = true;
      return { ...message, content: localizedCopy.viewIdenticalToolResult + (index - previous) + " Nachrichten zuvor.]" };
    }
    if (original.length >= 512) seen.set(original, index);
    const folded = foldedByText.get(original) ?? foldRepeatedLines(original);
    // Never use offsets from the folded view to page through the full result.
    const content = folded.length > Math.max(min, head + tail + 64)
      ? shorten(createFrom, original, addressable.has(original), sources.get(message.tool_call_id), false, question) : folded;
    if (content === original) return message;
    changed = true;
    return { ...message, content };
  });
  return changed ? view : messages;
}

/** Characters only. Token counts and billing require provider receipts. */
export function charactersSaved(before: Message[], after: Message[]): number {
  const length = (list: Message[]) =>
    list.reduce((n, m) => n + (typeof m.content === "string" ? m.content.length : 0), 0);
  return Math.max(0, length(before) - length(after));
}

// Stable public names for existing applications and scripts.
export { compactToolResults as verdichteWerkzeugErgebnisse, charactersSaved as ersparnis };

// Preserve the existing module API for consumers.
export { COMPACTED_MARKER as VERDICHTET_MARKE };

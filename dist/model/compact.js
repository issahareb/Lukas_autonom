// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import { modelCompactMessages as localizedCopy } from "../locales/de.js";
import { storeResult as createFrom, resultCapacity, restrictedView } from "./result-store.js";
import { contextAnchors } from "./context-facts.js";
function setting(value, fallback) {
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
function retention(messages, depth) {
    if (!compactProfile)
        return {
            protect: Math.max(recent, setting(depth?.geschont, 0)),
            min: Math.max(threshold, setting(depth?.abZeichen, 0)),
        };
    // The model must see every result from the latest batch at least once.
    // Progress notices may follow tool messages before the next request.
    let batch = 0;
    for (let i = messages.length - 1; i >= 0; --i) {
        if (messages[i].role === "system")
            continue;
        if (messages[i].role !== "tool")
            break;
        batch++;
    }
    return { protect: Math.max(2, recent, batch), min: threshold };
}
// Compress only runs of byte-for-byte identical complete lines. Preserve both
// edges, exact counts, newlines, and every changed line. A new transcript view
// is built for each call. The stored tool outcome itself stays untouched.
const runMarker = "[…identische Zeile ";
function foldRepeatedLines(text) {
    if (text.length < 640 || text.length > 256_000 || !text.includes("\n") || text.includes(runMarker))
        return text;
    let start = 0, outputStart = 0;
    let out = "";
    while (start < text.length) {
        const next = text.indexOf("\n", start) + 1;
        if (!next)
            break;
        const line = text.slice(start, next);
        let end = next;
        while (text.startsWith(line, end))
            end += line.length;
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
function shorten(text, retrievable, source) {
    if (text.length <= head + tail + 64)
        return text;
    const start = head - Number(head > 0 && /[\uD800-\uDBFF]/.test(text[head - 1]));
    const end = text.length - tail + Number(tail > 0 && /[\uDC00-\uDFFF]/.test(text[text.length - tail]));
    const ref = retrievable ? createFrom(text, undefined, source) : undefined;
    if (compactProfile && !ref)
        return text;
    const notice = ref
        ? 'lies_ergebnis({ref:"' + ref + '", offset:' + start + '})'
        : localizedCopy.noticeShortenNoLocalRetrieval;
    const gap = "\n" + COMPACTED_MARKER + " " + (end - start) + localizedCopy.gapShortenSignsWouldPaidAgain + notice + "\n";
    if (gap.length >= end - start)
        return text;
    const anchors = contextAnchors(text, start, end, Math.min(740, end - start - gap.length - 1));
    return text.slice(0, start) + gap + anchors + text.slice(end);
}
function eligible(message, min) {
    return message.role === "tool" && typeof message.content === "string" &&
        message.content.length > Math.max(min, head + tail + 64) &&
        !message.content.includes(COMPACTED_MARKER);
}
/** Only ask the application for a reader when a long result ages out.
 * Short exact duplicates refer to an earlier, complete turn-local copy. */
export function needsResultReader(messages, depth) {
    const { min, protect: keep } = retention(messages, depth);
    let protect = keep;
    for (let i = messages.length - 1; i >= 0; --i) {
        const message = messages[i];
        if (message.role === "tool" && protect-- <= 0 && eligible(message, min) &&
            foldRepeatedLines(message.content).length > Math.max(min, head + tail + 64))
            return true;
    }
    return false;
}
/** Prepare a disposable view of the transcript. Only tool text changes.
 * Keep call/result ordering, the original inputs, and the newest results.
 * An increased depth can always recover the original text. */
export function compactToolResults(messages, retrievable = true, depth) {
    messages = restrictedView(messages);
    const { min, protect: keep } = retention(messages, depth);
    let protect = keep;
    const retained = new Set();
    const addressable = new Set();
    const foldedByText = new Map();
    for (let i = messages.length - 1; i >= 0; --i) {
        const message = messages[i];
        if (message.role !== "tool")
            continue;
        if (protect-- > 0)
            retained.add(i);
        // Never print a reference that this very pass would evict.
        else if (retrievable && addressable.size < resultCapacity && eligible(message, min)) {
            const folded = foldedByText.get(message.content) ?? foldRepeatedLines(message.content);
            foldedByText.set(message.content, folded);
            if (folded.length > Math.max(min, head + tail + 64))
                addressable.add(message.content);
        }
    }
    const seen = new Map();
    const sources = new Map();
    let changed = false;
    const view = messages.map((message, index) => {
        if (message.role === "assistant")
            for (const call of message.tool_calls ?? []) {
                if (call.type === "function")
                    sources.set(call.id, call.function.name);
            }
        if (message.role === "user")
            seen.clear();
        if (message.role !== "tool" || retained.has(index) || typeof message.content !== "string")
            return message;
        const original = message.content;
        if (original.includes(COMPACTED_MARKER))
            return message;
        const previous = seen.get(original);
        if (previous !== undefined) {
            changed = true;
            return { ...message, content: localizedCopy.viewIdenticalToolResult + (index - previous) + " Nachrichten zuvor.]" };
        }
        if (original.length >= 512)
            seen.set(original, index);
        const folded = foldedByText.get(original) ?? foldRepeatedLines(original);
        // Never use offsets from the folded view to page through the full result.
        const content = folded.length > Math.max(min, head + tail + 64)
            ? shorten(original, addressable.has(original), sources.get(message.tool_call_id)) : folded;
        if (content === original)
            return message;
        changed = true;
        return { ...message, content };
    });
    return changed ? view : messages;
}
/** Characters only. Token counts and billing require provider receipts. */
export function charactersSaved(before, after) {
    const length = (list) => list.reduce((n, m) => n + (typeof m.content === "string" ? m.content.length : 0), 0);
    return Math.max(0, length(before) - length(after));
}
// Stable public names for existing applications and scripts.
export { compactToolResults as verdichteWerkzeugErgebnisse, charactersSaved as ersparnis };
// Preserve the existing module API for consumers.
export { COMPACTED_MARKER as VERDICHTET_MARKE };

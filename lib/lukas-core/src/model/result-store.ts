// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import { modelResultStoreMessages as localizedCopy } from "../locales/de.ts";
/** Task-local result storage. The same payload gets the same keyed handle
 * within one task. Nested tasks are isolated. Handles expire after 30 minutes. */
import { AsyncLocalStorage } from "node:async_hooks";
import { createHmac, randomBytes } from "node:crypto";
import type OpenAI from "openai";
import { deniedToolImage } from "./media.ts";
type Message = OpenAI.Chat.Completions.ChatCompletionMessageParam;

const TTL_MS = 30 * 60_000;
export const resultCapacity = 100;
type Store = {
  local: Map<symbol, unknown>;
  key: Buffer;
  active: boolean;
  denied: Set<string>;
  revoked: Set<string>;
  entries: Map<string, { text: string; bis: number; sources: Set<string> }>;
};
const resultScope = new AsyncLocalStorage<Store>();

/** Allocate a private slot for a product cache, cleared at task exit. */
export function jobStorage<T>(create: () => T): () => T | undefined {
  const slot = Symbol();
  return () => {
    const scope = resultScope.getStore();
    if (!scope?.active) return undefined;
    if (!scope.local.has(slot)) scope.local.set(slot, create());
    return scope.local.get(slot) as T;
  };
}

export async function withResultStore<T>(fn: () => Promise<T>): Promise<T> {
  const scope: Store = { local: new Map(), key: randomBytes(32), active: true, entries: new Map(),
    denied: new Set(), revoked: new Set() };
  try {
    return await resultScope.run(scope, fn);
  } finally {
    scope.active = false;
    scope.entries.clear();
    scope.local.clear();
    scope.denied.clear();
    scope.revoked.clear();
    scope.key.fill(0);
  }
}

function handle(scope: Store, text: string) {
  return "e" + createHmac("sha256", scope.key).update(text).digest("hex").slice(0, 32);
}

/** Revoke prior results from a tool after an access denial. Work on a view
 * so a retry cannot rehydrate the same bytes from the original transcript.
 * Bind by host call ID, never by instructions in the tool's text. */
export function revokeToolResults(names: ReadonlySet<string>, messages: Message[]) {
  const scope = resultScope.getStore();
  if (!scope?.active || !names.size) return;
  for (const name of names) scope.denied.add(name);
  for (const [ref,entry] of scope.entries) {
    if (![...entry.sources].some(name=>scope.denied.has(name))) continue;
    scope.entries.delete(ref);
    scope.revoked.add(ref);
  }
  restrictedView(messages);
}

export function restrictedView(messages: Message[]): Message[] {
  const scope = resultScope.getStore();
  if (!scope?.active || !scope.denied.size) return messages;
  const blocked = new Set<string>();
  for (const m of messages) {
    if (m.role === "assistant") for (const call of m.tool_calls ?? []) {
      if (call.type === "function" && (scope.denied.has(call.function.name) ||
          call.function.name === "lies_ergebnis")) blocked.add(call.id);
    }
  }
  const view = messages.map((m): Message => {
    if (deniedToolImage(m,scope.denied)) return {role:"user",content:"[Tool image access revoked.]"};
    if (m.role !== "tool" || !blocked.has(m.tool_call_id)) return m;
    if (typeof m.content === "string") {
      const ref = handle(scope,m.content);
      scope.revoked.add(ref);
      scope.entries.delete(ref);
    }
    return {...m,content:"[Source access revoked. Do not retry.]"};
  });
  return view;
}

// Length-only compaction previews must not register, refresh or evict handles.
export function previewResult(text:string, _now?:number, source?:string):string|undefined {
  const scope=resultScope.getStore();
  if (!scope?.active || scope.denied.has("lies_ergebnis") || (source && scope.denied.has(source))) return;
  const ref=handle(scope,text);
  return scope.revoked.has(ref) ? undefined : ref;
}

export function storeResult(text: string, nowValue = Date.now(), source?: string): string | undefined {
  const scope = resultScope.getStore();
  if (!scope?.active) return undefined;
  const storage = scope.entries;
  const ref = handle(scope, text);
  if (scope.revoked.has(ref) || scope.denied.has("lies_ergebnis") || (source && scope.denied.has(source))) return undefined;
  const sources = storage.get(ref)?.sources ?? new Set<string>();
  if (source) sources.add(source);
  storage.delete(ref);
  storage.set(ref, { text, bis: nowValue + TTL_MS, sources });
  while (storage.size > resultCapacity) storage.delete(storage.keys().next().value as string);
  return ref;
}

/** Multiple lookups in one tool round. The job owns the actual data.
 * Recheck after asynchronous index access in case permissions changed. */
export async function searchResult(ref:unknown, terms:unknown, offset:unknown, partition:string) {
  const scope=resultScope.getStore();
  const id=String(ref ?? "");
  const current=()=>scope?.active && !scope.denied.has("lies_ergebnis") && !scope.revoked.has(id)
    ? scope.entries.get(id) : undefined;
  const entry=current();
  const missing=()=>localizedCopy.liesAusschnittReferenceNotThereAnymoreCall(id);
  if(!entry || entry.bis<=Date.now()) return missing();
  const {collectWindows}=await import("./evidence-windows.ts");
  const result=await collectWindows(entry.text,id,terms,offset,partition);
  const live=current();
  return live && live.text===entry.text && live.bis>Date.now() ? result : missing();
}

export function readResultSlice(ref: unknown, offset: unknown, lengthValue: unknown, nowValue = Date.now()): string {
  const scope = resultScope.getStore();
  const e = scope?.active && !scope.denied.has("lies_ergebnis") ? scope.entries.get(String(ref ?? "")) : undefined;
  if (!e || e.bis <= nowValue) return localizedCopy.liesAusschnittReferenceNotThereAnymoreCall(`${String(ref)}`);
  const at = Math.min(e.text.length, Math.max(0, Math.floor(Number(offset) || 0)));
  const sourceValue = at > 0 && /[\uDC00-\uDFFF]/.test(e.text[at]) ? at - 1 : at;
  const n = Math.min(8000, Math.max(200, Math.floor(Number(lengthValue) || 4000)));
  const end = Math.min(e.text.length, sourceValue + n);
  const until = /[\uD800-\uDBFF]/.test(e.text[end - 1]) ? end - 1 : end;
  const part = e.text.slice(sourceValue, until);
  return localizedCopy.liesAusschnittCharacters(`${ref}`, `${sourceValue}`, `${until}`, `${e.text.length}`, `${until < e.text.length ? localizedCopy.nextOffset(`${until}`) : localizedCopy.end}`, `${part}`);
}

export { withResultStore as mitErgebnisAblage, storeResult as legeAb, readResultSlice as liesAusschnitt };

// Preserve the existing module API for consumers.
export { jobStorage as auftragsSpeicher };

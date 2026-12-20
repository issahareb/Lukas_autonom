// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { modelResultStoreMessages as localizedCopy } from "../locales/de.ts";
/** Task-local result storage. The same payload gets the same keyed handle
 * within one task. Nested tasks are isolated. Handles expire after 30 minutes. */
import { AsyncLocalStorage } from "node:async_hooks";
import { createHmac, randomBytes } from "node:crypto";

const TTL_MS = 30 * 60_000;
export const resultCapacity = 100;
type Store = {
  local: Map<symbol, unknown>;
  key: Buffer;
  active: boolean;
  entries: Map<string, { text: string; bis: number }>;
};
const resultScope = new AsyncLocalStorage<Store>();

/** Allocate a private slot for a product cache, cleared at task exit. */
function jobStorage<T>(create: () => T): () => T | undefined {
  const slot = Symbol();
  return () => {
    const scope = resultScope.getStore();
    if (!scope?.active) return undefined;
    if (!scope.local.has(slot)) scope.local.set(slot, create());
    return scope.local.get(slot) as T;
  };
}

export async function withResultStore<T>(fn: () => Promise<T>): Promise<T> {
  const scope: Store = { local: new Map(), key: randomBytes(32), active: true, entries: new Map() };
  try {
    return await resultScope.run(scope, fn);
  } finally {
    scope.active = false;
    scope.entries.clear();
    scope.local.clear();
    scope.key.fill(0);
  }
}

export function storeResult(text: string, nowValue = Date.now()): string | undefined {
  const scope = resultScope.getStore();
  if (!scope?.active) return undefined;
  const storage = scope.entries;
  const ref = "e" + createHmac("sha256", scope.key).update(text).digest("hex").slice(0, 32);
  storage.delete(ref);
  storage.set(ref, { text, bis: nowValue + TTL_MS });
  while (storage.size > resultCapacity) storage.delete(storage.keys().next().value as string);
  return ref;
}

export function readResultSlice(ref: unknown, offset: unknown, lengthValue: unknown, nowValue = Date.now()): string {
  const e = resultScope.getStore()?.entries.get(String(ref ?? ""));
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

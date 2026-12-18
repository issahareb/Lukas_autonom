// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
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
export function auftragsSpeicher<T>(create: () => T): () => T | undefined {
  const slot = Symbol();
  return () => {
    const scope = resultScope.getStore();
    if (!scope?.active) return undefined;
    if (!scope.local.has(slot)) scope.local.set(slot, create());
    return scope.local.get(slot) as T;
  };
}

export async function mitErgebnisAblage<T>(fn: () => Promise<T>): Promise<T> {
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

export function legeAb(text: string, jetzt = Date.now()): string | undefined {
  const scope = resultScope.getStore();
  if (!scope?.active) return undefined;
  const ablage = scope.entries;
  const ref = "e" + createHmac("sha256", scope.key).update(text).digest("hex").slice(0, 32);
  ablage.delete(ref);
  ablage.set(ref, { text, bis: jetzt + TTL_MS });
  while (ablage.size > resultCapacity) ablage.delete(ablage.keys().next().value as string);
  return ref;
}

export function liesAusschnitt(ref: unknown, offset: unknown, laenge: unknown, jetzt = Date.now()): string {
  const e = resultScope.getStore()?.entries.get(String(ref ?? ""));
  if (!e || e.bis <= jetzt) return `Referenz ${String(ref)} ist nicht (mehr) da. Ruf das ursprüngliche Werkzeug erneut auf.`;
  const at = Math.min(e.text.length, Math.max(0, Math.floor(Number(offset) || 0)));
  const von = at > 0 && /[\uDC00-\uDFFF]/.test(e.text[at]) ? at - 1 : at;
  const n = Math.min(8000, Math.max(200, Math.floor(Number(laenge) || 4000)));
  const end = Math.min(e.text.length, von + n);
  const bis = /[\uD800-\uDBFF]/.test(e.text[end - 1]) ? end - 1 : end;
  const teil = e.text.slice(von, bis);
  return `[${ref} Zeichen ${von}–${bis} von ${e.text.length}${bis < e.text.length ? `; weiter mit offset ${bis}` : "; Ende"}]\n${teil}`;
}

export { mitErgebnisAblage as withResultStore, legeAb as storeResult, liesAusschnitt as readResultSlice };

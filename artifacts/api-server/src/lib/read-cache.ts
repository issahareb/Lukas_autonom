// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Only authorized idempotent reads may share a response within one task.
// Callers still run policy, provenance and stop checks separately.
import type { WebObservation, ObserveWeb } from "./research-sources";
import { needsFreshRead, searchKey } from "./search-choice";
import { jobStorage } from "./ai/result-store";
import { actionFingerprint } from "@workspace/lukas-core/agent/action-ledger";
import { isReusableRead, unusableRead } from "./read-outcome";

const ttl = Number(process.env.LUKAS_LESE_CACHE_TTL_MS ?? 5 * 60_000);
const maximum = 200;
type Pending = { ticket: symbol; signal?: AbortSignal; result: Promise<string> };
const cache = jobStorage(() => ({
  entries: new Map<string, { text: string; until: number }>(),
  pending: new Map<string, Pending>(),
  hits: 0,
  generation: 0,
}));

export const canCacheRead = (name: string) => isReusableRead(name) && Number.isFinite(ttl) && ttl > 0;
type Input = Record<string, unknown>;

/** Only the fingerprint is used as a key. Avoid retaining query URLs as keys. */
function get(key: string, now: number): string | undefined {
  const state = cache();
  const entry = state?.entries.get(key);
  if (!state || !entry) return undefined;
  if (entry.until <= now) {
    state.entries.delete(key);
    return undefined;
  }
  state.hits++;
  return entry.text;
}

function put(key: string, text: string, now: number): void {
  if (typeof text !== "string" || unusableRead(text)) return;
  const entries = cache()?.entries;
  if (!entries) return;
  entries.delete(key);
  entries.set(key, { text, until: now + ttl });
  while (entries.size > maximum) entries.delete(entries.keys().next().value!);
}

// The GitHub adapter resolves path and paths:[path] identically. Never
// normalize repo names, branch spelling, path case or unknown parameters.
function readKey(name: string, input: Input) {
  if (name === "github_read_path" && typeof input.path === "string" && !("paths" in input)) {
    const { path, ...other } = input;
    return actionFingerprint(name, {...other, paths:[path]});
  }
  return actionFingerprint(name, input);
}

export function cachedRead(name: string, input: Input, now = Date.now()): string | undefined {
  return canCacheRead(name) ? get(readKey(name, input), now) : undefined;
}

export function rememberRead(name: string, input: Input, text: string, now = Date.now()): void {
  if (canCacheRead(name)) put(readKey(name, input), text, now);
}

export function invalidateReads(): void {
  const state = cache();
  if (!state) return;
  state.generation++;
  state.entries.clear();
  state.pending.clear();
}

export async function readOnce(
  name: string, input: Input, load: () => Promise<string>, signal?: AbortSignal,
): Promise<string> {
  signal?.throwIfAborted();
  const state = canCacheRead(name) ? cache() : undefined;
  if (!state) return load();
  const key = readKey(name, input);
  const known = get(key, Date.now());
  if (known !== undefined) return known;
  const current = state.pending.get(key);
  if (current && current.signal === signal) return current.result;

  // A different cancellation scope must not inherit another reader's abort.
  // The ticket also protects a fresh read from cleanup by a late response.
  const generation = state.generation;
  const ticket = Symbol();
  const result = (async () => {
    const text = await load();
    signal?.throwIfAborted();
    if (cache() === state && generation === state.generation && state.pending.get(key)?.ticket === ticket)
      put(key, text, Date.now());
    return text;
  })();
  state.pending.set(key, { ticket, signal, result });
  try {
    return await result;
  } finally {
    if (state.pending.get(key)?.ticket === ticket) state.pending.delete(key);
  }
}

export const readCacheStats = () => ({ eintraege: cache()?.entries.size ?? 0, treffer: cache()?.hits ?? 0 });

// Existing API names and counter keys remain unchanged.
export { canCacheRead as istCachebar, cachedRead as leseCacheHole,
  rememberRead as leseCacheMerke, invalidateReads as leseCacheLeeren };

// Preserve the existing module API for consumers.
export { readCacheStats as leseCacheStand };

// A cached listing must remain a listing. Replay observations into each caller's
// own evidence stage and let that caller commit only after successful publication.
type WebRead = { text: string; evidence: WebObservation[] };
type WebEntry = { generation: number; expires: number; value: Promise<WebRead>; signal?: AbortSignal };
const webEntries = jobStorage(() => new Map<string,WebEntry>());

export async function readWebOnce(name: "web_search" | "fetch_url" | "browse_page", input: Input,
  load: (observe: ObserveWeb) => Promise<string>, observe?: ObserveWeb, signal?: AbortSignal, message = "") {
  signal?.throwIfAborted();
  const state = cache(), entries = webEntries();
  if (!state || !entries || !canCacheRead(name)) return load(item => observe?.(item));
  const fresh = name !== "browse_page" && (input.purpose === "fresh" ||
    (input.purpose === "reference" && needsFreshRead(message)));
  const args = name === "web_search" && !input.purpose && typeof input.query === "string"
    ? { ...input, query: searchKey(input.query) } : input;
  const key = actionFingerprint(name, fresh ? {...args, purpose:"fresh"} : args);
  if (fresh) entries.delete(actionFingerprint(name, {...args, purpose:"reference"}));
  let entry = entries.get(key);
  if (!entry || entry.generation !== state.generation || entry.expires <= Date.now() ||
      entry.signal?.aborted || (entry.expires === Infinity && entry.signal !== signal)) {
    const evidence: WebObservation[] = [];
    const value = Promise.resolve().then(async () => {
      signal?.throwIfAborted();
      return {text: await load(item => evidence.push({...item})), evidence};
    });
    const started: WebEntry = {generation:state.generation,expires:Infinity,value,signal};
    entry = started;
    if (entries.size >= 24) entries.delete(entries.keys().next().value!);
    entries.set(key, started);
    const forget = () => { if (entries.get(key) === started) entries.delete(key); };
    void value.then(result => {
      if (fresh || state.generation !== started.generation || signal?.aborted || !result.evidence.length ||
          unusableRead(result.text) || result.text.length > 100_000) forget();
      else started.expires = Date.now() + Math.min(ttl, 30_000);
    }, forget);
  } else state.hits++;
  const result = await entry.value;
  signal?.throwIfAborted();
  if (state.generation !== entry.generation) throw Error("Source changed during read. Refresh evidence.");
  for (const item of result.evidence) observe?.({...item});
  return result.text;
}

// Coalesce only overlapping catalog lookups. A settled catalog is never
// authoritative for a subsequent lookup, much less for executing a tool.
export async function discoverTogether(query: string, signal: AbortSignal | undefined, load: () => Promise<string>) {
  signal?.throwIfAborted();
  const state = cache();
  if (!state || !(ttl > 0 && Number.isFinite(ttl))) return load();
  const key = actionFingerprint("mcp_find_tool", {query});
  const pending = state.pending.get(key);
  if (pending && pending.signal === signal) return pending.result;
  if (state.pending.size >= maximum) return load();
  const generation = state.generation;
  const ticket = Symbol();
  const result = Promise.resolve().then(async () => {
    signal?.throwIfAborted();
    const text = await load();
    signal?.throwIfAborted();
    if (generation !== state.generation) throw Error("Tool catalog changed. Repeat lookup.");
    return text;
  }).finally(() => {
    if (state.pending.get(key)?.ticket === ticket) state.pending.delete(key);
  });
  state.pending.set(key, {ticket, signal, result});
  return result;
}

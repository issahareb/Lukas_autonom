// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The part of the own model servers that needs no database: which addresses count, what a server
 * offers and whether it answers. The personal Lukas (own-servers.ts) and the shared service
 * (services/cloud) both use it.
 */
import { MIN_CONTEXT, setFastServerModels, type FastModel } from "../../../../lib/lukas-core/src/model/fast-servers";
import { isChatModel } from "../../../../lib/lukas-core/src/model/auto-selection";
import { operatorFetch } from "./network-guard";
import { logger } from "./logger";

/** Host, optional port and a plain path. Everything else is a typing error or an attempt. */
const ADDRESS = /^https?:\/\/(?:\[[0-9a-f:]{2,39}\]|[a-z0-9_-]{1,63}(?:\.[a-z0-9_-]{1,63}){0,10})(?::[0-9]{1,5})?(?:\/[A-Za-z0-9_~-][A-Za-z0-9._~-]{0,63}){1,6}$/;
export type ModelServer = { id: string; name: string; base: string; key?: string };
export type Seen = { reachable: boolean; tooSmall?: number };
export const seen = new Map<string, Seen>();

/** "http://10.0.0.5:11434" is enough. The OpenAI interface of all these servers is at /v1. */
export function serverAddress(value: string): string | null {
  let url: URL;
  try { url = new URL(value.trim()); } catch { return null; }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash) return null;
  const path = url.pathname.replace(/\/+$/, "").replace(/\/(?:chat\/completions|models)$/, "");
  const address = url.origin + (path || "/v1");
  return ADDRESS.test(address) ? address : null;
}

/** Conversations leave this machine readable for everybody on the way. */
export function unencrypted(base: string): boolean {
  const { protocol, hostname } = new URL(base);
  if (protocol === "https:") return false;
  return !(/^(?:localhost|\[(?:::1|f[cd][0-9a-f:]*)\]|127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/i.test(hostname) ||
    !hostname.includes(".") && !hostname.includes(":") || /\.(?:local|internal|lan|home\.arpa|ts\.net)$/i.test(hostname));
}

/** The servers named at the host: LUKAS_FAST_SERVERS and, in the same order, LUKAS_FAST_SERVER_KEYS. */
export function hostServers(): ModelServer[] {
  const keys = (process.env.LUKAS_FAST_SERVER_KEYS ?? "").split(",").map((key) => key.trim());
  return (process.env.LUKAS_FAST_SERVERS ?? "").split(/[\s,]+/).filter(Boolean).flatMap((entry, index) => {
    const base = serverAddress(entry);
    if (!base) { logger.warn({ index }, "LUKAS_FAST_SERVERS contains an invalid address"); return []; }
    return [{ id: "hoster-" + (index + 1), name: new URL(base).host, base, ...(keys[index] ? { key: keys[index] } : {}) }];
  });
}

const headers = (key?: string): Record<string, string> => key ? { Authorization: `Bearer ${key}` } : {};

async function ask(url: string, key?: string, body?: unknown): Promise<any> {
  const res = await operatorFetch(url, {
    headers: { ...headers(key), ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { method: "POST", body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(5_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const positive = (value: unknown) => typeof value === "number" && value > 0 ? value : undefined;
/** Ollama says in its own interface whether a model can call tools. That does not change. */
const ollamaTools = new Map<string, boolean>();

export async function serverModels(base: string, key?: string): Promise<FastModel[]> {
  const data = await ask(base + "/models", key);
  const list: any[] = Array.isArray(data?.data) ? data.data : [];
  const models = list.slice(0, 200).filter((m) => m?.id).map((m): FastModel => {
    const context = positive(m.max_model_len) ?? positive(m.context_length) ?? positive(m.meta?.n_ctx);
    return { id: String(m.id), ...(context ? { kontext: context } : {}) };
  });
  if (!list.some((m) => m?.owned_by === "library")) return models;
  // Ollama cuts off a request that is too long without saying so. Only its own interface shows the limit.
  const origin = new URL(base).origin;
  const running = await ask(origin + "/api/ps", key).catch(() => null);
  return Promise.all(models.map(async (model) => {
    const cacheKey = base + " " + model.id;
    if (!ollamaTools.has(cacheKey)) {
      const info = await ask(origin + "/api/show", key, { model: model.id }).catch(() => null);
      if (Array.isArray(info?.capabilities)) ollamaTools.set(cacheKey, info.capabilities.includes("tools"));
    }
    const context = positive(running?.models?.find((m: any) => m?.name === model.id || m?.model === model.id)?.context_length);
    return { ...model, ...(ollamaTools.get(cacheKey) === false ? { ohneWerkzeuge: true } : {}), ...(context ? { kontext: context } : {}) };
  }));
}

/** Ask every server which models it has right now. */
export async function refreshServers(servers: readonly ModelServer[]): Promise<void> {
  await Promise.all(servers.map(async ({ base, key }) => {
    try {
      const models = await serverModels(base, key);
      setFastServerModels(base, models);
      const chat = models.filter((m) => isChatModel(m.id));
      const small = chat.length > 0 && chat.every((m) => m.kontext && m.kontext < MIN_CONTEXT);
      seen.set(base, { reachable: true, ...(small ? { tooSmall: Math.max(...chat.map((m) => m.kontext!)) } : {}) });
    } catch (err) {
      setFastServerModels(base, []);
      if (seen.get(base)?.reachable !== false) logger.warn({ server: new URL(base).host, err: err instanceof Error ? err.message : "?" }, "Own model server not reachable");
      seen.set(base, { reachable: false });
    }
  }));
}

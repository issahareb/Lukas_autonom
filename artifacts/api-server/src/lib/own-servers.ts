// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libOwnServersMessages as localizedCopy } from "../locales/de";
/*
 * The operator's own model servers for quick answers (core: fast-servers.ts). They come from two
 * places: LUKAS_FAST_SERVERS at the host, and the settings page. Every minute Lukas asks each one
 * which models it offers, so a server that goes away or gets a new model needs no restart here.
 */
import { randomBytes } from "node:crypto";
import { db, aiCredentialsTable } from "@workspace/db";
import { eq, like } from "drizzle-orm";
import {
  fastServerRoutes, fastServers, MIN_CONTEXT, setFastServerModels, setFastServers, wakeFastServer, type FastModel,
} from "../../../../lib/lukas-core/src/model/fast-servers";
import { isChatModel } from "../../../../lib/lukas-core/src/model/auto-selection";
import { inferenceMode, loopbackEndpoint } from "@workspace/lukas-core/model/inference-mode";
import { modelRoutePolicyMessages } from "@workspace/lukas-core/locales/de";
import { quickTask } from "./ai/quick-task";
import { CredentialError, isPlaceholder } from "./ai-credentials";
import { operatorFetch } from "./network-guard";
import { decrypt, encrypt, vaultReady } from "./vault";
import { logger } from "./logger";

const PREFIX = "server-";
const ID = /^server-[0-9a-f]{8}$/;
const MAX_SERVERS = 20;
/** Host, optional port and a plain path. Everything else is a typing error or an attempt. */
const ADDRESS = /^https?:\/\/(?:\[[0-9a-f:]{2,39}\]|[a-z0-9_-]{1,63}(?:\.[a-z0-9_-]{1,63}){0,10})(?::[0-9]{1,5})?(?:\/[A-Za-z0-9_~-][A-Za-z0-9._~-]{0,63}){1,6}$/;
type Row = typeof aiCredentialsTable.$inferSelect;
type Configured = { id: string; name: string; base: string; key?: string; quelle: "hoster" | "dashboard" };
type Seen = { reachable: boolean; tooSmall?: number };

let configured: Configured[] = [];
const seen = new Map<string, Seen>();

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

function fromHost(): Configured[] {
  const keys = (process.env.LUKAS_FAST_SERVER_KEYS ?? "").split(",").map((key) => key.trim());
  return (process.env.LUKAS_FAST_SERVERS ?? "").split(/[\s,]+/).filter(Boolean).flatMap((entry, index) => {
    const base = serverAddress(entry);
    if (!base) { logger.warn({ index }, "LUKAS_FAST_SERVERS contains an invalid address"); return []; }
    return [{ id: "hoster-" + (index + 1), name: new URL(base).host, base, ...(keys[index] ? { key: keys[index] } : {}), quelle: "hoster" as const }];
  });
}

function fromRow(row: Row): Configured[] {
  if (!row.basisUrl) return [];
  let key: string | undefined;
  try { key = row.geheim ? decrypt(row.geheim) : undefined; }
  catch { logger.warn({ server: row.id }, "Key of an own server not decryptable"); return []; }
  return [{ id: row.id, name: row.bezeichnung || new URL(row.basisUrl).host, base: row.basisUrl, ...(key ? { key } : {}), quelle: "dashboard" }];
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
export async function refreshOwnServers(): Promise<void> {
  await Promise.all(configured.map(async ({ base, key }) => {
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

export async function loadOwnServers(): Promise<void> {
  try {
    const rows = await db.select().from(aiCredentialsTable).where(like(aiCredentialsTable.id, PREFIX + "%"));
    const host = fromHost();
    configured = [...host, ...rows.flatMap(fromRow).filter((row) => !host.some((h) => h.base === row.base))];
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : "?" }, "Own model servers not readable");
    if (!configured.length) configured = fromHost();
  }
  setFastServers(configured);
  if (configured.length) await refreshOwnServers();
}

export type OwnServer = {
  id: string; name: string; adresse: string; quelle: "hoster" | "dashboard"; erreichbar: boolean; modelle: string[];
  /** Why it currently gets no work, or what the operator should know. */
  hinweis?: string;
};
export function ownServersOverview(): OwnServer[] {
  const active = new Map(fastServers().map((server) => [server.base, server]));
  const blocked = !quickTask("chat") || !fastServerRoutes({ lookup: false, category: "chat", reason: "" }).length;
  return configured.map(({ id, name, base, quelle }) => {
    const state = seen.get(base), server = active.get(base);
    const models = (server?.models ?? []).filter((m) => isChatModel(m.id));
    const hint = !state?.reachable ? localizedCopy.notReachable
      : state.tooSmall ? localizedCopy.contextTooSmall(String(state.tooSmall))
      : !models.some((m) => !m.ohneWerkzeuge) ? localizedCopy.noToolModel
      : server?.resting ? localizedCopy.resting
      : blocked ? localizedCopy.blockedByRules
      : unencrypted(base) ? localizedCopy.unencrypted : undefined;
    return { id, name, adresse: base, quelle, erreichbar: !!state?.reachable, modelle: models.map((m) => m.id).slice(0, 20), ...(hint ? { hinweis: hint } : {}) };
  });
}

/** Check the server, then save it. Errors contain no key. */
export async function addOwnServer(input: { schluessel?: unknown; basisUrl?: unknown; bezeichnung?: unknown }): Promise<{ modelle: number }> {
  const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
  const key = text(input.schluessel), base = serverAddress(text(input.basisUrl));
  if (!base) throw new CredentialError(localizedCopy.addressNeeded);
  const mode = inferenceMode();
  if (mode === "invalid" || mode === "europe" || (mode === "local" && !loopbackEndpoint(base))) {
    throw new CredentialError(modelRoutePolicyMessages.deniedCheckRouteModelPolicyRefusesRoute);
  }
  if (key && isPlaceholder(key)) throw new CredentialError(localizedCopy.placeholder);
  if (key && !vaultReady()) throw new CredentialError(localizedCopy.vaultMissing);
  const existing = configured.find((server) => server.base === base);
  if (existing?.quelle === "hoster") throw new CredentialError(localizedCopy.alreadyThere);
  if (!existing && configured.length >= MAX_SERVERS) throw new CredentialError(localizedCopy.tooMany(String(MAX_SERVERS)));
  let models: FastModel[];
  try { models = await serverModels(base, key || undefined); }
  catch (err) {
    const status = /^HTTP (\d+)$/.exec(err instanceof Error ? err.message : "")?.[1];
    throw new CredentialError(status === "401" || status === "403" ? localizedCopy.keyRejected : localizedCopy.noAnswer);
  }
  const count = models.filter((m) => isChatModel(m.id)).length;
  if (!count) throw new CredentialError(localizedCopy.noModel);
  const values = {
    art: "server", geheim: key ? encrypt(key) : null, basisUrl: base,
    bezeichnung: text(input.bezeichnung).slice(0, 60) || null, updatedAt: new Date(),
  };
  await db.insert(aiCredentialsTable).values({ id: existing?.id ?? PREFIX + randomBytes(4).toString("hex"), ...values })
    .onConflictDoUpdate({ target: aiCredentialsTable.id, set: values });
  wakeFastServer(base);
  await loadOwnServers();
  logger.info({ server: new URL(base).host, modelle: count }, "Own model server added");
  return { modelle: count };
}

export async function removeOwnServer(id: string): Promise<boolean> {
  if (!ID.test(id)) return false;
  const gone = await db.delete(aiCredentialsTable).where(eq(aiCredentialsTable.id, id)).returning();
  await loadOwnServers();
  return gone.length > 0;
}

export const isOwnServerId = (id: string) => id === "server" || id.startsWith(PREFIX);

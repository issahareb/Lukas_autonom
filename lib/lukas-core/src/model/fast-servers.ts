// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
/*
 * The operator's own servers for quick answers. Any number of them, each with any number of models
 * behind the OpenAI interface (vLLM, Ollama, llama.cpp, LM Studio). They take the small tasks
 * (task-demand.ts) in the chat; everything larger keeps its model.
 *
 * WHICH ONE: small talk goes to the lightest model, a lookup with tools to the largest one. Every
 * conversation stays on one server, so that the beginning of the request is still in its cache, and
 * different conversations spread over all of them.
 * WHEN ONE IS DOWN: it rests for a minute, then two, four ... up to half an hour. Meanwhile the next
 * server answers, and without one the small model that would have answered anyway.
 */
import { createHash } from "node:crypto";
import { checkRoute } from "./route-policy";
import { isChatModel } from "./auto-selection";
import { needsKnownPrice } from "../usage/spend-policy.ts";
import type { ModelRoute } from "./model-router";

export type FastModel = { id: string; /** The server says this model cannot call tools. */ ohneWerkzeuge?: boolean; /** Published context window in tokens. */ kontext?: number };
type Server = { base: string; key?: string; models: FastModel[] };
type Rest = { until: number; misses: number };

/** The instructions and tools of Lukas alone need several thousand tokens. */
export const MIN_CONTEXT = 16_000;
const REST_MS = 60_000, REST_MAX_MS = 30 * 60_000, WITHOUT_TOOLS_MS = 60 * 60_000;

let servers: Server[] = [];
const resting = new Map<string, Rest>();

/** Configured servers. The known models of an address that stays are kept. */
export function setFastServers(list: Array<{ base: string; key?: string }>): void {
  const known = new Map(servers.map((server) => [server.base, server.models]));
  const seen = new Set<string>();
  servers = list.filter(({ base }) => !seen.has(base) && seen.add(base))
    .map(({ base, key }) => ({ base, ...(key ? { key } : {}), models: known.get(base) ?? [] }));
}
/** What a server offers right now. An empty list takes it out until the next look. */
export function setFastServerModels(base: string, models: FastModel[]): void {
  servers = servers.map((server) => server.base === base ? { ...server, models: [...models] } : server);
}
export function fastServers(): ReadonlyArray<{ base: string; models: readonly FastModel[]; resting: boolean }> {
  return servers.map(({ base, models }) => ({ base, models, resting: rests(base) }));
}
export function fastServerKey(base: string): string | undefined {
  return servers.find((server) => server.base === base)?.key;
}

const modelKey = (base: string, model: string) => base + " " + model;
function rests(key: string, now = Date.now()): boolean { return (resting.get(key)?.until ?? 0) > now; }

/** Total and active parameters in billions, read from the name: "qwen3-30b-a3b" -> 30 and 3. */
export function modelSize(id: string): { total: number; active: number } {
  const name = id.toLowerCase();
  const total = Number(/(?:^|[-_:/])(\d+(?:\.\d+)?)b(?![a-z0-9])/.exec(name)?.[1] ?? 0);
  const active = Number(/(?:^|[-_:/])a(\d+(?:\.\d+)?)b(?![a-z0-9])/.exec(name)?.[1] ?? 0);
  return { total, active: active || total };
}

function usable(model: FastModel): boolean {
  return isChatModel(model.id) && !model.ohneWerkzeuge && !(model.kontext && model.kontext < MIN_CONTEXT);
}

const spread = (key: string, base: string) => createHash("sha256").update(key + "\n" + base).digest("hex");

/**
 * Routes for one small task, best first, at most one per server. Empty without a server, when all of
 * them rest, or when the operator's data rules or a strict budget do not allow one.
 */
export function fastServerRoutes(work: { lookup: boolean; category: string; conversation?: string; reason: string }): ModelRoute[] {
  // Autonomous work pays from the budget. Nobody knows what a request to an own server costs.
  if (needsKnownPrice(work.category)) return [];
  const found: Array<{ route: ModelRoute; order: string; fit: number }> = [];
  for (const server of servers) {
    if (rests(server.base)) continue;
    const models = server.models.filter((model) => usable(model) && !rests(modelKey(server.base, model.id)));
    if (!models.length) continue;
    const rate = (id: string) => work.lookup ? -modelSize(id).total : modelSize(id).active;
    const best = models.reduce((a, b) => rate(b.id) < rate(a.id) ? b : a);
    const route: ModelRoute = { provider: "local", model: best.id, profile: "fast", reason: work.reason, base: server.base, ...(best.kontext ? { context: best.kontext } : {}) };
    try { checkRoute(route, work.category, server.base); } catch { continue; }
    found.push({ route, order: spread(work.conversation ?? "", server.base), fit: rate(best.id) });
  }
  return found.sort((a, b) => a.fit - b.fit || a.order.localeCompare(b.order)).map(({ route }) => route);
}

const TOO_LONG = /context (?:length|window|size)|maximum context|n_ctx|too many tokens|prompt is too long|input is too long/i;
const NO_TOOLS = /does not support tools|tools? (?:is|are) not supported|tool[-_ ]choice[^.]{0,80}(?:requires|not supported)|enable-auto-tool-choice/i;

/** Remember a failure: a model without tools rests alone, a request that was too long says nothing
 * about the next one, everything else rests the server. */
export function fastServerFailed(base: string, model: string, error: unknown, now = Date.now()): void {
  const message = error instanceof Error ? error.message : String(error);
  if (TOO_LONG.test(message)) return;
  if (NO_TOOLS.test(message)) { resting.set(modelKey(base, model), { until: now + WITHOUT_TOOLS_MS, misses: 1 }); return; }
  const misses = (resting.get(base)?.misses ?? 0) + 1;
  resting.set(base, { until: now + Math.min(REST_MAX_MS, REST_MS * 2 ** (misses - 1)), misses });
}
export function fastServerWorked(base: string): void { resting.delete(base); }
/** A person checked the server again: forget earlier failures. */
export function wakeFastServer(base: string): void {
  for (const key of [...resting.keys()]) if (key === base || key.startsWith(base + " ")) resting.delete(key);
}

/** How long a person waits for the first sign of an answer before the next model takes over. */
export function fastServerPatience(streaming: boolean): number {
  const own = Number(process.env.LUKAS_FAST_SERVER_WAIT_MS);
  const first = Number.isFinite(own) && own >= 1000 ? Math.min(own, 120_000) : 15_000;
  return streaming ? first : first * 3;
}

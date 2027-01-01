// SPDX-License-Identifier: Apache-2.0
import { setTimeout as delay } from "node:timers/promises";

export type NimbleKind = "search" | "extract" | "template" | "agent";
export type NimbleRequest =
  | { kind: "search"; query: string; country?: string; locale?: string;
      age?: "day" | "week" | "month" | "year"; news?: boolean }
  | { kind: "agent"; query: string }
  | { kind: "extract"; url: string }
  | { kind: "template"; url: string; template: string };
export type NimbleResult = { text: string; structured?: boolean; results: { title: string; url: string; snippet?: string }[] };

type Json = Record<string, unknown>;
type Call = (path: string, body?: Json) => Promise<Json>;
const object = (v: unknown): v is Json => typeof v === "object" && !!v && !Array.isArray(v);
const rows = (v: unknown): Json[] => Array.isArray(v) ? v.filter(object) : [];
const line = (v: unknown, limit: number) => typeof v === "string" ? v.replace(/\s+/gu, " ").trim().slice(0, limit) : "";

// Keep raw transport errors, request headers and response bodies out of logs and tool messages.
class NimbleFailure extends Error {
  readonly status?: number;
  readonly retryAfterMs?: number;
  constructor(status?: number, retryAfterMs?: number) {
    super(status ? `Nimble HTTP ${status}` : "Nimble request failed");
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

async function payload(response: Response): Promise<Json> {
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    const raw = response.headers.get("retry-after");
    const wait = raw && /^\d+$/.test(raw) ? Number(raw) * 1000 : Date.parse(raw ?? "") - Date.now();
    throw new NimbleFailure(response.status, Number.isFinite(wait) ? Math.max(1000,wait) : undefined);
  }
  const reader = response.body?.getReader();
  if (!reader) throw new NimbleFailure();
  const parts: Uint8Array[] = [];
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > 2_000_000) {
      await reader.cancel().catch(() => undefined);
      throw new NimbleFailure();
    }
    parts.push(value);
  }
  const parsed: unknown = JSON.parse(Buffer.concat(parts).toString("utf8"));
  if (!object(parsed)) throw new NimbleFailure();
  return parsed;
}

// Only create clickable web sources. The caller separately checks DNS and policy before any read.
function webUrl(value: unknown): URL | undefined {
  if (typeof value !== "string" || value.length > 4096 || !/^https?:\/\//i.test(value)) return;
  try {
    const url = new URL(value);
    if (url.username || url.password || !url.hostname.includes(".") ||
      /(?:\.\d+|\.localhost|\.local|\.internal)\.?$/i.test(url.hostname)) return;
    return url;
  } catch { return; }
}

function sources(items: Json[], limit: number): NimbleResult["results"] {
  const results: NimbleResult["results"] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const url = webUrl(item.url);
    if (!url || seen.has(url.href)) continue;
    const excerpt = Array.isArray(item.excerpts) ? item.excerpts[0] : item.description;
    const snippet = line(excerpt, 500);
    results.push({ url: url.href, title: line(item.title, 220) || url.hostname, ...(snippet ? { snippet } : {}) });
    seen.add(url.href);
    if (results.length === limit) break;
  }
  return results;
}

async function research(query: string, call: Call, signal: AbortSignal): Promise<NimbleResult> {
  // No agent_name, previous_interaction_id or shared agent. Every task has its own history.
  const first = await call("agents/runs", { input: query, use_case: "research", effort: "medium" });
  const agent = first.web_search_agent_id, run = first.id;
  if (typeof agent !== "string" || !/^wsa_[a-z0-9_-]{1,100}$/i.test(agent) ||
      typeof run !== "string" || !/^task_run_[a-z0-9_-]{1,100}$/i.test(run)) throw new NimbleFailure();
  const path = `agents/${agent}/runs/${run}`;
  let state = first;
  for (let poll = 0; state.status === "queued" || state.status === "running"; poll++) {
    if (poll >= 52) throw new NimbleFailure();
    await delay(4000, undefined, { signal });
    state = await call(path);
    if (state.id !== run || state.web_search_agent_id !== agent) throw new NimbleFailure();
  }
  if (state.status !== "completed") throw new NimbleFailure();
  const result = await call(`${path}/result`);
  if (result.run !== undefined && (!object(result.run) ||
    result.run.id !== run || result.run.web_search_agent_id !== agent)) throw new NimbleFailure();
  const output = result.output;
  if (!object(output) || typeof output.content !== "string" || !output.content.trim() ||
    !object(output.trust)) throw new NimbleFailure();
  const claims = rows(output.trust.claims);
  const cited = claims.flatMap(claim => rows(claim.citations));
  // Keep the entire numbered source index inside Cloud's 14k result window.
  const results: NimbleResult["results"] = [];
  let remaining = 5200;
  for (const hit of sources([...cited, ...rows(output.trust.sources)], 12)) {
    const size = hit.title.length + hit.url.length + 20;
    if (size > remaining) continue;
    results.push({title:hit.title, url:hit.url});
    remaining -= size;
  }
  if (!results.length) throw new NimbleFailure();
  // Nimble numbers claims. The application numbers deduplicated sources, possibly several per claim.
  const markers = new Map<number, string>();
  for (const claim of claims) {
    if (typeof claim.callout !== "number") continue;
    const refs = new Set<string>();
    for (const citation of rows(claim.citations)) {
      const url = webUrl(citation.url)?.href;
      const i = results.findIndex(r => r.url === url);
      if (i !== -1) refs.add(`[${i + 1}]`);
    }
    markers.set(claim.callout, [...refs].join(""));
  }
  const text = output.content.trim().slice(0, 8000)
    .replace(/\[(\d+)\]/g, (_, n) => markers.get(Number(n)) ?? "").slice(0, 8000);
  return { text, results };
}

async function extract(request: Extract<NimbleRequest, { url: string }>, call: Call): Promise<NimbleResult> {
  const url = webUrl(request.url);
  if (!url) throw new NimbleFailure();
  url.hash = "";
  let page: Json;
  if (request.kind === "template") {
    // The operator maps approved hosts to templates whose sole input is a URL.
    if (!/^[\w-]{1,128}$/.test(request.template) ||
      /social|facebook|instagram|linkedin|tiktok|twitter|youtube|reddit|pinterest|threads|snapchat|^x_/i.test(request.template)) {
      throw new NimbleFailure();
    }
    page = await call("extract/templates/run", { template: request.template, params: { url: url.href } });
  } else {
    page = await call("extract", { url: url.href, formats: ["markdown"], driver: "vx6" });
  }
  const data = page.data;
  if (page.status !== "success" || !object(data) || webUrl(page.url)?.href !== url.href ||
    (typeof page.status_code === "number" && (page.status_code < 200 || page.status_code >= 300)) ||
    rows(data.redirects).length) throw new NimbleFailure();
  let text: unknown = data.markdown;
  if (request.kind === "template") {
    const parsed = data.parsing;
    if (!object(parsed) || parsed.status === "error") throw new NimbleFailure();
    const fields = parsed.status === "success" && "entities" in parsed ? parsed.entities : parsed;
    if (!object(fields) || !Object.keys(fields).length) throw new NimbleFailure();
    text = JSON.stringify(fields);
  }
  if (typeof text !== "string" || !text.trim()) throw new NimbleFailure();
  return { text: text.trim(), results: [], structured: request.kind === "template" };
}

/**
 * Internal transport for one pre-reserved operation. No automatic retries, content upgrades,
 * pagination, alternate products or caller-supplied endpoints. Only Agent status/result use GET.
 */
export async function requestNimble(
  request: NimbleRequest, key: string, signal: AbortSignal, transport: typeof fetch = fetch,
): Promise<NimbleResult> {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(request.kind === "agent" ? 210_000 : 20_000)]);
  const call: Call = async (path, body) => {
    deadline.throwIfAborted();
    const response = await transport(`https://api.nimbleway.com/v2/${path}`, {
      method: body ? "POST" : "GET", signal: deadline, redirect: "error", credentials: "omit",
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json", "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
    });
    return payload(response);
  };
  try {
    if (!key.trim() || !["search","agent","extract","template"].includes(request.kind)) throw new NimbleFailure();
    if (request.kind === "extract" || request.kind === "template") return await extract(request, call);
    const query = request.query.trim();
    if (!query) throw new NimbleFailure();
    if (request.kind === "agent") return await research(query.slice(0, 4000), call, deadline);
    const answer = await call("search", {
      query: Array.from(query.slice(0, 1000)).slice(0, 500).join(""),
      search_depth: "lite", full_content: false, max_results: 8,
      country: request.country, locale: request.locale, time_range: request.age,
      focus: request.news ? "news" : "general",
    });
    if (!Array.isArray(answer.results)) throw new NimbleFailure();
    return { text: "", results: sources(rows(answer.results), 8) };
  } catch (error) {
    if (error instanceof NimbleFailure) throw error;
    throw new NimbleFailure();
  }
}

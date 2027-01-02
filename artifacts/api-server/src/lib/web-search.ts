// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { personalPlan } from "@workspace/lukas-core/model/plan-scope";
import { libWebSearchMessages as localizedCopy } from "../locales/de";
import type { ObserveWeb } from "./research-sources";
import { browserServiceCall, browserServiceConfigured } from "./browser-service";

export type SearchResult = { title: string; url: string; snippet?: string };
type BrowserSearch = { ok: boolean; results?: SearchResult[]; fehler?: string };
const text = (value: string) => value.replace(/<[^>]*>/g, " ").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
function format(results: SearchResult[], observe?: ObserveWeb) {
  const output = results.map((r,i) => `${i+1}. ${r.title}\n   ${r.url}\n   ${r.snippet || ""}`).join("\n\n");
  for (const result of results) observe?.({ kind: "listing", url: result.url });
  return output;
}

const UA = "Mozilla/5.0 (compatible; LukasAgent/1.0)";
const goalUrl = (href: string) => {
  const redirect = href.match(/uddg=([^&]+)/);
  return redirect ? decodeURIComponent(redirect[1]) : text(href);
};

/** Hit the HTML page (html.duckduckgo.com), whether fetched by GET or POST. */
export function parseHtmlHits(html: string): SearchResult[] {
  const links = [...html.matchAll(/<a[^>]+class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].slice(0,8);
  const snippets = [...html.matchAll(/<a[^>]+class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g)].slice(0,8);
  return links.map((m,i) => ({ url: goalUrl(m[1]), title: text(m[2]), snippet: text(snippets[i]?.[1] || "") }))
    .filter(r => /^https?:\/\//.test(r.url));
}

/** Hits of the lite page (lite.duckduckgo.com): other classes, links protocol relative. */
export function parseLiteHits(html: string): SearchResult[] {
  const links = [...html.matchAll(/<a[^>]+href="([^"]+)"[^>]*class=['"]result-link['"][^>]*>([\s\S]*?)<\/a>/g)].slice(0,8);
  const snippets = [...html.matchAll(/<td[^>]*class=['"]result-snippet['"][^>]*>([\s\S]*?)<\/td>/g)].slice(0,8);
  return links.map((m,i) => ({ url: goalUrl(m[1].replace(/&amp;/g, "&")), title: text(m[2]), snippet: text(snippets[i]?.[1] || "") }))
    .filter(r => /^https?:\/\//.test(r.url));
}

// Try alternate response formats for empty or unreadable results only.
// Stop on an explicit denial. An independent provider can still handle a 403.
const PATHS: Array<{ hole: (q: string, signal: AbortSignal) => Promise<Response>; parse: (html: string) => SearchResult[] }> = [
  { hole: (q, signal) => fetch(`https://html.duckduckgo.com/html?q=${encodeURIComponent(q)}&kp=-1`, {
      headers: { "User-Agent": UA }, signal }), parse: parseHtmlHits },
  { hole: (q, signal) => fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`, {
      headers: { "User-Agent": UA }, signal }), parse: parseHtmlHits },
  { hole: (q, signal) => fetch("https://html.duckduckgo.com/html/", { method: "POST", body: new URLSearchParams({ q }),
      headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded" }, signal }), parse: parseHtmlHits },
  { hole: (q, signal) => fetch(`https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(q)}`, {
      headers: { "User-Agent": UA }, signal }), parse: parseLiteHits },
];

const letters = (value: string) => value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
  // "L.U.K.A.S." and "Lukas" are the same word.
  .replace(/\b(?:\p{L}\.){2,}/gu, short => short.replaceAll(".", "") + " ");

/** How much of the question the best hits really contain, 0 to 1. A search page that only understood
 * one common word of it answers confidently with something else. */
export function searchFit(query: string, results: SearchResult[]): number {
  const words = [...new Set(letters(query.replace(/\b(?:site|filetype|intitle|inurl):/gi, " ")).match(/[a-z0-9]{3,}/g) ?? [])];
  if (words.length < 2) return 1;
  const fits = results.map(r => { const all = letters(`${r.title} ${r.url} ${r.snippet ?? ""}`); return words.filter(word => all.includes(word)).length / words.length; });
  return fits.sort((a, b) => b - a).slice(0, 3).reduce((sum, fit, _, best) => sum + fit / best.length, 0);
}
const POOR_FIT = 0.4;

/** Who refused keeps its rest: a rate limit as long as it asks for, a refused key ten minutes. Asking again at once only costs time. */
const explicitRefusals = new Set([401, 402, 403, 429]);
const resting = new Map<string, number>();
export const rests = (service: string) => (resting.get(service) ?? 0) > Date.now();
export function refused(service: string, status: unknown, retryAfter?: unknown): void {
  if (!explicitRefusals.has(Number(status))) return;
  const seconds = Number(status) === 429 ? Number(retryAfter) || 60 : 600;
  resting.set(service, Date.now() + Math.min(3600, Math.max(1, seconds)) * 1000);
}

/** The same page twice, once with a tracking parameter, is one hit. The better place wins. */
export function distinct(results: SearchResult[], most = 8): SearchResult[] {
  const seen = new Set<string>();
  return results.filter(({ url }) => {
    let key = url;
    try {
      const page = new URL(url);
      for (const name of [...page.searchParams.keys()]) if (/^(?:utm_\w+|fbclid|gclid|msclkid)$/i.test(name)) page.searchParams.delete(name);
      key = page.host.replace(/^www\./, "") + page.pathname.replace(/\/$/, "") + page.search;
    } catch { /* compared as it is */ }
    return !seen.has(key) && !!seen.add(key);
  }).slice(0, most);
}
/** Fewer hits are cheaper to read. Below eight only after comparing the answers (docs/web-search.md). */
const hitLimit = () => { const n = Number(process.env.LUKAS_SEARCH_HITS); return Number.isInteger(n) && n >= 3 && n <= 8 ? n : 8; };

export type BraveFailure = Error & { /** Missing when the answer never came. Then nobody knows whether the search is billed. */ status?: number };
/** Brave Search, with the operator's own key. Terms and prices: https://brave.com/search/api/ */
export async function braveSearch(query: string, key: string, signal?: AbortSignal): Promise<SearchResult[]> {
  const url = "https://api.search.brave.com/res/v1/web/search?" + new URLSearchParams({ q: query.slice(0, 400), count: "8", text_decorations: "false" });
  const limit = AbortSignal.timeout(8000);
  const response = await fetch(url, { signal: signal ? AbortSignal.any([signal, limit]) : limit, redirect: "error", headers: { accept: "application/json", "x-subscription-token": key } });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    refused("brave", response.status, response.headers.get("retry-after"));
    throw Object.assign(Error(`Brave Search: HTTP ${response.status}`), { status: response.status });
  }
  const data = await response.json() as { web?: { results?: Array<{ title?: string; url?: string; description?: string; age?: string }> } };
  return distinct((data.web?.results ?? []).filter(hit => /^https?:\/\//.test(hit.url ?? ""))
    .map(hit => ({ title: text(hit.title ?? "") + (hit.age ? ` (${text(hit.age)})` : ""), url: hit.url!, snippet: text(hit.description ?? "") })), hitLimit());
}

/** A search with the key of a model provider, see provider-search.ts. Undefined: not available or nothing found. */
export type ProviderSearch = (query: string, signal?: AbortSignal) => Promise<{ by: string; summary: string; results: SearchResult[] } | undefined>;

export type SearchOptions = {
  provider?: ProviderSearch; signal?: AbortSignal;
  /** The hosted service asks Brave itself, because it books the fee to an account. */
  brave?: false;
  /** One turn. The same search twice at the same moment is sent once. Nothing is kept for later. */
  turn?: string;
};
type Found = { head?: string; results?: SearchResult[]; problem?: string };
const running = new Map<string, Promise<Found>>();

export async function webSearch(query: string, observe?: ObserveWeb, options: SearchOptions = {}): Promise<string> {
  if (!query.trim()) return localizedCopy.webSearchSearchRequestMissing;
  const subscription = personalPlan();
  if (subscription) {
    await subscription.check();
    // A personally approved job can use the regular public readers. It must
    // never try a metered search API or share a paid lookup already in flight.
    options = { brave: false, turn: options.turn && "subscription/" + options.turn,
      signal: options.signal ? AbortSignal.any([options.signal, subscription.signal]) : subscription.signal };
  }
  const q = query.slice(0,1000), key = options.turn && options.turn + "\n" + q.toLowerCase().replace(/\s+/g, " ").trim();
  let search = key ? running.get(key) : undefined;
  if (!search) {
    search = find(q, options);
    if (key) { running.set(key, search); void search.catch(() => undefined).finally(() => running.delete(key)); }
  }
  const found = await search;
  return found.results ? (found.head ?? "") + format(found.results, observe) : found.problem!;
}

async function find(q: string, options: SearchOptions): Promise<Found> {
  const { signal } = options, key = options.brave === false || rests("brave") ? undefined : process.env.BRAVE_SEARCH_API_KEY?.trim();
  let poor: SearchResult[] | undefined;
  let allowProvider = true;
  if (key) {
    try {
      const results = await braveSearch(q, key, signal);
      if (results.length && searchFit(q, results) >= POOR_FIT) return { results };
      if (results.length) poor = results;
    } catch (error) {
      // A timeout or unreadable success may already have incurred a fee.
      // Keep the free paths, but only pay another provider after a clear refusal.
      const status = (error as BraveFailure | null)?.status;
      allowProvider = status !== undefined && explicitRefusals.has(status);
    }
  }
  signal?.throwIfAborted();
  const found = allowProvider ? await options.provider?.(q, signal) : undefined;
  if (found) return { head: localizedCopy.webSearchFoundBy(found.by) + "\n" + found.summary + "\n\n", results: found.results };
  // Nobody else with a key: hits that hardly fit, and Lukas is told so.
  if (poor) return { head: localizedCopy.webSearchHitsDoNotFit, results: poor };
  /*
   * Each individual can wait at the most 10 seconds, all together at the most ALL_MS; otherwise
   * Lukas waits four times as long as before the browser takes over at a hanging DuckDuckGo.
   */
  const deadline = Date.now() + Number(process.env.LUKAS_WEBSUCHE_FRIST_MS ?? 15000);
  let independentOnly = false;
  for (const away of PATHS) {
    const rest = deadline - Date.now();
    if (rest < 250) break;
    let response: Response;
    try {
      const limit = AbortSignal.timeout(Math.min(10000, rest));
      response = await away.hole(q, signal ? AbortSignal.any([signal, limit]) : limit);
    } catch { signal?.throwIfAborted(); continue; }
    if (!response.ok) {
      const status = response.status;
      await response.body?.cancel().catch(() => undefined);
      if (status === 403 && browserServiceConfigured()) {
        independentOnly = true;
        break;
      }
      if (status === 401 || status === 403 || status === 429) {
        throw Object.assign(new Error("HTTP " + status + localizedCopy.webSearchWhenSearchingWeb), {
          status, retryAfter: status === 429 ? response.headers.get("retry-after") : undefined,
        });
      }
      continue;
    }
    try {
      const results = distinct(away.parse(await response.text()), hitLimit());
      if (results.length) return { results };
    } catch { signal?.throwIfAborted(); /* unreadable or malformed page */ }
  }
  if (browserServiceConfigured()) {
    try {
      // A separate RPC keeps an older browser service from silently ignoring
      // an exclusion flag and going back to the provider that denied the read.
      const result = await browserServiceCall<BrowserSearch>(
        independentOnly ? "search-independent" : "search", {query:q},
      );
      if (result.ok && result.results?.length) return { head: "[Browser-Websuche]\n" + (searchFit(q, result.results) < POOR_FIT ? localizedCopy.webSearchHitsDoNotFit : ""), results: result.results };
      return { problem: localizedCopy.webSearchWebSearchCurrentlyNotSuccessful + (result.fehler || localizedCopy.webSearchNoVerifiableHitsSearchProvider) + localizedCopy.webSearchKnownSourcePagesCanChecked };
    } catch { return { problem: localizedCopy.webSearchWebSearchRailwayBrowserCurrently }; }
  }
  return { problem: localizedCopy.webSearchWebSearchFailedNoSearch };
}

// Preserve the existing module API for consumers.
export { parseHtmlHits as parseHtmlTreffer };
export { parseLiteHits as parseLiteTreffer };

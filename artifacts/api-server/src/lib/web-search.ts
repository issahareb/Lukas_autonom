// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libWebSearchMessages as localizedCopy } from "../locales/de";
import type { ObserveWeb } from "./research-sources";
import { browserServiceCall, browserServiceConfigured } from "./browser-service";

export type SearchResult = { title: string; url: string; snippet?: string };
type BrowserSearch = { ok: boolean; results?: SearchResult[]; fehler?: string };
const text = (value: string) => value.replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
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

/** Brave Search, with the operator's own key. Terms and prices: https://brave.com/search/api/ */
async function braveSearch(query: string, key: string): Promise<SearchResult[]> {
  const url = "https://api.search.brave.com/res/v1/web/search?" + new URLSearchParams({ q: query.slice(0, 400), count: "8", text_decorations: "false" });
  const response = await fetch(url, { signal: AbortSignal.timeout(8000), redirect: "error", headers: { accept: "application/json", "x-subscription-token": key } });
  if (!response.ok) { await response.body?.cancel().catch(() => undefined); throw Error(`Brave Search: HTTP ${response.status}`); }
  const data = await response.json() as { web?: { results?: Array<{ title?: string; url?: string; description?: string }> } };
  return (data.web?.results ?? []).filter(hit => /^https?:\/\//.test(hit.url ?? "")).map(hit => ({ title: text(hit.title ?? ""), url: hit.url!, snippet: text(hit.description ?? "") }));
}

/** A search with the key of a model provider, see provider-search.ts. Undefined: not available or nothing found. */
export type ProviderSearch = (query: string, signal?: AbortSignal) => Promise<{ by: string; summary: string; results: SearchResult[] } | undefined>;

export async function webSearch(query: string, observe?: ObserveWeb, options: { provider?: ProviderSearch; signal?: AbortSignal } = {}): Promise<string> {
  if (!query.trim()) return localizedCopy.webSearchSearchRequestMissing;
  const q = query.slice(0,1000);
  const key = process.env.BRAVE_SEARCH_API_KEY?.trim();
  if (key) {
    try {
      const results = await braveSearch(q, key);
      if (results.length) return format(results, observe);
    } catch { /* no balance, no line: the free ways still work */ }
  }
  const found = await options.provider?.(q, options.signal);
  if (found) return localizedCopy.webSearchFoundBy(found.by) + "\n" + found.summary + "\n\n" + format(found.results, observe);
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
      response = await away.hole(q, AbortSignal.timeout(Math.min(10000, rest)));
    } catch { continue; }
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
      const results = away.parse(await response.text());
      if (results.length) return format(results, observe);
    } catch { /* unreadable or malformed page */ }
  }
  if (browserServiceConfigured()) {
    try {
      // A separate RPC keeps an older browser service from silently ignoring
      // an exclusion flag and going back to the provider that denied the read.
      const result = await browserServiceCall<BrowserSearch>(
        independentOnly ? "search-independent" : "search", {query:q},
      );
      if (result.ok && result.results?.length) return "[Browser-Websuche]\n" + (searchFit(q, result.results) < POOR_FIT ? localizedCopy.webSearchHitsDoNotFit : "") + format(result.results, observe);
      return localizedCopy.webSearchWebSearchCurrentlyNotSuccessful + (result.fehler || localizedCopy.webSearchNoVerifiableHitsSearchProvider) + localizedCopy.webSearchKnownSourcePagesCanChecked;
    } catch { return localizedCopy.webSearchWebSearchRailwayBrowserCurrently; }
  }
  return localizedCopy.webSearchWebSearchFailedNoSearch;
}

// Preserve the existing module API for consumers.
export { parseHtmlHits as parseHtmlTreffer };
export { parseLiteHits as parseLiteTreffer };

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libWebSearchMessages as localizedCopy } from "../locales/de";
import { jobStorage } from "./ai/result-store";
import type { NimbleResearch } from "./nimble-research";
import { searchPurpose, type SearchPurpose } from "./search-choice";
import type { ObserveWeb } from "./research-sources";
import { browserServiceCall, browserServiceConfigured } from "./browser-service";
import { kindOf, placeOf, searchKey, QUALITY_FIRST, ranked, refused, remember, restingAfter, rests, type SearchAge, type SearchKind, type SearchPlace, type WayName } from "./search-choice";

export type SearchResult = { title: string; url: string; snippet?: string };
type BrowserSearch = { ok: boolean; results?: SearchResult[]; fehler?: string };
const text = (value: string) => value.replace(/<[^>]*>/g, " ").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
function format(results: SearchResult[], observe?: ObserveWeb) {
  const seen = new Set<string>();
  const unique = results.map((r,i) => ({r,i})).filter(({r}) => {
    const key = JSON.stringify([r.url, r.title, r.snippet]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const output = unique.map(({r,i}) => `${i+1}. ${r.title}\n   ${r.url}\n   ${r.snippet || ""}`).join("\n\n");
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
const PATHS: Array<{ hole: (q: string, extra: string, signal: AbortSignal) => Promise<Response>; parse: (html: string) => SearchResult[] }> = [
  { hole: (q, extra, signal) => fetch(`https://html.duckduckgo.com/html?q=${encodeURIComponent(q)}&kp=-1${extra}`, {
      headers: { "User-Agent": UA }, signal }), parse: parseHtmlHits },
  { hole: (q, extra, signal) => fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}${extra}`, {
      headers: { "User-Agent": UA }, signal }), parse: parseHtmlHits },
  { hole: (q, extra, signal) => fetch("https://html.duckduckgo.com/html/", { method: "POST", body: new URLSearchParams([["q", q], ...new URLSearchParams(extra)]),
      headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded" }, signal }), parse: parseHtmlHits },
  { hole: (q, extra, signal) => fetch(`https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(q)}${extra}`, {
      headers: { "User-Agent": UA }, signal }), parse: parseLiteHits },
];
const REGIONS: Record<string, string> = { DE: "de-de", AT: "at-de", CH: "ch-de", GB: "uk-en", US: "us-en", FR: "fr-fr", ES: "es-es", IT: "it-it", NL: "nl-nl", PL: "pl-pl", TR: "tr-tr" };
const pageExtras = ({ country, language }: SearchPlace, age?: SearchAge) => {
  const region = country && REGIONS[country];
  return (region && (!language || region.endsWith("-" + language)) ? "&kl=" + region : "") + (age ? "&df=" + age[0] : "");
};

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

const pageKey = (url: string) => {
  try {
    const page = new URL(url);
    for (const name of [...page.searchParams.keys()]) if (/^(?:utm_\w+|fbclid|gclid|msclkid)$/i.test(name)) page.searchParams.delete(name);
    return page.host.replace(/^www\./, "") + page.pathname.replace(/\/$/, "") + page.search;
  } catch { return url; /* compared as it is */ }
};
/** The same page twice, once with a tracking parameter, is one hit. The better place wins. */
export function distinct(results: SearchResult[], most = 8): SearchResult[] {
  const seen = new Set<string>();
  return results.filter(({ url }) => { const key = pageKey(url); return !seen.has(key) && !!seen.add(key); }).slice(0, most);
}
/** Fewer hits are cheaper to read. Below eight only after comparing the answers (docs/web-search.md). */
const hitLimit = () => { const n = Number(process.env.LUKAS_SEARCH_HITS); return Number.isInteger(n) && n >= 3 && n <= 8 ? n : 8; };

export type BraveFailure = Error & { /** Missing when the answer never came. Then nobody knows whether the search is billed. */ status?: number };
export type SearchAim = { kind: SearchKind; age?: SearchAge; place: SearchPlace; signal?: AbortSignal; purpose?: SearchPurpose };
/** Brave Search, with the operator's own key. Terms and prices: https://brave.com/search/api/ */
export async function braveSearch(query: string, key: string, { kind, age, place, signal }: SearchAim): Promise<SearchResult[]> {
  const index = kind === "news" || kind === "videos" ? kind : "web";
  const url = `https://api.search.brave.com/res/v1/${index}/search?` + new URLSearchParams({ q: query.slice(0, 400), count: "8",
    ...(index === "web" ? { text_decorations: "false" } : {}), ...(place.country ? { country: place.country } : {}), ...(place.language ? { search_lang: place.language } : {}), ...(age ? { freshness: "p" + age[0] } : {}) });
  const limit = AbortSignal.timeout(8000);
  const response = await fetch(url, { signal: signal ? AbortSignal.any([signal, limit]) : limit, redirect: "error", headers: { accept: "application/json", "x-subscription-token": key } });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw Object.assign(Error(`Brave Search: HTTP ${response.status}`), { status: response.status, retryAfter: response.headers.get("retry-after") ?? undefined });
  }
  type Hit = { title?: string; url?: string; description?: string; age?: string };
  const data = await response.json() as { web?: { results?: Hit[] }; results?: Hit[] };
  return distinct(((index === "web" ? data.web?.results : data.results) ?? []).filter(hit => /^https?:\/\//.test(hit.url ?? ""))
    .map(hit => ({ title: text(hit.title ?? "") + (hit.age ? ` (${text(hit.age)})` : ""), url: hit.url!, snippet: text(hit.description ?? "") })), hitLimit());
}

/** A search with the key of a model provider, see search-providers.ts. */
export type ProviderWay = {
  name: "openai" | "claude";
  /** What it throws says `status` if the provider refused, or `unsure` if the search may be billed without an answer. */
  search(query: string, aim: SearchAim): Promise<{ summary?: string; results: SearchResult[] }>;
};
export type SearchOptions = {
  /** Sponsored mode is exclusive. No paid fallback, even if a key was configured earlier. */
  nimble?: NimbleResearch;
  /** Undefined: decided by the words of the query. */
  kind?: SearchKind; age?: SearchAge;
  purpose?: SearchPurpose;
  /** Explicit multi-source investigation. Always prefer a direct agent. */
  thorough?: boolean;
  /** What the person wrote, only to tell the language. It is never sent. */
  message?: string; country?: string;
  providers?: ProviderWay[]; signal?: AbortSignal;
  /** The key for Brave. Undefined: the one of this server. Null: none. */
  braveKey?: string | null;
  /** One turn. The same search twice at the same moment is sent once. Nothing is kept for later. */
  turn?: string;
  /** Told what Brave costs, in micro-USD. Providers are measured with their call. */
  spent?: (micros: number) => void;
};
export type Found = { head?: string; results?: SearchResult[]; problem?: string; /** Somebody searched properly and there was nothing. */ empty?: boolean };
type Hits = { summary?: string; results: SearchResult[] };
type Way = { name: WayName; paid: boolean; run: () => Promise<Hits> };
type Failure = { status?: number; unsure?: boolean; retryAfter?: string };
const TITLES: Record<WayName, string> = { brave: "Brave", openai: "OpenAI", claude: "Claude", duckduckgo: "DuckDuckGo", browser: "Browser" };
export const BRAVE_MICROS = 5_000;
type Flight = Map<string, Promise<Found>>;
const pendingSearches = jobStorage((): Flight => new Map());
// Outside a job, only callers sharing the same provider objects and explicit
// turn may join. Never retain credentials or reuse settled results.
const direct = new WeakMap<ProviderWay[], Flight>();
const providerIds = new WeakMap<ProviderWay["search"], number>();
let providerSequence = 0;
function providerId(provider: ProviderWay) {
  let id = providerIds.get(provider.search);
  if (!id) { id = ++providerSequence; providerIds.set(provider.search, id); }
  return [provider.name, id];
}

export async function webSearch(query: string, observe?: ObserveWeb, options: SearchOptions = {}): Promise<string> {
  const q = query.trim().slice(0,1000);
  if (!q) return localizedCopy.webSearchSearchRequestMissing;
  const { turn, kind, age, thorough, providers, signal, spent, braveKey } = options;
  signal?.throwIfAborted();
  // readWebOnce owns requests with a signal. It can invalidate them on a write.
  let running: Flight | undefined;
  if (turn && !options.nimble && !signal && !spent && typeof braveKey !== "string") {
    running = pendingSearches();
    if (!running && providers) {
      running = direct.get(providers) ?? new Map<string, Promise<Found>>();
      direct.set(providers, running);
    }
  }
  const key = running && JSON.stringify([turn, kind, age, !!thorough, options.purpose, braveKey === null,
    providers?.map(providerId), placeOf(q, options.message, options.country), searchKey(q)]);
  let search = key ? running?.get(key) : undefined;
  if (!search) {
    search = findOnWeb(q, options);
    if (key && running) {
      const flights = running;
      flights.set(key, search);
      const release = () => { if (flights.get(key) === search) flights.delete(key); };
      void search.then(release, release);
    }
  }
  const found = await search;
  return found.results ? (found.head ?? "") + format(found.results, observe) : found.problem!;
}

/** The public pages of DuckDuckGo. Each may take 10 seconds, all together ALL_MS, or Lukas waits for a hanging one four times. */
async function publicPages(q: string, { age, place, signal }: SearchAim): Promise<Hits> {
  const deadline = Date.now() + Number(process.env.LUKAS_WEBSUCHE_FRIST_MS ?? 15000), extra = pageExtras(place, age);
  for (const away of PATHS) {
    const rest = deadline - Date.now();
    if (rest < 250) break;
    let response: Response;
    try {
      const limit = AbortSignal.timeout(Math.min(10000, rest));
      response = await away.hole(q, extra, signal ? AbortSignal.any([signal, limit]) : limit);
    } catch { signal?.throwIfAborted(); continue; }
    if (!response.ok) {
      const status = response.status;
      await response.body?.cancel().catch(() => undefined);
      if (status === 401 || status === 403 || status === 429) throw denial(status, status === 429 ? response.headers.get("retry-after") ?? undefined : undefined);
      continue;
    }
    try {
      const results = distinct(away.parse(await response.text()), hitLimit());
      if (results.length) return { results };
    } catch { signal?.throwIfAborted(); /* unreadable or malformed page */ }
  }
  throw Error("No readable hits");
}
const denial = (status: number, retryAfter?: string) => Object.assign(new Error("HTTP " + status + localizedCopy.webSearchWhenSearchingWeb), { status, retryAfter });

/** After this long no further way starts. */
const NO_MORE_AFTER_MS = 60_000;

/** Asks the way that suits this question best right now, and the next best one if it does not help. */
export async function findOnWeb(q: string, options: SearchOptions): Promise<Found> {
  const { signal } = options, kind = options.kind ?? kindOf(q), began = Date.now();
  const purpose = searchPurpose(options.purpose, options.message);
  const aim: SearchAim = { kind, age: options.age, place: placeOf(q, options.message, options.country), signal, purpose };
  if (options.nimble) {
    const found = await options.nimble.search(q, aim, !!options.thorough);
    signal?.throwIfAborted();
    if (found?.results.length) {
      // The agent numbers sources in order. Never re-rank them like ordinary hits.
      if (found.text) return { head: localizedCopy.webSearchFoundBy("Nimble Agent") + "\n" + found.text + "\n\n", results: found.results };
      const results = distinct(found.results, hitLimit());
      const guidance = options.thorough || purpose === "corroborate"
        ? "Listings only. Check the original sources before concluding. If evidence conflicts or is insufficient, investigate further or report the gap.\n"
        : "";
      return { results, head: "[Nimble Search]\n" + guidance + (searchFit(q, results) < POOR_FIT ? localizedCopy.webSearchHitsDoNotFit : "") };
    }
    // A public lookup may still help after a grant refusal. Eliminate both
    // paid paths, including the implicit BRAVE_SEARCH_API_KEY default.
    options = { ...options, braveKey: null, providers: [], thorough: false };
  }
  const braveKey = options.braveKey === undefined ? process.env.BRAVE_SEARCH_API_KEY?.trim() : options.braveKey?.trim();
  let refusal: Error | undefined, browserProblem: string | undefined, empty = false, unsure = false, paid = 0;

  const ways: Way[] = [{ name: "duckduckgo", paid: false, run: () => publicPages(q, aim) }];
  if (braveKey) ways.push({ name: "brave", paid: true, async run() {
    options.spent?.(BRAVE_MICROS);
    try { return { results: await braveSearch(q, braveKey, aim) }; }
    catch (error) {
      const { status, retryAfter } = error as Failure;
      // Only a clear refusal costs nothing. After a timeout or an unreadable answer it may be billed.
      if (status && status < 500 && status !== 408) { options.spent?.(-BRAVE_MICROS); throw Object.assign(Error("Brave refused"), { status, retryAfter }); }
      throw Object.assign(Error("Brave did not answer"), { unsure: true });
    }
  } });
  for (const provider of options.providers ?? []) ways.push({ name: provider.name, paid: true, run: () => provider.search(q, aim) });
  if (!options.nimble && browserServiceConfigured()) ways.push({ name: "browser", paid: false, async run() {
    let result: BrowserSearch;
    try {
      // A separate RPC keeps an older browser service from silently ignoring
      // an exclusion flag and going back to the provider that denied the read.
      result = await browserServiceCall<BrowserSearch>(rests("duckduckgo") ? "search-independent" : "search", {query:q});
    } catch (error) { browserProblem = localizedCopy.webSearchWebSearchRailwayBrowserCurrently; throw error; }
    if (result.ok && result.results?.length) return { results: result.results };
    browserProblem = localizedCopy.webSearchWebSearchCurrentlyNotSuccessful + (result.fehler || localizedCopy.webSearchNoVerifiableHitsSearchProvider) + localizedCopy.webSearchKnownSourcePagesCanChecked;
    throw Error("No readable hits");
  } });

  const open = (way: Way) => !rests(way.name) && !(way.paid && (unsure || paid >= 2))
    // Whoever limits the reading of its public pages is not visited by another door. After a 403 the browser asks others.
    && !(way.name === "browser" && [401, 429].includes(restingAfter("duckduckgo") ?? 0));
  const attempt = async (way: Way) => {
    const start = Date.now();
    if (way.paid) paid++;
    try {
      const hits = await way.run();
      // A provider has read and chosen itself, its words are not those of the query.
      const fit = !hits.results.length ? 0 : hits.summary ? 1 : searchFit(q, hits.results);
      // An answer without sources proves nothing. Only a list of hits that is really empty does.
      if (!hits.results.length && way.name === "brave") empty = true;
      remember(way.name, kind, fit >= POOR_FIT ? 1 : fit, Date.now() - start);
      return { way, ...hits, fit };
    } catch (error) {
      signal?.throwIfAborted();
      const { status, retryAfter, unsure: maybeBilled } = error as Failure;
      refused(way.name, status, retryAfter);
      remember(way.name, kind, 0, Date.now() - start);
      if (maybeBilled) unsure = true;
      else if (way.paid) paid--;
      if (way.name === "duckduckgo" && status) refusal = error as Error;
      return undefined;
    }
  };
  type Answer = NonNullable<Awaited<ReturnType<typeof attempt>>>;
  const one = ({ way, summary, results, fit }: Answer): Found => ({ results, head: fit < POOR_FIT ? localizedCopy.webSearchHitsDoNotFit
    : summary ? localizedCopy.webSearchFoundBy(TITLES[way.name]) + "\n" + summary + "\n\n" : way.name === "browser" ? "[Browser-Websuche]\n" : undefined });

  signal?.throwIfAborted();
  let best: Answer | undefined, left = ways, thrift = options.thorough ? QUALITY_FIRST : 1;
  const next = () => ranked(left.filter(open), kind, thrift);
  if (options.thorough) {
    const pair = next().slice(0, 2);
    left = left.filter(way => !pair.includes(way));
    const answers = (await Promise.all(pair.map(attempt))).filter((answer): answer is Answer => !!answer?.results.length).sort((a, b) => b.fit - a.fit);
    signal?.throwIfAborted();
    const fitting = answers.filter(({ fit }) => fit >= POOR_FIT);
    if (fitting.length === 2) return compared(fitting);
    if (fitting.length) return one(fitting[0]);
    best = answers[0];
  }
  for (let way = next()[0]; way && (options.nimble || Date.now() - began < NO_MORE_AFTER_MS); way = next()[0]) {
    const tried = way;
    left = left.filter(other => other !== tried);
    const answer = await attempt(tried);
    signal?.throwIfAborted();
    if (!answer) continue;
    if (answer.results.length && answer.fit >= POOR_FIT) return one(answer);
    if (answer.results.length && (!best || answer.fit > best.fit)) best = answer;
    // It searched and did not find it. Now a better search is worth more than a cheap one.
    thrift = QUALITY_FIRST;
  }
  // Hits that hardly fit are better than none, and Lukas is told so.
  if (best) return one(best);
  if (empty) return { problem: localizedCopy.webSearchNothingFound, empty };
  if (browserProblem) return { problem: browserProblem };
  if (refusal) throw refusal;
  // Everybody who could be asked still rests.
  const status = restingAfter("duckduckgo");
  if (status) throw denial(status);
  return { problem: localizedCopy.webSearchWebSearchFailedNoSearch };
}

/** Two searches side by side. What both found comes first, and Lukas is asked to compare. */
function compared(answers: Array<{ way: Way; summary?: string; results: SearchResult[] }>): Found {
  const names = answers.map(({ way }) => TITLES[way.name]), pages = answers.map(({ results }) => new Set(results.map(({ url }) => pageKey(url))));
  const both = ({ url }: SearchResult) => pages.every(seen => seen.has(pageKey(url)));
  const mixed: SearchResult[] = [];
  for (let i = 0; i < 12; i++) for (const { results } of answers) if (results[i]) mixed.push(results[i]);
  const results = distinct([...mixed.filter(both), ...mixed.filter(hit => !both(hit))], 12);
  return { results, head: localizedCopy.webSearchCompared(names.join(" + ")) + "\n" + answers.filter(({ summary }) => summary).map(({ way, summary }) => `${TITLES[way.name]}: ${summary}\n\n`).join("") };
}

// Preserve the existing module API for consumers.
export { parseHtmlHits as parseHtmlTreffer };
export { parseLiteHits as parseLiteTreffer };

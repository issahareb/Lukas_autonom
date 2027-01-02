// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Which way of searching suits a question best right now. Nothing here sends anything: it knows what each
 * way is good at, what it costs, and how it did lately in this process. Queries are not kept.
 */
export const SEARCH_KINDS = ["general", "news", "places", "prices", "videos"] as const;
export type SearchKind = (typeof SEARCH_KINDS)[number];
export const SEARCH_AGES = ["day", "week", "month", "year"] as const;
export type SearchAge = (typeof SEARCH_AGES)[number];
export const SEARCH_PURPOSES = ["reference", "corroborate", "fresh"] as const;
export type SearchPurpose = (typeof SEARCH_PURPOSES)[number];
export type PagePurpose = Exclude<SearchPurpose, "corroborate">;

// The model sees the complete task. Only pass the resulting flag to the
// adapter. A live request in the conversation overrides a static label.
export function needsFreshRead(text: string): boolean {
  return /\b(?:live|now|today|tonight|latest|current(?:ly)?|breaking|weather|prices?|stocks?|forecast|tickets?|availability|refresh|recheck|again|heute|jetzt|gerade|aktuell\w*|neu[e]?st\w*|wetter|kurse?|preis\w*|verfügbar\w*|nochmal|erneut|aktualisier\w*|şimdi|bugün|güncel)\b|\b(?:real[- ]?time|up[- ]to[- ]date|noch mal|neu (?:laden|abrufen|prüfen)|stand (?:vom|heute))\b/iu.test(text);
}
export function searchPurpose(value: unknown, message = ""): SearchPurpose | undefined {
  if (value === "corroborate") return value;
  if (value === "fresh" || (value === "reference" && needsFreshRead(message))) return "fresh";
  return value === "reference" ? value : undefined;
}
export function pagePurpose(value: unknown, message = ""): PagePurpose | undefined {
  const purpose = searchPurpose(value, message);
  return purpose === "corroborate" ? undefined : purpose;
}
export type WayName = "brave" | "openai" | "claude" | "duckduckgo" | "browser";

/** How well the hits usually suit the kind of question, what one search costs in US cents, how long it usually takes. */
const WAYS: Record<WayName, { good: Record<SearchKind, number>; cents: number; seconds: number }> = {
  brave: { good: { general: 0.8, news: 0.9, places: 0.68, prices: 0.72, videos: 0.92 }, cents: 0.5, seconds: 1 },
  // They search several times, read the pages and summarise. Good for places and prices, slow for a quick look.
  openai: { good: { general: 0.84, news: 0.86, places: 0.88, prices: 0.84, videos: 0.5 }, cents: 1.2, seconds: 8 },
  claude: { good: { general: 0.82, news: 0.84, places: 0.84, prices: 0.8, videos: 0.45 }, cents: 1.3, seconds: 8 },
  duckduckgo: { good: { general: 0.65, news: 0.42, places: 0.5, prices: 0.6, videos: 0.55 }, cents: 0, seconds: 1 },
  browser: { good: { general: 0.6, news: 0.5, places: 0.62, prices: 0.6, videos: 0.55 }, cents: 0, seconds: 6 },
};
const CENT = 0.1, SECOND = 0.015;
/** What counts for the second try, or when the person wants it thorough: quality first, money and time less. */
export const QUALITY_FIRST = 0.4;

/** Lately: how many searches, how many of them helped, how long they took. Halves every two hours, so nobody is written off. */
type Record_ = { tries: number; helped: number; ms: number; at: number };
const lately = new Map<string, Record_>();
const HALF_LIFE = 2 * 3_600_000, PRIOR = 3;
const now = (name: WayName, kind: SearchKind): Record_ => {
  const old = lately.get(name + " " + kind);
  if (!old) return { tries: 0, helped: 0, ms: WAYS[name].seconds * 1000, at: Date.now() };
  const left = 0.5 ** (Math.max(0, Date.now() - old.at) / HALF_LIFE);
  return { tries: old.tries * left, helped: old.helped * left, ms: old.ms, at: Date.now() };
};
/** `helped`: 1 for hits that fit, 0 for a failure, in between for hits that hardly fit. */
export function remember(name: WayName, kind: SearchKind, helped: number, ms: number): void {
  const old = now(name, kind);
  lately.set(name + " " + kind, { tries: old.tries + 1, helped: old.helped + Math.min(1, Math.max(0, helped)), ms: old.ms * 0.7 + ms * 0.3, at: Date.now() });
}
export const forgetSearches = (): void => { lately.clear(); resting.clear(); };

export function score(name: WayName, kind: SearchKind, thrift = 1): number {
  const { good, cents } = WAYS[name], past = now(name, kind);
  return good[kind] * (PRIOR + past.helped) / (PRIOR + past.tries) - thrift * (cents * CENT + Math.min(20, past.ms / 1000) * SECOND);
}
/** The best way first. */
export const ranked = <T extends { name: WayName }>(ways: T[], kind: SearchKind, thrift = 1): T[] =>
  ways.map(way => ({ way, points: score(way.name, kind, thrift) })).sort((a, b) => b.points - a.points).map(({ way }) => way);

/** Who refused keeps its rest: a rate limit as long as it asks for, a refused key ten minutes. Asking again at once only costs time.
 * Free pages often turn away one request and take the next, and may be all there is: a minute for them. */
export const explicitRefusals = new Set([401, 402, 403, 429]);
const resting = new Map<string, { until: number; status: number }>();
/** The status it refused with, while it rests. */
export const restingAfter = (service: string): number | undefined => {
  const rest = resting.get(service);
  return rest && rest.until > Date.now() ? rest.status : undefined;
};
export const rests = (service: string) => restingAfter(service) !== undefined;
export function refused(service: string, status: unknown, retryAfter?: unknown): void {
  if (!explicitRefusals.has(Number(status))) return;
  const seconds = Number(status) === 429 ? Number(retryAfter) || 60 : service === "duckduckgo" ? 60 : 600;
  resting.set(service, { until: Date.now() + Math.min(3600, Math.max(1, seconds)) * 1000, status: Number(status) });
}

const KINDS: Array<[SearchKind, RegExp]> = [
  ["videos", /\b(?:videos?|youtube|tiktok|trailer|clips?)\b/i],
  ["news", /nachrichten|schlagzeilen|\b(?:news|headlines|breaking|eilmeldung(?:en)?|neuigkeiten)\b/i],
  ["places", /öffnungszeit|geöffnet|in der nähe|\b(?:adresse|anfahrt|restaurants?|cafés?|cafes?|apotheken?|hotels?|opening hours|near me|address)\b/i],
  ["prices", /preis|kostet|\b(?:kosten|teuer|günstig\w*|billig\w*|kaufen|angebote?|prices?|costs?|cheap\w*|buy|deals?)\b/i],
];
export const kindOf = (query: string): SearchKind => KINDS.find(([, words]) => words.test(query))?.[0] ?? "general";
export const oneOf = <T extends string>(allowed: readonly T[], value: unknown): T | undefined => allowed.find(one => one === value);

const GERMAN = /[äöüß]|\b(?:der|die|das|und|ist|sind|wie|was|wer|wo|wann|für|mit|bei|von|vom|zum|zur|ein|eine|nicht|ich|mir|bitte|such|suche|preis|preise|kosten|kostet|teuer|kaufen|nachrichten|wetter|heute|morgen|gestern|aktuelle?|neueste)\b/i;
const ENGLISH = /\b(?:the|of|and|is|are|how|what|who|where|when|for|with|from|best|price|prices|cost|buy|weather|today|tomorrow|latest|review|reviews|near)\b/i;
/** Country and language for the hits. Services otherwise answer as if everybody lived in the United States. */
// Index ordinary searches consistently. Exact expressions, paths and
// URLs can be case-sensitive, so do not fold their contents.
export const searchKey = (query: string) => /["`/]/.test(query)
  ? query.trim() : query.trim().toLowerCase().replace(/\s+/g," ");

export type SearchPlace = { country?: string; language?: "de" | "en" };
export function placeOf(query: string, message = "", country = process.env.LUKAS_SEARCH_COUNTRY): SearchPlace {
  const german = GERMAN.test(query), english = !german && ENGLISH.test(query);
  const language = german ? "de" : english ? "en" : GERMAN.test(message) ? "de" : undefined;
  const code = country?.trim().toUpperCase();
  const home = code && /^[A-Z]{2}$/.test(code) ? code : german || GERMAN.test(message) ? "DE" : undefined;
  return { ...(home ? { country: home } : {}), ...(language ? { language } : {}) };
}
const ZONES: Record<string, string> = {
  "Europe/Berlin": "DE", "Europe/Busingen": "DE", "Europe/Vienna": "AT", "Europe/Zurich": "CH", "Europe/London": "GB", "Europe/Paris": "FR", "Europe/Madrid": "ES",
  "Europe/Rome": "IT", "Europe/Amsterdam": "NL", "Europe/Warsaw": "PL", "Europe/Istanbul": "TR",
  "America/New_York": "US", "America/Chicago": "US", "America/Denver": "US", "America/Los_Angeles": "US",
};
export const countryOf = (zone: string | undefined): string | undefined => zone ? ZONES[zone] : undefined;

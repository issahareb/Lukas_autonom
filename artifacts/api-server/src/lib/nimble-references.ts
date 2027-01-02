// SPDX-License-Identifier: AGPL-3.0-only
import { createHmac, randomBytes } from "node:crypto";
import { getDomain } from "tldts";
import type { NimbleResult } from "@workspace/lukas-core/research/nimble-client";
import { kindOf, needsFreshRead } from "./search-choice";
import type { SearchAim } from "./web-search";

// Positive list of public reference paths. A public DNS address alone says
// nothing about the confidentiality of a document, export or invitation.
const libraries = new Map<string, RegExp>([
  ["developer.mozilla.org", /^\/[a-z-]+\/docs\/(?:Web|Learn|Glossary)\//i],
  ["docs.python.org", /^\/(?:[a-z-]+\/)?3(?:\.\d+)?\/(?:library|reference|tutorial|howto)\//],
  ["www.rfc-editor.org", /^\/rfc\/rfc\d+(?:\.(?:html|txt))?$/],
  ["www.w3.org", /^\/TR\/[\w-]+\//],
  ["www.postgresql.org", /^\/docs\/\d+\//],
  ["doc.rust-lang.org", /^\/(?:book|reference|std)\//],
  ["www.typescriptlang.org", /^\/docs\/handbook\//],
  ["nodejs.org", /^\/(?:docs\/v[\d.]+\/)?api\//],
  ["mathworld.wolfram.com", /^\/[A-Za-z0-9]+\.html$/],
  ["www.britannica.com", /^\/(?:science|technology|place|art|topic|event)\//],
]);
export function referenceUrl(url: URL) {
  return url.protocol === "https:" && !url.port && !url.username && !url.password &&
    !/[?#%]/.test(url.href) && url.pathname.length <= 240 &&
    !needsFreshRead(url.pathname.replace(/[-_/]/g, " ")) &&
    !!libraries.get(url.hostname)?.test(url.pathname);
}

const personal = /@|\b(?:tel(?:ephone)?|mobile|address|customer|kontakt|anschrift|kundennummer|account|private|api[_ -]?key|session|bearer|password|passwort|oauth|secret|token|cookie|signature|authorization)\b|(?:\d[ ()+.-]*){8}|[a-z0-9_-]{32,}|https?:\/\/\S*[?&]\S*=/iu;
export function publicExcerpt(text: string) {
  return !!text && !personal.test(text) && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(text);
}

export function stableQuery(query: string, aim: SearchAim) {
  return aim.purpose === "reference" && aim.kind === "general" && aim.age === undefined &&
    /^[\p{L}\p{M}\d .+#-]{3,140}$/u.test(query) && publicExcerpt(query) &&
    kindOf(query) === "general" && !needsFreshRead(query);
}

// Cheap evidence is only a list of candidate sources. Lukas must still
// inspect them. Domain diversity, topical overlap and independent excerpts
// are a floor, never a claim that two publishers agree.
function relevant(query: string, title: string, snippet: string) {
  const tokens = new Set(query.toLowerCase().match(/[\p{L}\d]{2,}/gu));
  const content = (title + " " + snippet).toLowerCase();
  return tokens.size > 0 && snippet.trim().length >= 60 &&
    [...tokens].filter(token => content.includes(token)).length >= Math.ceil(tokens.size * 0.7);
}

export function reusableListing(query: string, result: NimbleResult) {
  // Do not filter away an unapproved hit to make the rest cacheable.
  return !result.text && result.results.length >= 2 &&
    result.results.every(hit => referenceUrl(new URL(hit.url)) &&
      publicExcerpt(hit.title + " " + (hit.snippet ?? ""))) &&
    result.results.filter(hit => relevant(query, hit.title, hit.snippet ?? "")).length >= 2;
}

export function hasCorroboration(query: string, result: NimbleResult) {
  const publishers = new Set<string>(), excerpts = new Set<string>(), numbers = new Set<string>();
  for (const {url, title, snippet = ""} of result.results) {
    if (!relevant(query, title, snippet)) continue;
    const source = new URL(url);
    const domain = getDomain(source.hostname, { allowPrivateDomains: true });
    if (source.protocol !== "https:" || !domain) continue;
    const excerpt = snippet.toLowerCase().replace(/[^\p{L}\d]/gu, "");
    if (/\b(?:false|disputed|refuted|not|never|incorrect|falsch|umstritten|nicht|widerlegt|kein\w*)\b/iu.test(snippet)) return false;
    const values = snippet.match(/\d+(?:[.,]\d+)?%?/g);
    if (values) numbers.add(values.join("|"));
    if (excerpts.has(excerpt)) continue;
    excerpts.add(excerpt);
    publishers.add(domain);
  }
  return publishers.size >= 2 && numbers.size <= 1;
}

// One bounded cache per adapter. Only approved, complete provider data,
// never a user prompt, conversation, agent text, account ID or generated
// response. Cloning keeps every reader's citations and modifications local.
export function referenceStore() {
  const salt = randomBytes(32);
  type Entry = { value: string; expires: number; bytes: number; timer: NodeJS.Timeout };
  const entries = new Map<string,Entry>();
  const writing = new Map<string, symbol>();
  let total = 0;
  function drop(id: string) {
    const old = entries.get(id);
    if (!old) return;
    clearTimeout(old.timer);
    total -= old.bytes;
    entries.delete(id);
  }
  return {
    id(parts: unknown[]) {
      return createHmac("sha256", salt).update(JSON.stringify(parts)).digest("hex");
    },
    invalidate(id: string) {
      writing.delete(id);
      drop(id);
    },
    async fill(id: string, ttl: number, load: () => Promise<NimbleResult | undefined>,
               eligible: (row: NimbleResult) => boolean) {
      const ticket = Symbol();
      writing.set(id, ticket);
      try {
        const row = await load();
        if (row && writing.get(id) === ticket && eligible(row)) this.put(id, row, ttl);
        return row;
      } finally {
        if (writing.get(id) === ticket) writing.delete(id);
      }
    },
    get(id: string): NimbleResult | undefined {
      const row = entries.get(id);
      if (!row) return;
      if (row.expires <= Date.now()) { drop(id); return; }
      return JSON.parse(row.value) as NimbleResult;
    },
    put(id: string, result: NimbleResult, ttl: number) {
      const value = JSON.stringify(result);
      const bytes = Buffer.byteLength(value);
      if (bytes > 96 * 1024) return;
      drop(id);
      while (entries.size >= 128 || total + bytes > 2 * 1024 * 1024) drop(entries.keys().next().value!);
      const timer = setTimeout(() => drop(id), ttl);
      timer.unref();
      entries.set(id, { value, expires: Date.now() + ttl, bytes, timer });
      total += bytes;
    },
  };
}

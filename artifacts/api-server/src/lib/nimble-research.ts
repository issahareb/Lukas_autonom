// SPDX-License-Identifier: AGPL-3.0-only
import { requestNimble, type NimbleRequest, type NimbleResult } from "@workspace/lukas-core/research/nimble-client";
import { nimbleEnabled, nimblePublicWebAllowed, nimbleTemplates } from "@workspace/lukas-core/research/nimble-config";
import { pauseNimble, reserveNimble, type GrantDb } from "@workspace/lukas-core/research/nimble-grant";
import { validateDestination } from "./network-guard";
import type { SearchAim } from "./web-search";
import type { PagePurpose } from "./search-choice";
import { hasCorroboration, publicExcerpt, referenceStore, referenceUrl, reusableListing, stableQuery } from "./nimble-references";

// Treat signed links and secrets as private even when the host is public.
// Queries refused here must never silently pass to a second search engine.
const sensitive = /(?:password|passwort|kennwort|secret|cookie|authorization|api[-_ ]?key|token|signature|session|credential|(?:^|[?&])(?:sig|key|auth|code))\s*[:=]|\bbearer\s+\S+|\b(?:sk-|gh[pousr]_|github_pat_)[\w-]{12,}|-----BEGIN [\w ]*PRIVATE KEY|\b[A-Za-z\d_-]{12,}\.[A-Za-z\d_-]{12,}\.[A-Za-z\d_-]{12,}\b/i;
const privateName = /(?:^|\.)(?:internal|localhost|local|localdomain|lan|home|intranet|corp|onion|test|invalid)\.?$/i;

function privateText(value: string) {
  if (sensitive.test(value) || /\b(?:iban|pin|cvv|kreditkarte|credit card|passcode)\s*[:=]|\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,}/i.test(value)) return true;
  try { return sensitive.test(decodeURIComponent(value)); }
  catch { return /%[0-9a-f]{2}/i.test(value); }
}

async function publicUrl(raw: string): Promise<URL | undefined> {
  try {
    const url = new URL(raw);
    url.hash = "";
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port || url.href.length > 2048 ||
        !url.hostname.includes(".") || /\.\d+\.?$/.test(url.hostname) || privateName.test(url.hostname) ||
        privateText(url.href) || /\/(?:reset-password|magic-link|invite|oauth|private|auth)\//i.test(url.pathname) ||
        /[?&][^=&]*(?:sign|auth|session|secret|key|pass|token|credential)[^=&]*=/i.test(url.search)) return;
    await validateDestination(url.href, true);
    return url;
  } catch { return; }
}

export type ResearchPage = { url: string; text: string; structured: boolean };
export type NimbleResearch = {
  search(query: string, aim: SearchAim, thorough: boolean): Promise<NimbleResult | undefined>;
  page(raw: string, signal?: AbortSignal, purpose?: PagePurpose): Promise<ResearchPage | undefined>;
};

/** Bind once per service to the same committed SQL balance. No account data,
 * model keys, conversation or previous agent identity enter the client. */
export function nimbleResearch(db: GrantDb, env: NodeJS.ProcessEnv = process.env, transport?: typeof fetch): NimbleResearch {
  const key = env.NIMBLE_API_KEY?.trim();
  const templateFor = nimbleTemplates(env.LUKAS_NIMBLE_TEMPLATES);
  const references = referenceStore();
  const ttl = Number(env.LUKAS_LESE_CACHE_TTL_MS ?? 300_000);
  let stop = false, retryAfter = 0;
  const canReuse = () => Number.isFinite(ttl) && ttl > 0 && !!key && env.NIMBLE_API_KEY?.trim() === key &&
    nimbleEnabled(env) && nimblePublicWebAllowed(env) && !stop && retryAfter <= Date.now();
  const safe = (value: string) => publicExcerpt(value) && !privateText(value) && !!key && !value.includes(key);
  async function submit(request: NimbleRequest, signal?: AbortSignal,
                        cheaper?: Extract<NimbleRequest, {kind:"search" | "extract"}>): Promise<NimbleResult | undefined> {
    signal?.throwIfAborted();
    if (!nimbleEnabled(env) || !key || stop || retryAfter > Date.now() || !nimblePublicWebAllowed(env)) return;
    const deadline = AbortSignal.timeout(request.kind === "agent" ? 210_000 : 10_000);
    const limited = signal ? AbortSignal.any([signal, deadline]) : deadline;
    // The reservation commits independently of the caller. Even a disconnect
    // or an unreadable 200 might already have consumed the full operation.
    const admission = await reserveNimble(db, request.kind);
    if (admission !== "reserved") {
      // Only a denied reservation can downgrade a task. Never repeat an
      // ambiguous provider request, including a failed Agent status poll.
      if (admission === "denied" && cheaper && !limited.aborted) return submit(cheaper, signal);
      return;
    }
    signal?.throwIfAborted();
    if (limited.aborted || stop || retryAfter > Date.now()) return;
    try {
      const result = await requestNimble(request, key, limited, transport);
      limited.throwIfAborted();
      return result;
    } catch (error) {
      const { status, retryAfterMs } = (error ?? {}) as { status?: number; retryAfterMs?: number };
      if (status === 402) {
        stop = true;
        await pauseNimble(db).catch(() => undefined);
      } else if (status === 401 || status === 403 || status === 429) {
        retryAfter = Date.now() + (status === 429 ? retryAfterMs ?? 60_000 : 600_000);
      }
      signal?.throwIfAborted();
      return;
    }
  }

  return {
    async search(query, aim, thorough) {
      const { kind, age, place, signal, purpose } = aim;
      signal?.throwIfAborted();
      if (!nimblePublicWebAllowed(env) || !query.trim() || privateText(query) || (key && query.includes(key)) ||
          /\b(?:localhost|[\w-]+\.(?:internal|local|lan)|127\.\d+\.\d+\.\d+|169\.254\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+)\b/i.test(query))
        throw Error("Only public search terms are allowed.");
      const urls = query.match(/https?:\/\/[^\s]+/gi) ?? [];
      if (urls.length > 4) throw Error("Too many addresses in search.");
      for (const raw of urls) if (!await publicUrl(raw)) throw Error("Private address in search.");
      signal?.throwIfAborted();
      const basic: NimbleRequest = {kind: "search", query, country: place.country, locale: place.language, age, news: kind === "news"};
      const scope = [kind, age && "published within the last " + age, place.country, place.language].filter(Boolean).join(", ");
      const agent: NimbleRequest = {kind: "agent", query: "Research public sources only. Scope: " + scope + "\n" + query};
      const id = references.id(["search", query, kind, age, place.country, place.language]);
      if (thorough || purpose === "fresh" || purpose === "corroborate") references.invalidate(id);
      // An explicit deep request goes straight to its own agent, independent
      // of the plan, any previous listing or the number of cheap hits.
      if (thorough) return submit(agent, signal, basic);
      if (purpose === "corroborate") {
        const evidence = await submit(basic, signal);
        // Only a completed lookup may trigger a separately admitted agent.
        // Never repeat Lite after an uncertain submission or a denied agent.
        if (!evidence || hasCorroboration(query, evidence)) return evidence;
        return await submit(agent, signal) ?? evidence;
      }
      if (canReuse() && stableQuery(query, aim)) {
        const cached = references.get(id);
        if (cached) return cached;
        return references.fill(id, Math.min(120_000, ttl), () => submit(basic, signal),
          row => canReuse() && reusableListing(query, row) && row.results.every(hit =>
            safe(hit.title) && safe(hit.url) && (!hit.snippet || safe(hit.snippet))));
      }
      return submit(basic, signal);
    },
    async page(raw, signal, purpose) {
      signal?.throwIfAborted();
      if (!key || raw.includes(key) || !nimblePublicWebAllowed(env)) return;
      const url = await publicUrl(raw);
      if (!url) return;
      signal?.throwIfAborted();
      const template = templateFor(url);
      const basic: NimbleRequest = {kind:"extract", url:url.href};
      const id = references.id(["extract", url.href]);
      if (purpose === "fresh") references.invalidate(id);
      let result: NimbleResult | undefined;
      if (template) result = await submit({kind:"template", template, url:url.href}, signal, basic);
      else if (purpose === "reference" && canReuse() && referenceUrl(url) && safe(url.href)) {
        result = references.get(id) ?? await references.fill(id, Math.min(ttl, 300_000),
          () => submit(basic, signal), row => canReuse() && !row.structured && row.text.length >= 300 && safe(row.text));
      } else result = await submit(basic, signal);
      if (result?.text) return { url: url.href, text: result.text, structured: !!result.structured };
      return;
    },
  };
}

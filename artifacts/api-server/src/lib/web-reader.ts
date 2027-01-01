// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libWebReaderMessages as localizedCopy } from "../locales/de";
/*
 * Reading websites for the tools fetch_url and browse_page. swapped from lukas-tools.ts: retrieve
 * via secureFetch (net protection), text from HTML, embedded JSON data for pages that only arise in
 * the browser, backlog to the real browser and page-by-page reading.
 */
import type { NimbleResearch } from "./nimble-research";
import type { PagePurpose } from "./search-choice";
import type { ObserveWeb } from "./research-sources";
import { renderPage } from "./browser";
import { logger } from "./logger";
import { safeFetch, validateDestination } from "./network-guard";

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

const FETCH_PAGE_SIZE = 15000;

// Offsets use UTF-16 code units. A continuation always starts at a complete
// character and takes precedence over a previously supplied search query.
function pageAt(text: string, offset: number) {
  function boundary(pos: number) {
    return pos > 0 && pos < text.length && /[\uD800-\uDBFF]/.test(text[pos-1]) &&
      /[\uDC00-\uDFFF]/.test(text[pos]) ? pos-1 : pos;
  }
  const start = boundary(Number.isFinite(offset) ? Math.max(0, Math.trunc(offset)) : 0);
  const end = boundary(Math.min(text.length, start + FETCH_PAGE_SIZE));
  return {start, value: text.slice(start, end)};
}

/*
 * Modern pages (Next.js, React) only provide an empty shell when rawly retrieved — the visible
 * content is only created in the browser. But the data ARE there: they are in JSON in <script>
 * blocks, exactly those that stripHtml has thrown away before. Without this, Lukas would have
 * reported on such a page "it is empty" and discarded exactly what he was looking for.
 */
function extractEmbeddedJson(html: string): string {
  // Set instead of array: __NEXT_DATA__ wears itself type="application/json" and is otherwise
  // captured by both patterns — the complete block of data doubles in Lukas' context.
  const blobs = new Set<string>();

  const nextData = html.match(
    /<script[^>]+id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i,
  );
  if (nextData?.[1]?.trim()) blobs.add(nextData[1].trim());

  const jsonScripts = html.matchAll(
    /<script[^>]+type="application\/(?:ld\+)?json"[^>]*>([\s\S]*?)<\/script>/gi,
  );
  for (const m of jsonScripts) {
    if (m[1]?.trim()) blobs.add(m[1].trim());
  }

  return [...blobs].join("\n\n");
}

/*
 * If, after retrieval, neither legible text nor embedded data remains, Lukas has nothing in his hand
 * — and then, in practice, he said he doesn’t see the content. Instead of reporting that, he should
 * try again with the real browser.
 */
function worksLeer(visibleValue: string, embeddedValue: string): boolean {
  return visibleValue.trim().length < 500 && embeddedValue.trim().length < 500;
}

export async function fetchUrl(url: string, offset = 0, query = "", observe?: ObserveWeb,
                               nimble?: NimbleResearch, signal?: AbortSignal, purpose?: PagePurpose): Promise<string> {
  const extracted = await nimble?.page(url, signal, purpose);
  signal?.throwIfAborted();
  if (extracted) {
    return pageWindow(extracted.text, offset, query, extracted.url, extracted.structured ? 0 : extracted.text.length,
      observe, extracted.structured ? "[Nimble Extract Template]\n" : "[Nimble Extract]\n");
  }
  /*
   * SecureFetch instead of fetch: checks the dissolved address and any forwarding against internal
   * targets. Previously, there was only one log check — http://169.254.169.254/metadata/v1/ came
   * through without any reason, and this address can be in a foreign email.
   */
  const res = await safeFetch(url, {
    // Some sites deliberately deliver less bots, and a normal browser target gets the same page as a
    // human.
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36",
      Accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
    },
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000),
  });
  if (!res.ok) {
    const error = new Error(localizedCopy.fetchUrlHttpWhenRetrieving(`${res.status}`, `${url}`));
    Object.assign(error, { status: res.status, retryAfter: res.status === 429 ? res.headers.get("retry-after") : undefined });
    throw error;
  }

  const contentType = res.headers.get("content-type") ?? "";
  const body = await res.text();

  let full: string;
  let hint = "";
  // Only text in the returned window can support a quotation.
  let proseEnd = 0;

  if (contentType.includes("html")) {
    const visible = stripHtml(body);
    proseEnd = visible.length;
    const embedded = extractEmbeddedJson(body);

    /*
     * Then take the real browser, no question about it. Lukas shouldn't have to know which page is
     * an app and which isn't — he wants the content. If the browser is wrong, it goes on normally at
     * the bottom, so at least the raw arrives.
     */
    if (worksLeer(visible, embedded)) {
      try {
        logger.info({ url }, "Retrieval was empty — try it with the real browser");
        return (
          localizedCopy.fetchUrlSimplyRetrievingDidnTProvide +
          localizedCopy.fetchUrlVeJustOpenedUpBrowser +
          (await browsePage(url, offset, 12, observe))
        );
      } catch (err) {
        logger.warn({ err, url }, "Browser Relapse Failed");
      }
    }

    // Hardly visible text, but embedded data -> pure app huelle.
    if (!visible && embedded.length > 0) {
      full = embedded;
      hint =
        localizedCopy.fetchUrlPageBuildsItsContentOnly +
        localizedCopy.fetchUrlPracticallyEmptyWhatFollowsEmbedded +
        localizedCopy.fetchUrlContainsActualContentOnlyUnformatted;
    } else if (embedded.length > 0) {
      full = visible + "\n\n--- EINGEBETTETE DATEN (JSON) ---\n" + embedded;
    } else {
      full = visible;
    }
  } else {
    full = body;
    if (/^text\/(?:plain|markdown)(?:\s*;|$)/i.test(contentType)) proseEnd = body.length;
  }

  return pageWindow(full, offset, query, res.url, proseEnd, observe, hint, contentType.includes("html") ? body : "", url);
}

function pageWindow(full: string, offset: number, query: string, source: string, proseEnd: number,
                    observe: ObserveWeb | undefined, hint: string, body = "", original = source): string {
  const found = offset <= 0 && query.trim() ? full.toLowerCase().indexOf(query.trim().toLowerCase()) : -1;
  const {start, value: slice} = pageAt(full, found >= 0 ? found - 200 : offset);

  if (!slice) {
    return localizedCopy.fetchUrlPositionNothingComesAnymoreDocument(`${start}`, `${full.length}`);
  }

  if (observe && source) {
    const clip = slice.slice(0, Math.max(0, proseEnd - start));
    observe({ kind: clip.trim() ? "page" : "data", url: source, clip });
  }
  const end = start + slice.length;
  const header = localizedCopy.headerFetchUrlCharacterTotal(`${start}`, `${end}`, `${full.length}`);
  const footer =
    end < full.length
      ? localizedCopy.fussFetchUrlContinuesFetchUrlUrlOffset(`${end}`, `${full.length - end}`)
      : "";

  const links: string[] = [];
  // The link index is document-wide. Attach it once at the initial request.
  if (offset <= 0 && body) {
    for (const match of body.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
      const label = stripHtml(match[2]).trim();
      if (!label || /^(#|javascript:|mailto:|tel:)/i.test(match[1])) continue;
      try { const target = new URL(match[1], source || original); if (/^https?:$/.test(target.protocol)) links.push(`${label.slice(0, 90)}: ${target.href}`); } catch {}
    }
  }
  return hint + header + slice + footer + (links.length ? localizedCopy.fetchUrlLinksPageGoalsTargetedReading + [...new Set(links)].slice(0, 60).join("\n").slice(0, 6000) : "");
}

/*
 * The same mechanic as fetch_url: Lukas gets a clipping and experiences at the end where he
 * continues to read. This is the bluttering, without which a long gallery stops after three tiles.
 */
function inSections(fullValue: string, offset: number, nextWith: string, shown?: (start: number, end: number) => void): string {
  const {start, value: part} = pageAt(fullValue, offset);
  if (!part) return localizedCopy.inSectionsPositionNothingComesAnymoreTotal(`${start}`, `${fullValue.length}`);
  const endValue = start + part.length;
  shown?.(start, endValue);
  const footer =
    endValue < fullValue.length
      ? localizedCopy.fussInSectionsContinuesThereAreStillCharacters(`${nextWith.replace("{offset}", String(endValue))}`, `${fullValue.length - endValue}`)
      : "";
  return localizedCopy.inSectionsCharacter(`${start}`, `${endValue}`, `${fullValue.length}`, `${part}`, `${footer}`);
}

export async function browsePage(url: string, offset = 0, scrolls = 12, observe?: ObserveWeb): Promise<string> {
  // The same protection as with fetch_url: the browser runs in a container on the droplet and
  // reaches the internal network from there.
  await validateDestination(url);
  const r = await renderPage(url, scrolls);
  if (!r.ok) {
    throw new Error(
      localizedCopy.browsePagePageCouldNotOpened(`${r.fehler ?? "unbekannter Grund"}`) +
        localizedCopy.browsePageIfNecessaryTryUsingFetch,
    );
  }

  const parts: string[] = [
    `TITEL: ${r.titel || "(keiner)"}`,
    `ADRESSE: ${r.url ?? url}${r.status ? ` (HTTP ${r.status})` : ""}`,
  ];
  if (r.mehrGeklickt) parts.push(localizedCopy.browsePageResponsibleMoreButtonPressed(`${r.mehrGeklickt}`));
  parts.push("", "TEXT:");
  const textStart = parts.join("\n").length + 1;
  const rendered = r.text?.trim() ?? "";
  parts.push(rendered || localizedCopy.browsePageNoVisibleText);

  /*
   * Media and links are part of this, not as an accessory. In a gallery, that's the content: the
   * visible text there is three headlines, the actual information is the addresses of the pictures
   * and videos. Without them, Lukas would have reported again that he sees nothing.
   */
  if (r.medien?.length) {
    parts.push("", localizedCopy.browsePageImagesVideo(`${r.medien.length}`), r.medien.join("\n"));
  }
  if (r.links?.length) {
    parts.push("", `LINKS (${r.links.length}):`, r.links.join("\n"));
  }

  return inSections(
    parts.join("\n"),
    offset,
    `browse_page(url, offset={offset})`,
    (start, end) => {
      if (!observe || !r.url || !r.status || r.status < 200 || r.status >= 300) return;
      const clip = rendered.slice(Math.max(0, start - textStart), Math.max(0, end - textStart));
      if (clip.trim()) observe({ kind: "page", url: r.url, clip });
    },
  );
}

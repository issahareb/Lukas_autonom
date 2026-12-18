// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/** Cache and cooldown are optimizations for this small set of idempotent
 * reads. No calendar, mailbox, memory, general MCP, or state-changing calls.
 */
export const isReusableRead = (name: string) => REUSABLE_READS.has(name);
const REUSABLE_READS = new Set([
  "fetch_url", "browse_page", "github_read_path", "github_search_code", "github_list_repos", "web_search",
]);

/** This only decides whether a reply can be cached. A document containing
 * the word "error" in its body is still a valid read. */
export function unusableRead(text: string): boolean {
  const value = text.trim();
  if (!value || /^(?:(?:Fehler|Error)\b|\[error(?: -?\d+)?\]|HTTP(?:\/\d(?:\.\d)?)?\s+[45]\d\d\b|NICHT AUSGEF(?:Ü|UE)HRT\b|Die Seite liess sich nicht bedienen)/i.test(value)) return true;
  if (/^(?:Websuche (?:derzeit nicht erfolgreich|und Railway-Browser derzeit nicht erreichbar|fehlgeschlagen)|Suchanfrage fehlt\.)/i.test(value)) return true;
  // A multi-file response can carry partial evidence alongside failed paths.
  // Show it to the caller but never freeze that failure in the cache.
  if (/^───── [^\r\n]* ─────\r?\n\[Fehler:/m.test(value)) return true;
  if (!value.startsWith("{")) return false;
  try {
    const data = JSON.parse(value);
    return data.ok === false || data.success === false ||
      ["failed","blocked","error","uncertain","fehlgeschlagen","blockiert","unklar"].includes(data.status);
  } catch {
    // An excerpt of a long document may not be a complete JSON object.
    return false;
  }
}

/** Accept HTTP 429 only from an actual thrown error, never tool output or
 * article text. Retry-After can be seconds or an HTTP date. No sleeping or
 * forced retry: while this exact read cools down, other work may proceed. */
export function retryAfterMs(error: unknown, now: number): number | undefined {
  if (!(error instanceof Error)) return;
  const {status, retryAfter} = error as Error & {status?: unknown; retryAfter?: unknown};
  if (status !== 429 && !/^HTTP(?:\/\d(?:\.\d)?)?\s+429\b/i.test(error.message)) return;
  const hint = typeof retryAfter === "string" ? retryAfter.trim() : "";
  if (/^\d+$/.test(hint)) return Math.min(Number(hint) * 1000, Number.MAX_SAFE_INTEGER - now);
  if (/^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(hint)) {
    const until = Date.parse(hint);
    if (Number.isFinite(until)) return Math.max(0, until - now);
  }
  return 30_000;
}

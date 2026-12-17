// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { browserServiceCall, browserServiceConfigured } from "./browser-service";

type SearchResult = { title: string; url: string; snippet?: string };
type BrowserSearch = { ok: boolean; results?: SearchResult[]; fehler?: string };
const text = (value: string) => value.replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
const format = (results: SearchResult[]) => results.map((r,i) => `${i+1}. ${r.title}\n   ${r.url}\n   ${r.snippet || ""}`).join("\n\n");

const UA = "Mozilla/5.0 (compatible; LukasAgent/1.0)";
const zielUrl = (href: string) => {
  const redirect = href.match(/uddg=([^&]+)/);
  return redirect ? decodeURIComponent(redirect[1]) : text(href);
};

/** Treffer der HTML-Seite (html.duckduckgo.com), egal ob per GET oder POST geholt. */
export function parseHtmlTreffer(html: string): SearchResult[] {
  const links = [...html.matchAll(/<a[^>]+class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].slice(0,8);
  const snippets = [...html.matchAll(/<a[^>]+class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g)].slice(0,8);
  return links.map((m,i) => ({ url: zielUrl(m[1]), title: text(m[2]), snippet: text(snippets[i]?.[1] || "") }))
    .filter(r => /^https?:\/\//.test(r.url));
}

/** Treffer der Lite-Seite (lite.duckduckgo.com): andere Klassen, Links protokollrelativ. */
export function parseLiteTreffer(html: string): SearchResult[] {
  const links = [...html.matchAll(/<a[^>]+href="([^"]+)"[^>]*class=['"]result-link['"][^>]*>([\s\S]*?)<\/a>/g)].slice(0,8);
  const snippets = [...html.matchAll(/<td[^>]*class=['"]result-snippet['"][^>]*>([\s\S]*?)<\/td>/g)].slice(0,8);
  return links.map((m,i) => ({ url: zielUrl(m[1].replace(/&amp;/g, "&")), title: text(m[2]), snippet: text(snippets[i]?.[1] || "") }))
    .filter(r => /^https?:\/\//.test(r.url));
}

/*
 * Mehrere Wege zu DuckDuckGo, der Reihe nach.
 *
 * DuckDuckGo drosselt einzelne Zugaenge pro IP getrennt: dann liefert z. B.
 * der GET auf /html/ (mit Schraegstrich) nur eine Pruefseite (Status 202,
 * keine Treffer), waehrend /html ohne Schraegstrich, POST oder die Lite-Seite
 * weiter antworten. Beobachtet auf einem Server: /html/ und Lite gedrosselt,
 * /html liefert; Nodes fetch wird bei POST mit 403 abgewiesen, curl nicht.
 * Bisher hiess eine solche Drosselung "Websuche fehlgeschlagen", obwohl die
 * Suche nur einen Umweg gebraucht haette.
 */
const WEGE: Array<{ hole: (q: string, signal: AbortSignal) => Promise<Response>; parse: (html: string) => SearchResult[] }> = [
  { hole: (q, signal) => fetch(`https://html.duckduckgo.com/html?q=${encodeURIComponent(q)}&kp=-1`, {
      headers: { "User-Agent": UA }, signal }), parse: parseHtmlTreffer },
  { hole: (q, signal) => fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`, {
      headers: { "User-Agent": UA }, signal }), parse: parseHtmlTreffer },
  { hole: (q, signal) => fetch("https://html.duckduckgo.com/html/", { method: "POST", body: new URLSearchParams({ q }),
      headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded" }, signal }), parse: parseHtmlTreffer },
  { hole: (q, signal) => fetch(`https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(q)}`, {
      headers: { "User-Agent": UA }, signal }), parse: parseLiteTreffer },
];

export async function webSearch(query: string): Promise<string> {
  if (!query.trim()) return "Suchanfrage fehlt.";
  const q = query.slice(0,1000);
  /*
   * Gemeinsame Frist fuer alle Wege. Jeder einzelne darf hoechstens 10 s
   * warten, alle zusammen hoechstens GESAMT_MS; sonst wartet Lukas bei einem
   * haengenden DuckDuckGo viermal so lange wie frueher, bevor der Browser
   * uebernimmt.
   */
  const frist = Date.now() + Number(process.env.LUKAS_WEBSUCHE_FRIST_MS ?? 15000);
  for (const weg of WEGE) {
    const rest = frist - Date.now();
    if (rest < 250) break;
    try {
      const response = await weg.hole(q, AbortSignal.timeout(Math.min(10000, rest)));
      if (!response.ok) continue;
      const results = weg.parse(await response.text());
      if (results.length) return format(results);
      // Leeres HTML kann eine Pruefseite sein; kein Beleg fuer null Treffer. Naechster Weg.
    } catch { /* naechster Weg, danach der unabhaengige Browser */ }
  }
  if (browserServiceConfigured()) {
    try {
      const result = await browserServiceCall<BrowserSearch>("search", { query });
      if (result.ok && result.results?.length) return "[Browser-Websuche]\n" + format(result.results);
      return "Websuche derzeit nicht erfolgreich: " + (result.fehler || "Keine verifizierbaren Treffer vom Suchanbieter.") + " Bekannte Quellseiten können direkt mit browse_page geprüft werden.";
    } catch { return "Websuche und Railway-Browser derzeit nicht erreichbar. Keine Suchergebnisse verifiziert. Bei bekannter Quelle fetch_url verwenden; nicht behaupten, es gebe keine Treffer."; }
  }
  return "Websuche fehlgeschlagen; keine Suchergebnisse verifiziert. Der unabhängige Browser ist noch nicht konfiguriert.";
}

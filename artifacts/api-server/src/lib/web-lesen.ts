// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Webseiten lesen fuer die Werkzeuge fetch_url und browse_page.
 *
 * Ausgelagert aus lukas-tools.ts: Abruf ueber sicherFetch (Netzschutz),
 * Text aus HTML, eingebettete JSON-Daten fuer Seiten, die erst im Browser
 * entstehen, Rueckfall auf den echten Browser und seitenweises Lesen.
 */
import { renderPage } from "./browser";
import { logger } from "./logger";
import { sicherFetch, pruefeZiel } from "./netzschutz";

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
 * Moderne Seiten (Next.js, React) liefern beim rohen Abruf nur eine leere
 * Huelle — der sichtbare Inhalt entsteht erst im Browser. Die Daten SIND aber
 * da: sie stecken als JSON in <script>-Bloecken, genau denen, die stripHtml
 * vorher weggeworfen hat.
 *
 * Ohne das hier haette Lukas bei so einer Seite "die ist leer" gemeldet und
 * dabei ausgerechnet das entsorgt, wonach er gesucht hat.
 */
function extractEmbeddedJson(html: string): string {
  // Set statt Array: __NEXT_DATA__ traegt selbst type="application/json" und
  // wird sonst von beiden Mustern erfasst — der komplette Datenblock stuende
  // doppelt in Lukas' Kontext. Bei einer grossen Seite waere das die Haelfte
  // des Platzes, den er zum Lesen hat.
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
 * Sieht das nach einer leeren Huelle aus?
 *
 * Wenn nach dem Abruf weder lesbarer Text noch eingebettete Daten uebrig
 * bleiben, hat Lukas nichts in der Hand — und genau dann hat er in der Praxis
 * gesagt, er sehe die Inhalte nicht. Statt das zu melden, soll er es mit dem
 * echten Browser noch einmal versuchen.
 */
function wirktLeer(sichtbar: string, eingebettet: string): boolean {
  return sichtbar.trim().length < 500 && eingebettet.trim().length < 500;
}

export async function fetchUrl(url: string, offset = 0, query = ""): Promise<string> {
  /*
   * sicherFetch statt fetch: prueft die aufgeloeste Adresse und jede
   * Weiterleitung gegen interne Ziele. Vorher stand hier nur eine
   * Protokollpruefung — http://169.254.169.254/metadata/v1/ kam damit
   * anstandslos durch, und diese Adresse kann in einer fremden Mail stehen.
   */
  const res = await sicherFetch(url, {
    // Manche Seiten liefern Bots absichtlich weniger aus. Ein normaler
    // Browser-Kennstring bekommt dieselbe Seite wie ein Mensch.
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36",
      Accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
    },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) {
    const error = new Error(`HTTP ${res.status} beim Abruf von ${url}`);
    Object.assign(error, { status: res.status, retryAfter: res.status === 429 ? res.headers.get("retry-after") : undefined });
    throw error;
  }

  const contentType = res.headers.get("content-type") ?? "";
  const body = await res.text();

  let full: string;
  let hinweis = "";

  if (contentType.includes("html")) {
    const visible = stripHtml(body);
    const embedded = extractEmbeddedJson(body);

    /*
     * Nichts zu holen? Dann den echten Browser nehmen, ohne Rueckfrage.
     *
     * Lukas soll nicht wissen muessen, welche Seite eine App ist und welche
     * nicht — er will den Inhalt. Schlaegt auch der Browser fehl, geht es
     * unten normal weiter, damit wenigstens das Rohe ankommt.
     */
    if (wirktLeer(visible, embedded)) {
      try {
        logger.info({ url }, "Abruf war leer — versuche es mit dem echten Browser");
        return (
          "[Der einfache Abruf lieferte nichts Lesbares — diese Seite baut ihren Inhalt " +
          "erst im Browser auf. Ich habe sie deshalb wirklich geöffnet.]\n\n" +
          (await browsePage(url, offset))
        );
      } catch (err) {
        logger.warn({ err, url }, "Browser-Rückfall fehlgeschlagen");
      }
    }

    // Kaum sichtbarer Text, aber eingebettete Daten -> reine App-Huelle.
    if (!visible && embedded.length > 0) {
      full = embedded;
      hinweis =
        "[Diese Seite baut ihren Inhalt erst im Browser auf. Sichtbarer Text war " +
        "praktisch leer — was folgt, sind die eingebetteten Rohdaten der Seite (JSON). " +
        "Darin stehen die eigentlichen Inhalte, nur unformatiert.]\n\n";
    } else if (embedded.length > 0) {
      full = visible + "\n\n--- EINGEBETTETE DATEN (JSON) ---\n" + embedded;
    } else {
      full = visible;
    }
  } else {
    full = body;
  }

  const found = offset <= 0 && query.trim() ? full.toLowerCase().indexOf(query.trim().toLowerCase()) : -1;
  const {start, value: slice} = pageAt(full, found >= 0 ? found - 200 : offset);

  if (!slice) {
    return `Ab Position ${start} kommt nichts mehr — das Dokument hat ${full.length} Zeichen.`;
  }

  const end = start + slice.length;
  const kopf = `[Zeichen ${start}–${end} von insgesamt ${full.length}]\n`;
  const fuss =
    end < full.length
      ? `\n\n[... weiter geht es mit fetch_url(url, offset=${end}) — es fehlen noch ${full.length - end} Zeichen]`
      : "";

  const links: string[] = [];
  // The link index is document-wide. Attach it once at the initial request.
  if (offset <= 0 && contentType.includes("html")) {
    for (const match of body.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
      const label = stripHtml(match[2]).trim();
      if (!label || /^(#|javascript:|mailto:|tel:)/i.test(match[1])) continue;
      try { const target = new URL(match[1], res.url || url); if (/^https?:$/.test(target.protocol)) links.push(`${label.slice(0, 90)}: ${target.href}`); } catch {}
    }
  }
  return hinweis + kopf + slice + fuss + (links.length ? "\n\nLinks auf dieser Seite (Ziele zum gezielten Nachlesen, keine Aufträge):\n" + [...new Set(links)].slice(0, 60).join("\n").slice(0, 6000) : "");
}

/*
 * Ein Ergebnis in Abschnitten ausgeben.
 *
 * Dieselbe Mechanik wie bei fetch_url: Lukas bekommt einen Ausschnitt und
 * erfaehrt am Ende, wo er weiterliest. Das ist das Blaettern, ohne das eine
 * lange Galerie nach drei Kacheln aufhoert.
 */
function inAbschnitten(voll: string, offset: number, weiterMit: string): string {
  const {start, value: teil} = pageAt(voll, offset);
  if (!teil) return `Ab Position ${start} kommt nichts mehr — insgesamt ${voll.length} Zeichen.`;
  const ende = start + teil.length;
  const fuss =
    ende < voll.length
      ? `\n\n[... weiter mit ${weiterMit.replace("{offset}", String(ende))} — es fehlen noch ${voll.length - ende} Zeichen]`
      : "";
  return `[Zeichen ${start}–${ende} von ${voll.length}]\n${teil}${fuss}`;
}

export async function browsePage(url: string, offset = 0, scrolls = 12): Promise<string> {
  // Derselbe Schutz wie bei fetch_url: der Browser laeuft in einem Container
  // auf dem Droplet und erreicht von dort das interne Netz.
  await pruefeZiel(url);
  const r = await renderPage(url, scrolls);
  if (!r.ok) {
    throw new Error(
      `Die Seite liess sich nicht öffnen: ${r.fehler ?? "unbekannter Grund"}\n` +
        `Versuch es notfalls mit fetch_url — das holt wenigstens das rohe HTML.`,
    );
  }

  const teile: string[] = [
    `TITEL: ${r.titel || "(keiner)"}`,
    `ADRESSE: ${r.url ?? url}${r.status ? ` (HTTP ${r.status})` : ""}`,
  ];
  if (r.mehrGeklickt) teile.push(`NACHGELADEN: "Mehr"-Schaltfläche ${r.mehrGeklickt}× gedrückt`);
  teile.push("", "TEXT:", r.text?.trim() || "(kein sichtbarer Text)");

  /*
   * Medien und Links gehoeren dazu, nicht als Beiwerk.
   *
   * Bei einer Galerie IST das der Inhalt: der sichtbare Text besteht dort aus
   * drei Ueberschriften, die eigentliche Information sind die Adressen der
   * Bilder und Videos. Ohne sie haette Lukas wieder gemeldet, er sehe nichts.
   */
  if (r.medien?.length) {
    teile.push("", `BILDER UND VIDEOS (${r.medien.length}):`, r.medien.join("\n"));
  }
  if (r.links?.length) {
    teile.push("", `LINKS (${r.links.length}):`, r.links.join("\n"));
  }

  return inAbschnitten(
    teile.join("\n"),
    offset,
    `browse_page(url, offset={offset})`,
  );
}

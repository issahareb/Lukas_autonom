// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Websuche: gedrosselter DuckDuckGo-Zugang darf keine "fehlgeschlagen"-Antwort ausloesen,
// solange ein anderer Weg (POST, Lite-Seite) Treffer liefert.
import { build } from 'esbuild';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const dir = mkdtempSync(join(process.cwd(), '.websuche-wege-check-'));
const stub = join(dir, 'stub.mjs');
const output = join(dir, 'entry.mjs');
writeFileSync(stub, 'export const browserServiceConfigured=()=>false;export const browserServiceCall=()=>{throw Error("BROWSER MUST NOT RUN")};');
await build({
  stdin: { contents: 'export { webSearch, parseHtmlTreffer, parseLiteTreffer } from "./src/lib/web-search";', resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', outfile: output,
  plugins: [{ name: 'stub', setup(b) { b.onResolve({ filter: /browser-service$/ }, () => ({ path: stub })); } }],
});

const HTML = '<a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa&amp;rut=x">Titel A</a>'
  + '<a class="result__snippet" href="x">Ausschnitt A</a>';
const LITE = `<a rel="nofollow" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Fb&amp;rut=y" class='result-link'>Titel B</a>`
  + `<td class='result-snippet'>Ausschnitt B</td>`;
const PRUEFSEITE = '<html><body>anomaly</body></html>';

const alt = globalThis.fetch;
try {
  const { webSearch, parseHtmlTreffer, parseLiteTreffer } = await import(output);

  // Parser
  assert.deepEqual(parseHtmlTreffer(HTML), [{ url: 'https://example.com/a', title: 'Titel A', snippet: 'Ausschnitt A' }]);
  assert.deepEqual(parseLiteTreffer(LITE), [{ url: 'https://example.org/b', title: 'Titel B', snippet: 'Ausschnitt B' }]);
  assert.deepEqual(parseHtmlTreffer(PRUEFSEITE), []);

  // 1. GET klappt: kein weiterer Aufruf
  let aufrufe = [];
  globalThis.fetch = async (url, opt) => { aufrufe.push([String(url), opt?.method ?? 'GET']); return new Response(HTML, { status: 200 }); };
  assert.match(await webSearch('test'), /Titel A/);
  assert.equal(aufrufe.length, 1);

  // 2. GET gedrosselt (202 + Pruefseite), POST liefert
  aufrufe = [];
  globalThis.fetch = async (url, opt) => {
    aufrufe.push([String(url), opt?.method ?? 'GET', opt?.body ? String(opt.body) : '']);
    return (opt?.method === 'POST') ? new Response(HTML, { status: 200 }) : new Response(PRUEFSEITE, { status: 202 });
  };
  assert.match(await webSearch('新能源汽车'), /Titel A/);
  assert.deepEqual(aufrufe.map(a => a[1]), ['GET', 'GET', 'POST']);
  assert.match(aufrufe[0][0], /duckduckgo\.com\/html\?q=/);
  assert.match(aufrufe[1][0], /duckduckgo\.com\/html\/\?q=/);
  assert.equal(new URLSearchParams(aufrufe[2][2]).get('q'), '新能源汽车');

  // 3. beide GET und POST gedrosselt, Lite liefert
  aufrufe = [];
  globalThis.fetch = async (url) => {
    aufrufe.push(String(url));
    return String(url).includes('lite.duckduckgo.com') ? new Response(LITE, { status: 200 }) : new Response(PRUEFSEITE, { status: 202 });
  };
  assert.match(await webSearch('test'), /Titel B/);
  assert.equal(aufrufe.length, 4);

  // 4. Alles gedrosselt, kein Browser: ehrliche Fehlermeldung statt "keine Treffer"
  globalThis.fetch = async () => new Response(PRUEFSEITE, { status: 202 });
  assert.match(await webSearch('test'), /keine Suchergebnisse verifiziert/);

  // 5. Netzfehler auf allen Wegen
  globalThis.fetch = async () => { throw Error('fetch failed'); };
  assert.match(await webSearch('test'), /keine Suchergebnisse verifiziert/);

  // 6. Haengende Wege: gemeinsame Frist statt 4 x 10 s
  process.env.LUKAS_WEBSUCHE_FRIST_MS = '600';
  aufrufe = [];
  globalThis.fetch = (url, opt) => new Promise((_, nein) => {
    aufrufe.push(String(url));
    opt.signal.addEventListener('abort', () => nein(opt.signal.reason));
  });
  const wach = setInterval(() => {}, 100); // AbortSignal.timeout haelt den Prozess allein nicht wach
  const start = Date.now();
  assert.match(await webSearch('test'), /keine Suchergebnisse verifiziert/);
  assert.ok(Date.now() - start < 1500, `Frist ueberschritten: ${Date.now() - start} ms`);
  assert.equal(aufrufe.length, 1, 'nach abgelaufener Frist kein weiterer Weg');
  clearInterval(wach);
  delete process.env.LUKAS_WEBSUCHE_FRIST_MS;

  // A denial or a rate limit is final for this search, even if another route exists.
  for (const status of [401,403,429]) {
    let calls = 0;
    globalThis.fetch = async () => {
      calls++;
      return new Response("private response", {status, headers:{"retry-after":"23"}});
    };
    await assert.rejects(webSearch('test'), err =>
      err.status === status && !err.message.includes("private response") &&
      (status !== 429 || err.retryAfter === "23"));
    assert.equal(calls,1);
  }
  console.log('check-websuche-wege: 9 Faelle ok');
} finally {
  globalThis.fetch = alt;
  rmSync(dir, { recursive: true, force: true });
}

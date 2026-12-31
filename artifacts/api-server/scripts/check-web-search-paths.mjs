// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Web search: throttled DuckDuckGo access must not trigger a "failed" response as long as another
// way (POST, Lite page) delivers hits.
import { build } from 'esbuild';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const dir = mkdtempSync(join(process.cwd(), '.websuche-wege-check-'));
const stub = join(dir, 'stub.mjs');
const output = join(dir, 'entry.mjs');
writeFileSync(stub, 'export const browserServiceConfigured=()=>false;export const browserServiceCall=()=>{throw Error("BROWSER MUST NOT RUN")};');
await build({
  stdin: { contents: 'export { webSearch, searchFit, distinct, parseHtmlTreffer, parseLiteTreffer } from "./src/lib/web-search";', resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', outfile: output,
  plugins: [{ name: 'stub', setup(b) { b.onResolve({ filter: /browser-service$/ }, () => ({ path: stub })); } }],
});

const HTML = '<a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa&amp;rut=x">Titel A</a>'
  + '<a class="result__snippet" href="x">Ausschnitt A</a>';
const LITE = `<a rel="nofollow" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Fb&amp;rut=y" class='result-link'>Titel B</a>`
  + `<td class='result-snippet'>Ausschnitt B</td>`;
const TEST_PAGE = '<html><body>anomaly</body></html>';

const old = globalThis.fetch;
try {
  const { webSearch, searchFit, distinct, parseHtmlTreffer: parseHtmlHits, parseLiteTreffer: parseLiteHits } = await import(output);

  // Parser
  assert.deepEqual(parseHtmlHits(HTML), [{ url: 'https://example.com/a', title: 'Titel A', snippet: 'Ausschnitt A' }]);
  assert.deepEqual(parseLiteHits(LITE), [{ url: 'https://example.org/b', title: 'Titel B', snippet: 'Ausschnitt B' }]);
  assert.deepEqual(parseHtmlHits(TEST_PAGE), []);

  // GET works: no further call
  let callsValue = [];
  globalThis.fetch = async (url, opt) => { callsValue.push([String(url), opt?.method ?? 'GET']); return new Response(HTML, { status: 200 }); };
  assert.match(await webSearch('test'), /Titel A/);
  assert.equal(callsValue.length, 1);

  // GET throttled (202 + test side), POST delivers
  callsValue = [];
  globalThis.fetch = async (url, opt) => {
    callsValue.push([String(url), opt?.method ?? 'GET', opt?.body ? String(opt.body) : '']);
    return (opt?.method === 'POST') ? new Response(HTML, { status: 200 }) : new Response(TEST_PAGE, { status: 202 });
  };
  assert.match(await webSearch('新能源汽车'), /Titel A/);
  assert.deepEqual(callsValue.map(a => a[1]), ['GET', 'GET', 'POST']);
  assert.match(callsValue[0][0], /duckduckgo\.com\/html\?q=/);
  assert.match(callsValue[1][0], /duckduckgo\.com\/html\/\?q=/);
  assert.equal(new URLSearchParams(callsValue[2][2]).get('q'), '新能源汽车');

  // 3. both GET and POST throttled, Lite delivers
  callsValue = [];
  globalThis.fetch = async (url) => {
    callsValue.push(String(url));
    return String(url).includes('lite.duckduckgo.com') ? new Response(LITE, { status: 200 }) : new Response(TEST_PAGE, { status: 202 });
  };
  assert.match(await webSearch('test'), /Titel B/);
  assert.equal(callsValue.length, 4);

  // Everything throttled, no browser: honest error message instead of "no hits"
  globalThis.fetch = async () => new Response(TEST_PAGE, { status: 202 });
  assert.match(await webSearch('test'), /keine Suchergebnisse verifiziert/);

  // 5 Network errors in all ways
  globalThis.fetch = async () => { throw Error('fetch failed'); };
  assert.match(await webSearch('test'), /keine Suchergebnisse verifiziert/);

  // Happening ways: common deadline instead of 4 x 10 s
  process.env.LUKAS_WEBSUCHE_FRIST_MS = '600';
  callsValue = [];
  globalThis.fetch = (url, opt) => new Promise((_, no) => {
    callsValue.push(String(url));
    opt.signal.addEventListener('abort', () => no(opt.signal.reason));
  });
  const awake = setInterval(() => {}, 100); // AbortSignal.timeout alone does not keep the process awake
  const start = Date.now();
  assert.match(await webSearch('test'), /keine Suchergebnisse verifiziert/);
  assert.ok(Date.now() - start < 1500, `Frist ueberschritten: ${Date.now() - start} ms`);
  assert.equal(callsValue.length, 1, "No further path after the expiry of the time limit");
  clearInterval(awake);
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

  // A search service with the operator's own key comes first, and its failure is no dead end.
  process.env.BRAVE_SEARCH_API_KEY = 'test-key';
  callsValue = [];
  let brave = () => Response.json({ web: { results: [{ title: 'Treffer <b>C</b>', url: 'https://example.net/c', description: 'Ausschnitt' }, { title: 'x', url: 'javascript:alert(1)' }] } });
  globalThis.fetch = async (url, opt) => {
    callsValue.push([new URL(url).hostname, opt?.headers?.['x-subscription-token']]);
    return new URL(url).hostname === 'api.search.brave.com' ? brave() : new Response(HTML, { status: 200 });
  };
  const paid = await webSearch('test');
  assert.match(paid, /Treffer C/); assert.doesNotMatch(paid, /javascript/);
  assert.deepEqual(callsValue, [['api.search.brave.com', 'test-key']]);
  brave = () => new Response('private', { status: 402 });
  assert.match(await webSearch('test'), /Titel A/);
  assert.equal(callsValue.at(-1)[1], undefined, 'the key only goes to its own service');
  // The refused key rests: the next search does not try it again.
  callsValue = [];
  assert.match(await webSearch('test'), /Titel A/);
  assert.ok(callsValue.every(([host]) => host !== 'api.search.brave.com'));
  const clock = Date.now; let ahead = 700_000;
  Date.now = () => clock() + ahead;

  // Twenty times the same at one moment, in one turn: one request, one fee, and everybody gets the hits.
  brave = () => Response.json({ web: { results: [{ title: 'Preise Essen', url: 'https://example.net/c', description: '' }] } });
  let asked = 0;
  const provider = async () => { asked++; return { by: 'OpenAI', summary: 'S', results: [{ title: 'P', url: 'https://example.net/p' }] }; };
  callsValue = [];
  const seen = [];
  const same = await Promise.all(Array.from({ length: 20 }, (_, i) => webSearch(i % 2 ? 'Preise  Essen' : 'preise essen', page => seen.push(page.url), { provider, turn: 'a' })));
  assert.equal(callsValue.length, 1);
  assert.equal(new Set(same).size, 1);
  assert.equal(seen.length, 20);
  assert.equal(asked, 0, 'hits that fit need no second, dearer search');
  // Another turn never gets a share of it, and nothing is kept for later.
  await Promise.all([webSearch('preise essen', undefined, { turn: 'a' }), webSearch('preise essen', undefined, { turn: 'b' })]);
  assert.equal(callsValue.length, 3);

  // Hits about something else: one dearer search, not more. Without one, Lukas is warned.
  brave = () => Response.json({ web: { results: [{ title: 'Kochen', url: 'https://example.net/k', description: 'Rezepte' }] } });
  assert.match(await webSearch('Handelsregister Musterfirma Essen', undefined, { provider }), /example\.net\/p/);
  assert.equal(asked, 1);
  assert.match(await webSearch('Handelsregister Musterfirma Essen'), /passen kaum[\s\S]*example\.net\/k/);

  // An ambiguous charge must leave free results available without a second paid search.
  for (const fail of [
    () => { throw new DOMException('late', 'TimeoutError'); },
    () => { throw new TypeError('connection closed'); },
    () => new Response('error', { status: 503 }),
    () => new Response('incomplete JSON')
  ]) {
    brave = fail;
    callsValue = [];
    const reply = await webSearch('test', undefined, { provider });
    assert.equal(asked, 1, 'uncertain Brave billing must not trigger the paid provider');
    assert.match(reply, /Titel A/);
    assert.deepEqual(callsValue.map(([host]) => host), ['api.search.brave.com', 'html.duckduckgo.com']);
  }
  brave = () => new Response('', { status: 429 });
  assert.match(await webSearch('test', undefined, { provider }), /example\.net\/p/);
  assert.equal(asked, 2);
  ahead += 700_000;

  // Stopped: no other way starts.
  const stop = new AbortController();
  brave = () => { stop.abort(); throw stop.signal.reason; };
  callsValue = [];
  await assert.rejects(webSearch('test', undefined, { provider, signal: stop.signal }));
  assert.equal(callsValue.length, 1); assert.equal(asked, 2);

  // Whoever books the fee elsewhere asks Brave elsewhere.
  callsValue = [];
  assert.match(await webSearch('test', undefined, { brave: false }), /Titel A/);
  assert.ok(callsValue.every(([host]) => host !== 'api.search.brave.com'));
  delete process.env.BRAVE_SEARCH_API_KEY;
  Date.now = clock;

  // The same page with a tracking parameter counts once, two different pages count twice.
  assert.deepEqual(distinct(['https://www.example.com/a/?utm_source=x', 'https://example.com/a', 'https://example.com/a?id=2'].map(url => ({ title: '', url }))).map(hit => hit.url), ['https://www.example.com/a/?utm_source=x', 'https://example.com/a?id=2']);

  // Namesakes instead of an answer: the model is told.
  const bible = [{ title: 'Lukas 1', url: 'https://bible.example/', snippet: 'Evangelium' }];
  assert.ok(searchFit('L.U.K.A.S. Issa Hareb', bible) < 0.4);
  assert.ok(searchFit('L.U.K.A.S. Issa Hareb', [{ title: 'Lukas', url: 'https://hareb.digital/lukas/', snippet: 'von Issa Hareb' }]) === 1);
  console.log("Check web search ways: 23 Faelle ok");
} finally {
  globalThis.fetch = old;
  rmSync(dir, { recursive: true, force: true });
}

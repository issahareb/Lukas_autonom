/*
 * Vertrieb und oeffentlicher Chat — Gegenproben:
 *   1. Ein frei erfundener X-Forwarded-For darf das Rate-Limit nicht umgehen.
 *   2. CF-Connecting-IP zaehlt nur, wenn die Verbindung wirklich von Cloudflare kommt.
 *   3. Die Preise im Vertriebswissen sind die der Website (pricing.ts in Harebdigital).
 *   4. Der Agentur-Chat bekommt den Vertriebsleitfaden und NUR das wirkungslose
 *      Kartenwerkzeug; das Portfolio-Widget bekommt kein Werkzeug.
 *   5. Eine Karte wird bereinigt, und Besucher sehen keine internen Fehlertexte.
 */
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';

const dir = await mkdtemp(join(process.cwd(), '.check-vertrieb-'));
try {
  // ── 1 + 2: Rate-Limit-Adresse ───────────────────────────────────────────
  const ipOut = join(dir, 'ip.mjs');
  await build({ entryPoints: ['src/lib/client-ip.ts'], outfile: ipOut, bundle: true, platform: 'node', format: 'esm', logLevel: 'error' });
  const { clientIp, erstelleRateLimiter, istCloudflare } = await import(pathToFileURL(ipOut).href);
  const req = (headers, remote = '10.0.0.1') => ({ headers, socket: { remoteAddress: remote } });

  assert.equal(clientIp(req({ 'x-forwarded-for': '9.9.9.9', 'x-real-ip': '203.0.113.7' })), '203.0.113.7', 'XFF from the client is ignored');
  assert.equal(clientIp(req({ 'x-real-ip': '203.0.113.7', 'cf-connecting-ip': '1.1.1.1' })), '203.0.113.7', 'CF header ignored without Cloudflare edge');
  assert.equal(clientIp(req({ 'x-real-ip': '172.68.10.10', 'cf-connecting-ip': '198.51.100.4' })), '198.51.100.4', 'CF header trusted from Cloudflare');
  assert.equal(istCloudflare('2606:4700:10::6816:1'), true);
  assert.equal(istCloudflare('2001:db8::1'), false);

  const limit = erstelleRateLimiter(50);
  let erlaubt = 0;
  for (let i = 0; i < 30; i++) if (limit(req({ 'x-forwarded-for': `9.9.9.${i}`, 'x-real-ip': '203.0.113.7' }), 5, 60_000, 'chat')) erlaubt++;
  assert.equal(erlaubt, 5, 'rotating X-Forwarded-For must not bypass the limit');
  // Flut aus vielen Adressen setzt bestehende Grenzen NICHT zurueck.
  for (let i = 0; i < 200; i++) limit(req({ 'x-real-ip': `198.51.100.${i % 250}` }), 5, 60_000, 'flut');
  assert.equal(limit(req({ 'x-real-ip': '203.0.113.7' }), 5, 60_000, 'chat') , false, 'flood does not reset other visitors');

  // ── 3: Preise ───────────────────────────────────────────────────────────
  const vOut = join(dir, 'vertrieb.mjs');
  await build({ entryPoints: ['src/lib/vertrieb.ts'], outfile: vOut, bundle: true, platform: 'node', format: 'esm', logLevel: 'error' });
  const v = await import(pathToFileURL(vOut).href);
  // Gleiche Zahlen wie Harebdigital/lib/pricing.ts (ONE_PAGER_PRICE, WEBSITE_PRICE, SHOP_PRICE, HOSTING_MONTHLY_PRICE) und Terminwidget aus components/intro-offer.tsx.
  assert.deepEqual({ ...v.HAREB_PREISE }, { onePager: 490, website: 990, terminwidget: 190, shop: 1490, betreuungMonat: 39.99 });
  const chat = v.harebChatPrompt();
  for (const s of ['490 €', '990 €', '190 € einmalig', '1.490 €', '39,99 €', 'drei Monate technische Nachbetreuung', 'Website & Betreuung', 'EINWANDBEHANDLUNG', 'PREISFESTIGKEIT', 'ROTE LINIEN', 'kontaktkarte', 'Rabattbefugnis', 'PERSÖNLICHKEIT IM CHAT', 'THEMENGRENZE', 'Notruf 112'])
    assert.ok(chat.includes(s), `chat prompt contains ${s}`);
  assert.ok(v.TELEFON_VERTRIEB.includes('EINWANDBEHANDLUNG') && v.TELEFON_VERTRIEB.includes('990 €'), 'phone shares the playbook');
  assert.equal(chat, v.harebChatPrompt(), 'prompt is byte-stable for caching');
  assert.ok(!v.TELEFON_VERTRIEB.includes('THEMENGRENZE'), 'witty off-topic persona stays in the web chat, not on the phone');

  // ── 5: Kartenbereinigung ────────────────────────────────────────────────
  const karte = v.bereinigeKontaktkarte({ name: 'Max\nMuster', email: 'nicht-gueltig', telefon: '+49 201 123456', leistung: 'Onlineshop', zusammenfassung: 'Fahrradladen, will online verkaufen, Start im März.', naechster_schritt: 'Angebot', extra: 'x' });
  assert.equal(karte.name, 'Max Muster'); assert.equal(karte.email, ''); assert.equal(karte.telefon, '+49 201 123456');
  assert.equal('extra' in karte, false);
  assert.equal(v.bereinigeKontaktkarte({ zusammenfassung: 'kurz' }), null);

  // ── 4 + 5: echte Route, Modellanbieter als Attrappe ─────────────────────
  const aufrufe = [];
  let modus = 'karte';
  const fake = {
    name: 'fakes', setup(b) {
      b.onResolve({ filter: /^@workspace\/integrations-openai-ai$/ }, () => ({ path: 'openai', namespace: 'fake' }));
      b.onResolve({ filter: /^@workspace\/db$/ }, () => ({ path: 'db', namespace: 'fake' }));
      b.onResolve({ filter: /lib\/(public-prompt|melden|debug-log|logger)$|ai\/(model-client|live-session)$|middlewares\/schutz$/ }, a => ({ path: a.path, namespace: 'fake' }));
      b.onLoad({ filter: /.*/, namespace: 'fake' }, a => {
        if (a.path === 'openai') return { contents: `export const openai = { chat: { completions: { create: async (body) => globalThis.__fakeCreate(body) } } };` };
        if (a.path === 'db') return { contents: `export const db = {}; export const memoriesTable = {};` };
        return { contents: `
          export const buildPublicSystemPrompt = async () => 'PORTFOLIO';
          export const anfrageVonWebsite = async () => ({ id: 1 });
          export const recordDebugEvent = () => {};
          export const logger = { info(){}, warn(){}, error(){} };
          export const merkeVerbrauch = () => ({ rein: 0, raus: 0 });
          export const createLiveWebRtcSession = async () => ({}); export const closeLiveSession = () => {};
          export const gleicherToken = () => false;` };
      });
    },
  };
  globalThis.__fakeCreate = async (body) => {
    aufrufe.push(body);
    if (modus === 'fehler') throw new Error('provider says: model gpt-geheim not found at /v1/internal');
    if (modus === 'ersatz' && body.model !== 'gpt-4o-mini') throw new Error('unknown model');
    async function* stream() {
      if (body.stream && modus !== 'karte') { yield { choices: [{ delta: { content: 'Hallo!' } }] }; return; }
      if (body.stream) {
        yield { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: 'kontaktkarte', arguments: '{"leistung":"Onlineshop","zusammenfassung":"Fahrradladen will online verkaufen.",' } }] } }] };
        yield { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"naechster_schritt":"Angebot","email":"a@b.de"}' } }] } }] };
        return;
      }
    }
    return body.stream ? stream() : { choices: [{ message: { content: 'Folgefrage?' } }] };
  };
  const rOut = join(dir, 'public.mjs');
  await build({ entryPoints: ['src/routes/public.ts'], outfile: rOut, bundle: true, platform: 'node', format: 'esm', plugins: [fake], external: ['express', 'drizzle-orm'], logLevel: 'error' });
  const express = (await import('express')).default;
  const router = (await import(pathToFileURL(rOut).href)).default;
  const app = express(); app.use(express.json()); app.use('/api', router);
  const server = http.createServer(app); await new Promise(r => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/api/public/chat`;
  const post = (origin, ip) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, 'X-Real-IP': ip }, body: JSON.stringify({ messages: [{ role: 'user', content: 'Ich will einen Shop, schick mir ein Angebot' }] }) }).then(async r => ({ status: r.status, text: await r.text() }));
  try {
    const hareb = await post('https://hareb.digital', '203.0.113.20');
    assert.equal(hareb.status, 200);
    assert.ok(aufrufe[0].messages[0].content.includes('EINWANDBEHANDLUNG'), 'hareb chat gets the sales playbook');
    assert.deepEqual(aufrufe[0].tools.map(t => t.function.name), ['kontaktkarte']);
    assert.equal(aufrufe[0].prompt_cache_key, 'lukas-hareb-chat');
    assert.ok(hareb.text.includes('"kontaktkarte"') && hareb.text.includes('"email":"a@b.de"'), 'card reaches the widget');
    assert.ok(hareb.text.includes('prüf sie kurz'), 'card without text gets a sentence');
    assert.ok(hareb.text.includes('answerComplete'));

    modus = 'text'; aufrufe.length = 0;
    const portfolio = await post('https://issahareb.me', '203.0.113.21');
    assert.equal(portfolio.status, 200);
    assert.equal(aufrufe[0].tools, undefined, 'portfolio widget has no tools');
    assert.equal(aufrufe[0].messages[0].content, 'PORTFOLIO');

    modus = 'ersatz'; aufrufe.length = 0;
    const ersatz = await post('https://hareb.digital', '203.0.113.22');
    assert.ok(ersatz.text.includes('Hallo!'), 'fallback model answers when the primary is unavailable');
    assert.deepEqual(aufrufe.map(a => a.model), ['gpt-4.1-mini', 'gpt-4o-mini']);

    modus = 'fehler';
    const fehler = await post('https://hareb.digital', '203.0.113.23');
    assert.equal(fehler.text.includes('gpt-geheim') || fehler.text.includes('/v1/internal'), false, 'no internal error text to visitors');

    const fremd = await post('https://evil.example', '203.0.113.24');
    assert.equal(fremd.status, 403);
  } finally { server.close(); }

  console.log('PASS Vertrieb: spoof-resistant rate limit, shared prices and playbook, effect-free contact card, tool-free portfolio widget, fallback model, sanitized errors.');
} finally { await rm(dir, { recursive: true, force: true }); }

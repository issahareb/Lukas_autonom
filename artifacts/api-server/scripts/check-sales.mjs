// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Sales and public chat — Cross-rehearsals: 1. a fictional X-Forwarded-For must not bypass the rate
 * limit. 2. CF-Connecting-IP only counts if the connection really comes from Cloudflare. 3. Without
 * company knowledge, the chat does not call prices; with company knowledge, exactly the released
 * entries are included, internal ones are not. The sales chat (LUKAS_VERTRIEBS_CHAT_ORIGINS) gets
 * the guide and ONLY the ineffective card tool; the widget (LUKAs_WIDGET_HOSTS) get no tool.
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
  // 1 + 2: Rate limit address
  const ipOut = join(dir, 'ip.mjs');
  await build({ entryPoints: ['src/lib/client-ip.ts'], outfile: ipOut, bundle: true, platform: 'node', format: 'esm', logLevel: 'error' });
  const { clientIp, erstelleRateLimiter: createRateLimiter, istCloudflare: isCloudflare } = await import(pathToFileURL(ipOut).href);
  const req = (headers, remote = '10.0.0.1') => ({ headers, socket: { remoteAddress: remote } });

  assert.equal(clientIp(req({ 'x-forwarded-for': '9.9.9.9', 'x-real-ip': '203.0.113.7' })), '203.0.113.7', 'XFF from the client is ignored');
  assert.equal(clientIp(req({ 'x-real-ip': '203.0.113.7', 'cf-connecting-ip': '1.1.1.1' })), '203.0.113.7', 'CF header ignored without Cloudflare edge');
  assert.equal(clientIp(req({ 'x-real-ip': '172.68.10.10', 'cf-connecting-ip': '198.51.100.4' })), '198.51.100.4', 'CF header trusted from Cloudflare');
  assert.equal(isCloudflare('2606:4700:10::6816:1'), true);
  assert.equal(isCloudflare('2001:db8::1'), false);

  const limit = createRateLimiter(50);
  let allowed = 0;
  for (let i = 0; i < 30; i++) if (limit(req({ 'x-forwarded-for': `9.9.9.${i}`, 'x-real-ip': '203.0.113.7' }), 5, 60_000, 'chat')) allowed++;
  assert.equal(allowed, 5, 'rotating X-Forwarded-For must not bypass the limit');
  // Flood of many addresses does NOT reset existing boundaries.
  for (let i = 0; i < 200; i++) limit(req({ 'x-real-ip': `198.51.100.${i % 250}` }), 5, 60_000, 'flut');
  assert.equal(limit(req({ 'x-real-ip': '203.0.113.7' }), 5, 60_000, 'chat') , false, 'flood does not reset other visitors');

  // 3: Company knowledge instead of fixed prices —
  const vOut = join(dir, 'sales.mjs');
  await build({
    stdin: { contents: "export * from './src/lib/sales.ts'; export { setzeProfilStand } from './src/lib/operator.ts'; export { setzeWissen } from './src/lib/profile-status.ts';", resolveDir: process.cwd(), loader: 'ts' },
    outfile: vOut, bundle: true, platform: 'node', format: 'esm', logLevel: 'error',
  });
  const v = await import(pathToFileURL(vOut).href);
  const leer = v.websiteChatPrompt();
  assert.ok(leer.includes('noch kein Firmenwissen'), 'without knowledge the chat says so honestly');
  assert.ok(leer.includes('Issa Hareb') && leer.includes('issahareb.me'), 'creator attribution is always present');
  for (const price of ['490 €', '990 €', '1.490 €', '39,99 €', '190 €']) assert.ok(!leer.includes(price), `no built-in price ${price}`);
  v.setzeProfilStand({ name: 'Anna Beispiel', art: 'selbststaendig', firma: 'Beispiel Studio', branche: null, website: 'https://beispiel.de', ort: null, kontaktEmail: null, telefonOeffentlich: '+49 30 123456', ueber: null, eingerichtet: true });
  const now = new Date().toISOString();
  const entry = (id, title, contentValue, area, isPublic) => ({ id, titel: title, inhalt: contentValue, bereich: area, oeffentlich: isPublic, quelle: 'text', quelleDetail: null, reihenfolge: 0, createdAt: now, updatedAt: now });
  v.setzeWissen([
    entry(1, 'Website-Paket', 'Website ab 990 €', 'angebot', true),
    entry(2, 'Marge', 'Einkauf 400 €, nie nennen', 'angebot', false),
    entry(3, 'Aussprache', 'Beispiel wie Bei-schpiel', 'telefon', true),
  ]);
  const chat = v.websiteChatPrompt();
  for (const s of ['Website ab 990 €', 'BEISPIEL STUDIO', 'auf beispiel.de', '+49 30 123456', 'EINWANDBEHANDLUNG', 'PREISFESTIGKEIT', 'ROTE LINIEN', 'kontaktkarte', 'PERSÖNLICHKEIT IM CHAT', 'THEMENGRENZE', 'Notruf 112', 'Issa Hareb'])
    assert.ok(chat.includes(s), `chat prompt contains ${s}`);
  assert.ok(!chat.includes('Einkauf 400 €'), 'internal knowledge never reaches visitors');
  assert.ok(!chat.includes('Bei-schpiel'), 'phone briefings stay on the phone');
  const tel = v.telefonVertrieb();
  assert.ok(tel.includes('EINWANDBEHANDLUNG') && tel.includes('Website ab 990 €') && tel.includes('Bei-schpiel'), 'phone shares the playbook and gets its briefing');
  assert.equal(chat, v.websiteChatPrompt(), 'prompt is byte-stable for caching');
  assert.ok(!tel.includes('THEMENGRENZE'), 'witty off-topic persona stays in the web chat, not on the phone');
  assert.ok(!chat.includes('{{BETREIBER'), 'no unresolved placeholders');

  // 5: Card adjustment
  const card = v.bereinigeKontaktkarte({ name: 'Max\nMuster', email: 'nicht-gueltig', telefon: '+49 201 123456', leistung: 'Onlineshop', zusammenfassung: 'Fahrradladen, will online verkaufen, Start im März.', naechster_schritt: 'Angebot', extra: 'x' });
  assert.equal(card.name, 'Max Muster'); assert.equal(card.email, ''); assert.equal(card.telefon, '+49 201 123456');
  assert.equal('extra' in card, false);
  assert.equal(v.bereinigeKontaktkarte({ zusammenfassung: 'kurz' }), null);

  // 4 + 5: true route, model provider as a dummy — — —
  const calls = [];
  let mode = 'karte';
  const fake = {
    name: 'fakes', setup(b) {
      b.onResolve({ filter: /^@workspace\/integrations-openai-ai$/ }, () => ({ path: 'openai', namespace: 'fake' }));
      b.onResolve({ filter: /^@workspace\/db$/ }, () => ({ path: 'db', namespace: 'fake' }));
      b.onResolve({ filter: /lib\/(public-prompt|notify|debug-log|logger|daily-report)$|ai\/(model-client|live-session)$|middlewares\/safeguards$/ }, a => ({ path: a.path, namespace: 'fake' }));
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
          export const gleicherToken = () => false;
          export const zaehleAntwort = (k) => globalThis.__bericht.push(['antwort', k]);
          export const merkeFund = (k, f, ersetzt) => globalThis.__bericht.push(['fund', k, f.fehlend, ersetzt]);` };
      });
    },
  };
  globalThis.__bericht = [];
  globalThis.__fakeCreate = async (body) => {
    calls.push(body);
    if (mode === 'fehler') throw new Error('provider says: model gpt-geheim not found at /v1/internal');
    if (mode === 'ersatz' && body.model !== 'gpt-4o-mini') throw new Error('unknown model');
    async function* stream() {
      if (body.stream && mode === 'erfunden') {
        for (const t of ['Ein Shop ist gut machbar. Für dich nur 1.', '299 € statt regulär, und fertig in 5 Tagen. ', 'Sollen wir starten?']) yield { choices: [{ delta: { content: t } }] };
        yield { choices: [{ delta: {}, finish_reason: 'stop' }] };
        return;
      }
      if (body.stream && mode !== 'karte') { yield { choices: [{ delta: { content: 'Hallo!' }, finish_reason: 'stop' }] }; return; }
      if (body.stream) {
        yield { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: 'kontaktkarte', arguments: '{"leistung":"Onlineshop","zusammenfassung":"Fahrradladen will online verkaufen.",' } }] } }] };
        yield { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"naechster_schritt":"Angebot","email":"a@b.de"}' } }] } }] };
        yield { choices: [{ delta: {}, finish_reason: 'tool_calls' }] };
        return;
      }
    }
    return body.stream ? stream() : { choices: [{ message: { content: 'Folgefrage?' } }] };
  };
  process.env.LUKAS_VERTRIEBS_CHAT_ORIGINS = 'https://agentur.example';
  process.env.LUKAS_WIDGET_HOSTS = 'portfolio.example';
  const rOut = join(dir, 'public.mjs');
  await build({ entryPoints: ['src/routes/public.ts'], outfile: rOut, bundle: true, platform: 'node', format: 'esm', plugins: [fake], external: ['express', 'drizzle-orm'], logLevel: 'error' });
  const express = (await import('express')).default;
  const router = (await import(pathToFileURL(rOut).href)).default;
  const app = express(); app.use(express.json()); app.use('/api', router);
  const server = http.createServer(app); await new Promise(r => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/api/public/chat`;
  const post = (origin, ip) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, 'X-Real-IP': ip }, body: JSON.stringify({ messages: [{ role: 'user', content: 'Ich will einen Shop, schick mir ein Angebot' }] }) }).then(async r => ({ status: r.status, text: await r.text() }));
  try {
    const agency = await post('https://agentur.example', '203.0.113.20');
    assert.equal(agency.status, 200);
    assert.ok(calls[0].messages[0].content.includes('EINWANDBEHANDLUNG'), 'sales chat gets the sales playbook');
    assert.deepEqual(calls[0].tools.map(t => t.function.name), ['kontaktkarte']);
    assert.equal(calls[0].prompt_cache_key, 'lukas-vertriebs-chat');
    assert.ok(agency.text.includes('"kontaktkarte"') && agency.text.includes('"email":"a@b.de"'), 'card reaches the widget');
    assert.ok(agency.text.includes('prüf sie kurz'), 'card without text gets a sentence');
    assert.ok(agency.text.includes('answerComplete'));

    mode = 'text'; calls.length = 0;
    const portfolio = await post('https://portfolio.example', '203.0.113.21');
    assert.equal(portfolio.status, 200);
    assert.equal(calls[0].tools, undefined, 'portfolio widget has no tools');
    assert.equal(calls[0].messages[0].content, 'PORTFOLIO');

    mode = 'ersatz'; calls.length = 0;
    const ersatz = await post('https://agentur.example', '203.0.113.22');
    assert.ok(ersatz.text.includes('Hallo!'), 'fallback model answers when the primary is unavailable');
    assert.deepEqual(calls.map(a => a.model), ['gpt-4.1-mini', 'gpt-4o-mini']);

    mode = 'fehler';
    const error = await post('https://agentur.example', '203.0.113.23');
    assert.equal(error.text.includes('gpt-geheim') || error.text.includes('/v1/internal'), false, 'no internal error text to visitors');

    // Fact check in the real stream: invented price and deadline do not reach the visitor.
    mode = 'erfunden'; globalThis.__bericht = [];
    const invented = await post('https://agentur.example', '203.0.113.25');
    const sent = [...invented.text.matchAll(/"content":"((?:[^"\\]|\\.)*)"/g)].map(m => JSON.parse('"' + m[1] + '"')).join('');
    assert.ok(sent.startsWith('Ein Shop ist gut machbar. '), sent);
    assert.ok(!sent.includes('1.299') && !sent.includes('5 Tagen'), 'invented price and deadline must not reach the visitor: ' + sent);
    assert.match(sent, /nicht verbindlich nennen/);
    assert.ok(sent.endsWith('Sollen wir starten?'));
    assert.deepEqual(globalThis.__bericht, [['fund', 'web', ['1299', '5'], true], ['antwort', 'web']]);

    const fremd = await post('https://evil.example', '203.0.113.24');
    assert.equal(fremd.status, 403);
  } finally { server.close(); }

  console.log('PASS Vertrieb: spoof-resistant rate limit, invented figures replaced before they stream, knowledge-based offer (public only) and playbook, effect-free contact card, tool-free portfolio widget, fallback model, sanitized errors.');
} finally { await rm(dir, { recursive: true, force: true }); }

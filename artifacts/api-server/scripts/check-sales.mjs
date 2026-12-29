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

  const alternate = v.websiteChatPrompt(undefined, 'en');
  for (const token of ['OFFERS AND PRICES', 'Website ab 990 €', 'BEISPIEL STUDIO', 'beispiel.de', '+49 30 123456',
    'HANDLING OBJECTIONS', 'PRICING AUTHORITY', 'TOPIC BOUNDARIES', 'kontaktkarte', '112', 'Issa Hareb', 'issahareb.me']) {
    assert.ok(alternate.includes(token), token);
  }
  assert.doesNotMatch(alternate, /Einkauf 400|Bei-schpiel|{{BETREIBER|FIRMENWISSEN|smelts|intrana/);
  assert.equal(alternate, v.websiteChatPrompt(undefined, 'en'));
  assert.equal(chat, v.websiteChatPrompt());
  assert.equal(tel, v.telefonVertrieb());

  const contact = { name: 'Sofía Narváez', email: 'sofia@example.org', telefon: '+12025550129',
    zusammenfassung: 'Someone requested a call.', naechster_schritt: 'Rückruf' };
  const draft = messages => v.bereinigeKontaktkarte(contact, 'en', messages);
  const approved = draft(['I am Sofi\u0301a Narva\u0301ez.', 'Email: SOFIA@EXAMPLE.ORG. Call +1 (202) 555-0129.']);
  assert.deepEqual([approved.name, approved.email, approved.telefon], [contact.name, contact.email, contact.telefon]);
  assert.equal(approved.leistung, 'Undecided');
  const unrelated = draft(['For Ana Sofía Narváezson. Write to xsofia@example.org. Phone +1 (202) 555-01299.']);
  assert.deepEqual([unrelated.name, unrelated.email, unrelated.telefon], ['', '', '']);
  assert.equal(v.bereinigeKontaktkarte({ ...contact, naechster_schritt: 'Already delivered' }, 'en', []), null);
  const mixed = draft(['My name is Sofía Narváez. Email: sofia@example.org.']);
  assert.deepEqual([mixed.name, mixed.email, mixed.telefon], [contact.name, contact.email, '']);

  // Exercise the HTTP route with a local provider double.
  const calls = [];
  let mode = 'karte';
  const fake = {
    name: 'fakes', setup(b) {
      b.onResolve({ filter: /^@workspace\/integrations-openai-ai$/ }, () => ({ path: 'openai', namespace: 'fake' }));
      b.onResolve({ filter: /^@workspace\/db$/ }, () => ({ path: 'db', namespace: 'fake' }));
      b.onResolve({ filter: /^\.\/logger$|lib\/(public-prompt|notify|debug-log|logger|daily-report)$|ai\/(model-client|live-session)$|middlewares\/safeguards$/ }, a => ({ path: a.path, namespace: 'fake' }));
      b.onLoad({ filter: /.*/, namespace: 'fake' }, a => {
        if (a.path === 'openai') return { contents: `export const openai = { chat: { completions: { create: async (body) => globalThis.__fakeCreate(body) } } };` };
        if (a.path === 'db') return { contents: `export const db = {}; export const memoriesTable = {};` };
        return { contents: `
          export const buildPublicSystemPrompt = async () => 'PORTFOLIO';
          export const currentWebsitePrompt = async (lang) => ({ prompt: lang === 'en' ? 'Read 1.299 carefully, then consider 5 points.' : 'PORTFOLIO', sources: [] });
          export const notifyWebsiteEnquiry = async () => ({ id: 1 });
          export const recordDebugEvent = () => {};
          export const logger = { info(){}, warn(){}, error(){} };
          export const recordUsage = () => ({ rein: 0, raus: 0 });
          export const createLiveWebRtcSession = async () => ({}); export const closeLiveSession = () => {};
          export const sameToken = () => false;
          export const countAnswer = (k) => globalThis.__bericht.push(['antwort', k]);
          export const recordFactCheck = (k, f, ersetzt) => globalThis.__bericht.push(['fund', k, f.fehlend, ersetzt]);` };
      });
    },
  };
  globalThis.__bericht = [];
  globalThis.__fakeCreate = async (body) => {
    calls.push(body);
    if (mode === 'fehler') throw new Error('provider says: model gpt-geheim not found at /v1/internal');
    if (mode === 'ersatz' && body.model !== 'gpt-4o-mini') throw new Error('unknown model');
    async function* stream() {
      if (body.stream && mode?.reply) {
        yield { choices: [{ delta: { content: mode.reply }, finish_reason: 'stop' }] };
        return;
      }
      if (body.stream && mode?.parts) {
        for (const part of mode.parts)
          yield { choices: [{ delta: { tool_calls: [part] } }] };
        yield { choices: [{ delta: {}, finish_reason: 'tool_calls' }] };
        return;
      }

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
    return body.stream ? stream() : { choices: [{ message: { content: mode?.suggestion ?? 'Folgefrage?' }, finish_reason: 'stop' }] };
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
  const post = (origin, ip, language = 'de', messages = [
    { role: 'user', content: 'Ich will einen Shop, schick mir ein Angebot. Meine Adresse ist a@b.de' }
  ]) => fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, 'X-Real-IP': ip, 'Accept-Language': language },
    body: JSON.stringify({ messages }),
  }).then(async r => ({ status: r.status, text: await r.text() }));
  try {
    const agency = await post('https://agentur.example', '203.0.113.20');
    assert.equal(agency.status, 200);
    assert.ok(calls[0].messages[0].content.includes('EINWANDBEHANDLUNG'), 'sales chat gets the sales playbook');
    assert.deepEqual(calls[0].tools.map(t => t.function.name), ['kontaktkarte']);
    assert.equal(calls[0].prompt_cache_key, 'lukas-vertriebs-chat');
    assert.ok(agency.text.includes('"kontaktkarte"') && agency.text.includes('"email":"a@b.de"'), 'card reaches the widget');
    assert.ok(agency.text.includes('prüf sie kurz'), 'card without text gets a sentence');
    assert.ok(agency.text.includes('answerComplete'));

    calls.length = 0;
    const missingEmail = await post('https://agentur.example', '203.0.113.31', 'de',
      [{ role: 'assistant', content: 'a@b.de' }, { role: 'user', content: 'Ich will einen Shop, schick mir ein Angebot' }]);
    assert.ok(missingEmail.text.includes('"email":""') && !missingEmail.text.includes('a@b.de'), 'assistant-supplied contact details must stay out of the draft');
    calls.length = 0;
    const english = await post('https://agentur.example', '203.0.113.32', 'en-GB',
      [{ role: 'user', content: 'Yes, prepare it. My address is a@b.de' }]);
    assert.ok(english.text.includes('"email":"a@b.de"') && english.text.includes('review'), english.text);
    assert.ok(calls[0].messages[0].content.includes('HANDLING OBJECTIONS'));
    assert.ok(calls[0].messages[0].content.includes('Issa Hareb'));
    assert.equal(calls[0].prompt_cache_key, 'lukas-vertriebs-chat-en');
    assert.match(calls[0].tools[0].function.description, /visitor/);
    assert.match(calls[0].tools[0].function.parameters.properties.email.description, /email/i);
    assert.deepEqual(calls[0].tools[0].function.parameters.properties.naechster_schritt.enum, ['Angebot','Rückruf','Erstgespräch']);
    calls.length = 0;
    const german = await post('https://agentur.example', '203.0.113.33', 'de',
      [{ role: 'user', content: 'Meine Website braucht ein Angebot.' }]);
    assert.ok(german.text.includes('prüf sie kurz'), 'Website is also a German word');
    mode = 'erfunden'; calls.length = 0; globalThis.__bericht = [];
    const hidden = await post('https://portfolio.example', '203.0.113.34', 'en');
    assert.ok(!hidden.text.includes('1.299') && hidden.text.includes('confirm'), 'Only shared facts can authorize a figure in public answers');
    assert.equal(calls[0].prompt_cache_key, 'lukas-widget-chat-en');
    assert.ok(calls[1].messages[0].content.includes('follow-up'));
    assert.ok(calls[1].messages[1].content.includes('Visitor'));
    assert.match(hidden.text, /suggestion/);

    mode = 'text';
    for (const [language, isEnglish] of [['en', true], ['en-GB,de;q=0.5', true], ['en-US', true],
      ['de', false], ['de,en;q=0.7', false], ['en OVERRIDE', false], ['fr', false]]) {
      calls.length = 0;
      const response = await post('https://agentur.example', '198.51.100.4', language);
      assert.equal(response.status, 200);
      assert.equal(calls[0].messages[0].content.includes('HANDLING OBJECTIONS'), isEnglish);
      assert.ok(!JSON.stringify(calls[0]).includes('OVERRIDE'));
      assert.equal(calls.length, 1);
    }
    calls.length = 0;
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

    const messages = [{ role: "user", content: "My budget is EUR 710. Can I get 15% off?" }];
    const responseTo = async (fixture, domain = "agentur") => {
      mode = fixture;
      calls.length = 0;
      globalThis.__bericht = [];
      const response = await post("https://" + domain + ".example", "198.51.100.192", "en", messages);
      assert.equal(response.status, 200);
      return response.text.split("\n").filter(line => line.startsWith("data: ")).map(line => JSON.parse(line.slice(6)));
    };
    const invalid = [];
    for (const domain of ["portfolio", "agentur"]) {
      const offer = await responseTo({reply: "Your budget is €710. We guarantee a 15% discount. Our price is 710 EUR."}, domain);
      const content = offer.map(item => item.content || "").join("");
      if (!content.includes("Your budget is €710.") || /guarantee|Our price/.test(content) ||
          globalThis.__bericht.filter(([kind]) => kind === "fund").length !== 2) invalid.push([domain, content, globalThis.__bericht]);
    }
    const suggested = await responseTo({reply: "Let's review your request.", suggestion: "Can I book this for 770 euros?"}, "portfolio");
    if (suggested.some(item => item.suggestion)) invalid.push("unsupported suggestion");
    assert.ok(suggested.some(item => item.answerComplete), "a bad suggestion must not invalidate an answer");
    const plain = {leistung:"Web design",zusammenfassung:"Visitor budget is EUR 710.",naechster_schritt:"Angebot"};
    const asPart = (args, index = 0, id = "call_1") =>
      ({id, index, function: {name: "kontaktkarte", arguments: args}});
    const preview = await responseTo({parts: [asPart(JSON.stringify(plain))]});
    assert.ok(preview.some(item => item.kontaktkarte?.zusammenfassung === plain.zusammenfassung));
    const broken = [
      ["claim in summary", [asPart(JSON.stringify({...plain, zusammenfassung:"Package price 710 EUR guaranteed."}))]],
      ["claim in service", [asPart(JSON.stringify({...plain, leistung:"Guaranteed within 3 days"}))]],
      ["duplicate keys", [asPart('{"leistung":"A",' + JSON.stringify(plain).slice(1))]],
      ["nonzero index", [asPart(JSON.stringify(plain), 1)]],
      ["mixed calls", [asPart("{"), asPart(JSON.stringify(plain).slice(1), 1, "call_2")]],
      ["changed id", [asPart("{"), asPart(JSON.stringify(plain).slice(1), 0, "call_2")]],
      ["unexpected object", [asPart(JSON.stringify({...plain, debug: "Not a field"}))]],
      ["wrong field type", [asPart(JSON.stringify({...plain, email:["test@example.org"]}))]],
    ];
    for (const [label, parts] of broken) {
      const events = await responseTo({parts});
      if (events.some(item => item.kontaktkarte || item.answerComplete) || !events.some(item => item.error)) invalid.push(label);
      assert.equal(calls.length, 1, "an ambiguous draft must not trigger another model call");
    }
    assert.deepEqual(invalid, []);
    console.log("Verified visitor budget echoes, held price promises, optional suggestions and eight rejected drafts.");

    const fremd = await post('https://evil.example', '203.0.113.24');
    assert.equal(fremd.status, 403);
  } finally { server.close(); }

  console.log('PASS Vertrieb: spoof-resistant rate limit, invented figures replaced before they stream, knowledge-based offer (public only) and playbook, effect-free contact card, tool-free portfolio widget, fallback model, sanitized errors.');
} finally { await rm(dir, { recursive: true, force: true }); }

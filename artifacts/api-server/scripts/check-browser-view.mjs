// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// The operator watches and takes over Lukas' browser. What they type stays between dashboard and browser service.
import { build } from 'esbuild';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
const dir = mkdtempSync(join(process.cwd(), '.browser-view-check-')), stub = join(dir, 'stub.mjs'), wallet = join(dir, 'wallet.mjs'), output = join(dir, 'entry.mjs');
writeFileSync(stub, 'export const lines=[];const keep=(...a)=>{lines.push(JSON.stringify(a))};export const logger={info:keep,warn:keep,error:keep};');
writeFileSync(wallet, `export class WalletError extends Error { constructor(message, status) { super(message); this.status = status; } }
export const walletForField = async (id, field, code) => { if (code !== '246810') throw new WalletError('wrong code', 403); return { wert: 'stored-' + id + '-' + field, domain: 'shop.example', passwort: true }; };`);
await build({ stdin: { contents: `export * from "./src/lib/browser-view"; export { default as router } from "./src/routes/browser-view"; export { lines } from ${JSON.stringify(stub)}; export { default as express } from "express";
  export { waehleWerkzeuge } from "./src/lib/tool-selection"; export { libBrowserViewMessages as de } from "./src/locales/de"; export { libBrowserViewMessages as en } from "./src/locales/en";`, resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', outfile: output, banner: { js: 'import{createRequire as r}from"node:module";const require=r(import.meta.url);' },
  plugins: [{ name: 'stub', setup(b) { b.onResolve({ filter: /\/logger$/ }, () => ({ path: stub })); b.onResolve({ filter: /\/wallet$/ }, () => ({ path: wallet })); } }] });
const before = { url: process.env.LUKAS_BROWSER_URL, token: process.env.LUKAS_BROWSER_TOKEN }, real = globalThis.fetch;
let server;
try {
  const m = await import(output);
  const app = m.express(); app.use(m.express.json()); app.use('/api', m.router);
  server = app.listen(0, '127.0.0.1'); await new Promise(r => server.once('listening', r));
  const post = async (path, body) => { const r = await real(`http://127.0.0.1:${server.address().port}/api/lukas/browser/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json(), cache: r.headers.get('cache-control') }; };

  delete process.env.LUKAS_BROWSER_URL;
  assert.equal((await post('sicht', { sitzung: 'shop' })).status, 404);
  assert.throws(() => m.requestHandover({ sitzung: 'shop', grund: 'Bitte anmelden', art: 'anmeldung' }, 7), /Browserdienst/);
  process.env.LUKAS_BROWSER_URL = 'https://browser.internal:8080'; process.env.LUKAS_BROWSER_TOKEN = 'test-token-only';

  const calls = []; let answer = { ok: true, offen: true };
  let protocol = 1;
  globalThis.fetch = async (url, options) => { if (String(url).endsWith('/healthz')) return Response.json({walletProtocol:protocol}); calls.push({ url: String(url), body: JSON.parse(options.body) }); return answer ? Response.json(answer) : new Response('', { status: 404 }); };
  const view = await post('sicht', { sitzung: 'shop' });
  assert.equal(view.status, 200); assert.equal(view.cache, 'no-store'); assert.equal(calls.at(-1).url, 'https://browser.internal:8080/watch');
  assert.equal((await post('uebernahme', { sitzung: 'shop', an: true, breite: 390, hoehe: 640 })).status, 200); assert.equal(calls.at(-1).url, 'https://browser.internal:8080/takeover');
  assert.equal((await post('eingabe', { sitzung: 'shop', eingaben: [{ art: 'text', text: 'my-own-password' }, { art: 'taste', taste: 'Enter' }] })).status, 200);
  assert.equal(calls.at(-1).body.eingaben[0].text, 'my-own-password');
  const insert = code => post('eingabe', { sitzung: 'shop', eingaben: [{ art: 'wallet', id: 3, feld: 'PASSWORT', code }] }), untouched = calls.length;
  assert.equal((await insert('wrong')).status, 403); assert.equal(calls.length, untouched, 'Without the code nothing goes out');
  assert.equal((await insert('246810')).status, 503);
  assert.equal(calls.length, untouched, 'no wallet payload to an old browser service');
  protocol = 2;
  const inserted = await insert('246810'); assert.equal(inserted.status, 200); assert.doesNotMatch(JSON.stringify(inserted.body), /stored-/, 'The value does not come back');
  assert.ok(calls.at(-1).url.endsWith('/wallet/v2/control'));
  assert.deepEqual(calls.at(-1).body.eingaben, [{ art: 'einsetzen', wert: 'stored-3-PASSWORT', domain: 'shop.example', passwort: true }]);
  assert.doesNotMatch(m.lines.join('\n'), /my-own-password|shop|stored-|246810/, 'Nothing typed reaches the log');
  const sent = calls.length;
  for (const [path, body] of [['sicht', {}], ['sicht', { sitzung: 'a', bild: 1 }], ['uebernahme', { sitzung: 'a' }], ['eingabe', { sitzung: 'a', eingaben: [] }], ['eingabe', { sitzung: 'a', eingaben: [{ art: 'klick', x: 2, y: 0 }] }], ['eingabe', { sitzung: 'a', eingaben: [{ art: 'evaluate', text: 'x' }] }]])
    assert.equal((await post(path, body)).status, 400, path + JSON.stringify(body));
  assert.equal(calls.length, sent); answer = null;
  assert.equal((await post('sicht', { sitzung: 'shop' })).status, 503, 'An older browser service without this view');

  const card = JSON.parse(m.requestHandover({ sitzung: 'shop', grund: 'Bitte anmelden', art: 'anmeldung' }, 7));
  assert.equal(card.surface, 'lukas-browser'); assert.equal(card.conversationId, 7); assert.equal(card.sitzung, 'shop');
  const page = seite => JSON.parse(m.requestHandover({ sitzung: 'shop', grund: 'Bitte anmelden', art: 'anmeldung', seite }, 7)).seite;
  assert.equal(page('https://www.instagram.com/'), 'https://www.instagram.com/');
  for (const wrong of ['javascript:alert(1)', 'file:///etc/passwd', 'https://bank.example@evil.example/', 'instagram', 7]) assert.equal(page(wrong), undefined, String(wrong));
  for (const id of [undefined, 0, -1]) assert.throws(() => m.requestHandover({ sitzung: 'shop', grund: 'Bitte anmelden', art: 'code' }, id));
  assert.throws(() => m.requestHandover({ sitzung: 'shop', grund: 'Bitte anmelden', art: 'code' }, 7, true));

  const task = { role: 'user', content: 'Bestell im Browser Druckerpapier.' }, worked = { role: 'assistant', content: 'Bitte melde dich an.', steps: [{ tool: 'browser_uebergabe', ok: true }] };
  for (const done of [m.de.handoverDone, m.en.handoverDone]) {
    assert.equal(m.handoverRoutingText([task, worked, { role: 'user', content: done }], done), task.content);
    assert.equal(m.handoverRoutingText([task, worked, { role: 'user', content: done }, worked, { role: 'user', content: done }], done), task.content);
    assert.equal(m.handoverRoutingText([task, { ...worked, steps: [] }, { role: 'user', content: done }], done), done);
  }
  assert.equal(m.handoverRoutingText([task, worked, { role: 'user', content: 'Neuer Auftrag' }], 'Neuer Auftrag'), 'Neuer Auftrag');

  for (const wish of ['Übergib mir den browser', 'Gib mir den Browser', 'Kann ich im Browser selbst steuern?', 'Hand me the browser', 'Let me take over the browser'])
    assert.ok(m.waehleWerkzeuge(['browser_do', 'browser_uebergabe', 'web_search'].map(name => ({ type: 'function', function: { name } })), wish).some(t => t.function.name === 'browser_uebergabe'), wish);
  const tools = readFileSync('src/lib/lukas-tools.ts', 'utf8') + readFileSync('src/lib/handler-browser.ts', 'utf8'), policy = readFileSync('src/lib/policy.ts', 'utf8');
  assert.match(tools, /names\.includes\("browser_do"\) && !names\.includes\("browser_uebergabe"\) && browserServiceConfigured\(\)/);
  assert.match(tools, /e\?\.uebernommen\) return JSON\.stringify\(\{ status: "blocked"/);
  assert.match(policy, /browser_uebergabe: 'R0'/); assert.match(policy, /browser_do: "R3"/, 'Operating stays an exact approval');
  for (const name of ['browserView', '/lukas/browser/']) assert.ok(!tools.includes(name), 'Lukas has no way into the operator view');
  console.log('PASS browser view: relay, limits, no logging of input, handover card, routing after handing back.');
} finally {
  globalThis.fetch = real; server?.close();
  for (const [key, value] of [['LUKAS_BROWSER_URL', before.url], ['LUKAS_BROWSER_TOKEN', before.token]]) value === undefined ? delete process.env[key] : process.env[key] = value;
  rmSync(dir, { recursive: true, force: true });
}

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Work without a card of its own: the element itself decides, not the selector that points to it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createEngine } from './engine.mjs';
import { startServer } from './server.mjs';

const page = body => `<!doctype html><body>${body}<script>window.done=[];document.addEventListener('click',e=>{if(e.target.id)document.title='clicked '+e.target.id})</script></body>`;
const PAGES = {
  '/': page(`<button id="a" onclick="0">Nur Pods zeigen</button><button id="b" onclick="0">Jetzt kaufen</button><a id="c" href="https://other.example/">Weiter</a>
    <a id="d" href="/logout">Weiter</a><button id="e" onclick="0" aria-label="Nachricht senden"><svg width="9" height="9"></svg></button><button id="f" onclick="0"><svg width="9" height="9"></svg></button>
    <form onsubmit="return false"><input id="q" name="q"><button id="g">Suchen</button></form>
    <form onsubmit="return false"><textarea id="m"></textarea><button id="h">Los</button></form><input id="p" type="password">`),
  '/age': page(`<div role="dialog"><h2>Bist du über 18 Jahre alt?</h2><p>Diese Seite ist erst ab 18 erlaubt.</p><button id="a" onclick="0">Ja</button><button id="n" onclick="0">Nein</button></div>`),
  '/age21': page(`<div><h2>Alter bestätigen</h2><p>Mindestens 21 Jahre.</p><button id="a" onclick="0">Ja, ich bin 21 oder älter</button></div>`),
  '/id': page(`<div><h2>Altersprüfung</h2><p>Bitte Ausweis hochladen, ab 18 Jahre.</p><button id="a" onclick="0">Weiter</button></div>`),
  '/offer': page(`<div><h2>Angebot</h2><p>Nur heute.</p><button id="a" onclick="0">Ja</button></div>`),
};
test('a session permission and a stated age never reach further than they say', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'guard-'));
  const engine = createEngine(1, dir, ctx => ctx.route('**/*', r => r.fulfill({ contentType: 'text/html', body: PAGES[new URL(r.request().url()).pathname] ?? page('') })), async () => {});
  t.after(async () => { await engine.close(); await rm(dir, { recursive: true, force: true }); });
  const session = { art: 'sitzung', hosts: ['shop.example'] };
  const run = (schutz, path, ...steps) => engine.run('operate', { sitzung: 'shop', schutz, schritte: [{ art: 'oeffne', url: 'https://shop.example' + path }, ...steps] });
  const click = wahl => ({ art: 'klicke', wahl });

  for (const id of ['a', 'g']) { const done = await run(session, '/', click('#' + id)); assert.equal(done.ok, true, id); assert.equal(done.titel, 'clicked ' + id); }
  for (const id of ['b', 'c', 'd', 'e', 'f', 'h']) { const refused = await run(session, '/', click('#' + id)); assert.equal(refused.ok, false, id); assert.equal(refused.einzeln, true, id); assert.equal(refused.titel, '', id); }
  assert.equal((await run(session, '/', { art: 'tippe', wahl: '#q', text: 'pods' }, { art: 'taste', taste: 'Enter' })).ok, true);
  assert.equal((await run(session, '/', { art: 'tippe', wahl: '#p', text: 'x' })).einzeln, true);
  assert.equal((await run(session, '/', { art: 'oeffne', url: 'https://other.example/' })).einzeln, true);
  assert.equal((await run({ art: 'neu' }, '/', click('#a'))).ok, false);

  const age = alter => ({ art: 'alter', alter });
  assert.equal((await run(age(25), '/age', click('#a'))).titel, 'clicked a');
  for (const [alter, path, id] of [[25, '/age', 'n'], [20, '/age21', 'a'], [25, '/id', 'a'], [25, '/offer', 'a'], [25, '/', 'b']]) assert.equal((await run(age(alter), path, click('#' + id))).einzeln, true, path);
  assert.equal((await run(age(25), '/age21', click('#a'))).ok, true);
});

test('checked work and its address belong together', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'guard-rpc-')), token = randomUUID();
  let calls = 0;
  const server = await startServer({ dataDir: dir, port: 0, token, engine: { ready: async () => {}, close: async () => {}, run: async () => { calls++; return { ok: true }; } } });
  t.after(async () => { await server.close(); await rm(dir, { recursive: true, force: true }); });
  const base = 'http://localhost:' + server.server.address().port;
  const post = async (path, body) => (await fetch(base + path, { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: JSON.stringify(body) })).status;
  assert.equal((await (await fetch(base + '/healthz')).json()).schutz, 1);
  assert.equal(await post('/operate', { schutz: { art: 'alter' } }), 400);
  assert.equal(await post('/guarded/v1/operate', {}), 400);
  assert.equal(calls, 0);
  assert.equal(await post('/guarded/v1/operate', { schutz: { art: 'alter' } }), 200);
});

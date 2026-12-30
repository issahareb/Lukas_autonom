// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { startProxy } from './proxy.mjs';
import { createEngine } from './engine.mjs';
import { createFilm, FILM_REQUEST_LIMIT } from './film.mjs';
import { startServer } from './server.mjs';

const env = { PATH: process.env.PATH, HOME: '/tmp', LANG: 'C.UTF-8' };
const studio = () => createFilm({ executablePath: process.env.BROWSER_EXECUTABLE_PATH || undefined, env, args: ['--disable-dev-shm-usage'] });
const size = { breite: 540, hoehe: 960 };
const page = (body, style = '') => `<!doctype html><style>html,body{margin:0;width:540px;height:960px;overflow:hidden;background:#123;color:#fff;font:700 60px sans-serif}${style}</style>${body}`;

test('the same moment gives the same picture in every call', async () => {
  const film = studio();
  const html = page('<p>Licht</p><i></i><script>window.film=t=>{document.querySelector("i").style.width=t*200+"px"}</script>',
    'p{margin:80px 40px;animation:in 1s cubic-bezier(.2,.8,.2,1) both}@keyframes in{from{transform:translateY(90px);opacity:0}}i{display:block;height:40px;background:#fc3}');
  const all = await film({ art: 'bilder', html, ...size, fps: 30, von: 0, bis: 30 });
  assert.equal(all.ok, true); assert.equal(all.bilder.length, 30);
  assert.ok(new Set(all.bilder).size > 25, 'the picture moves');
  const part = await film({ art: 'bilder', html, ...size, fps: 30, von: 20, bis: 30 });
  assert.deepEqual(part.bilder, all.bilder.slice(20));
});

test('samples report cut, hidden, tiny and missing content and script errors', async () => {
  const film = studio();
  const html = page('<p class="weit">Dieser Satz passt nicht in das Bild hinein</p><div class="fenster"><p>Dieser Satz ist im Rahmen verdeckt</p></div><small>winzig</small><script>throw new Error("kaputt")</script>',
    'body>*{animation:aus 1s 1s linear both}@keyframes aus{from{opacity:1}1%,to{opacity:0}}.weit{white-space:nowrap;margin:40px}.fenster{overflow:hidden;width:300px;margin:0 40px}.fenster p{white-space:nowrap;margin:0}small{font-size:9px;margin:40px;display:block}');
  const result = await film({ art: 'pruefen', html, ...size, zeiten: [0.5, 1.8] });
  assert.equal(result.bilder.length, 2);
  const at = second => result.befunde.filter(b => b.zeit === second).map(b => b.art).sort();
  assert.deepEqual(at(0.5), ['abgeschnitten', 'verdeckt', 'zu klein']);
  assert.deepEqual(at(1.8), ['leer']);
  assert.match(result.fehler.join(), /kaputt/);
});

test('a film document reaches no network and cannot hold the studio', async () => {
  let hits = 0;
  const server = http.createServer((_req, res) => { hits++; res.end('x'); });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const target = `http://127.0.0.1:${server.address().port}/`;
  const film = studio();
  try {
    const html = page(`<p>Text</p><img src="${target}a.png"><link rel="stylesheet" href="${target}b.css"><iframe src="${target}c"></iframe>
      <script>fetch("${target}d").catch(()=>{});new Image().src="${target}e";navigator.sendBeacon("${target}f","x");window.open("${target}g");try{new WebSocket("${target.replace('http', 'ws')}")}catch{}</script>`);
    const result = await film({ art: 'pruefen', html, ...size, zeiten: [0.2] });
    assert.equal(result.ok, true);
    assert.equal(hits, 0);
    // Navigation is no way out either.
    await film({ art: 'pruefen', html: page(`<p>x</p><script>location.href="${target}h"</script>`), ...size, zeiten: [0.2] });
    assert.equal(hits, 0);
  } finally { server.close(); }
  for (const bad of [{ art: 'bilder', html: '' }, { art: 'bilder', html: 'x', ...size, fps: 30, von: 0, bis: 61 }, { art: 'pruefen', html: 'x', ...size, zeiten: [999] },
    { art: 'bilder', html: 'x', breite: 5000, hoehe: 960, fps: 30, von: 0, bis: 1 }, { art: 'anders', html: 'x', ...size }])
    assert.equal((await film(bad)).ok, false);
});

test('study returns facts, look, logo and pictures of a company page', async () => {
  const dir = await mkdtemp(tmpdir() + '/lukas-study-'), proxy = await startProxy();
  const svg = (w, h, fill) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="${fill}"/></svg>`;
  const site = `<html lang="de"><head><title>Lichtwerk</title><meta name="description" content="Leuchten aus Essen"><style>body{margin:0;background:#fbf3e4;color:#14110d;font-family:Georgia,serif}
    header{background:#14110d;padding:20px}.cookie{position:fixed;inset:auto 0 0;height:400px;background:#0af}.cta{display:inline-block;background:#ff9e2c;padding:14px 30px}</style></head><body>
    <header><a href="/"><svg class="logo" aria-label="Lichtwerk" width="160" height="40" viewBox="0 0 160 40"><rect width="160" height="40" fill="#ff9e2c"/></svg></a></header>
    <main><h1>Licht, das bleibt</h1><p>Seit 1986 fertigen 12 Menschen jede Leuchte von Hand.</p><a class="cta" href="/leuchten">Leuchten ansehen</a>
    <img src="/gross.svg" alt="Tischleuchte Ara" width="800" height="500"><a href="https://other.example/">Fremd</a></main><div class="cookie">Cookies</div></body></html>`;
  const engine = createEngine(proxy.address().port, dir, ctx => ctx.route('https://93.184.216.34/**', route =>
    route.request().url().endsWith('.svg') ? route.fulfill({ contentType: 'image/svg+xml', body: svg(800, 500, '#c33') }) : route.fulfill({ contentType: 'text/html; charset=utf-8', body: site })));
  try {
    const found = await engine.run('study', { url: 'https://93.184.216.34/', bilder: true });
    assert.equal(found.ok, true);
    assert.equal(found.titel, 'Lichtwerk'); assert.equal(found.sprache, 'de');
    assert.match(found.text, /Seit 1986 fertigen 12 Menschen/);
    assert.deepEqual(found.ueberschriften, ['Licht, das bleibt']);
    assert.ok(found.farben.flaechen.includes('#fbf3e4')); assert.equal(found.farben.knoepfe[0], '#ff9e2c');
    assert.equal(found.schriften[0], 'Georgia');
    assert.deepEqual(found.links.map(l => new URL(l.url).pathname).sort(), ['/', '/leuchten']);
    assert.match(found.logo.daten, /^data:image\/png;base64,/); assert.equal(found.logo.hinter, 'rgb(20, 17, 13)');
    assert.equal(found.bilder.length, 1); assert.equal(found.bilder[0].alt, 'Tischleuchte Ara');
    assert.match(found.ansicht, /^data:image\/jpeg;base64,/);
    const plain = await engine.run('study', { url: 'https://93.184.216.34/' });
    assert.equal(plain.logo, undefined); assert.match(plain.text, /von Hand/);
    assert.equal((await engine.run('study', { url: 'http://127.0.0.1/' })).ok, false);
  } finally { await engine.close(); proxy.close(); await rm(dir, { recursive: true, force: true }); }
});

test('only the film job may send a large request', async () => {
  const dir = await mkdtemp(tmpdir() + '/lukas-film-rpc-');
  const app = await startServer({ token: 'x'.repeat(40), port: 0, dataDir: dir, engine: { ready: async () => {}, close: async () => {}, run: async op => ({ ok: true, op }) } });
  try {
    const base = `http://localhost:${app.server.address().port}`, headers = { authorization: 'Bearer ' + 'x'.repeat(40) };
    const big = JSON.stringify({ html: 'x'.repeat(400_000) });
    assert.equal((await (await fetch(base + '/healthz')).json()).film, 1);
    assert.equal((await fetch(base + '/film', { method: 'POST', body: big })).status, 401);
    assert.deepEqual(await (await fetch(base + '/film', { method: 'POST', headers, body: big })).json(), { ok: true, op: 'film' });
    assert.equal((await fetch(base + '/study', { method: 'POST', headers, body: big })).status, 413);
    // The server may close the line before the whole body has arrived.
    const huge = await new Promise(done => {
      const request = http.request(base + '/film', { method: 'POST', headers }, response => { response.resume(); done(response.statusCode); });
      request.on('error', () => done(413));
      request.end(JSON.stringify({ html: 'x'.repeat(FILM_REQUEST_LIMIT) }));
    });
    assert.equal(huge, 413);
  } finally { await app.close(); await rm(dir, { recursive: true, force: true }); }
});

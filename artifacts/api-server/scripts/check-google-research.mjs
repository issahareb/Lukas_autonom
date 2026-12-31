// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Searching with Google by hand: which text may leave, when the paid way is open at all, and that
// nothing of question or answer stays behind.
import { build } from 'esbuild';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
const dir = mkdtempSync(join(process.cwd(), '.google-check-')), logs = join(dir, 'logs.mjs'), client = join(dir, 'client.mjs'), output = join(dir, 'entry.mjs');
writeFileSync(logs, 'export const lines=[];const keep=(...a)=>{lines.push(JSON.stringify(a))};export const logger={info:keep,warn:keep,error:keep};');
writeFileSync(client, 'export const booked=[];export const recordUsage=(...a)=>{booked.push(a)};');
await build({ stdin: { resolveDir: process.cwd(), loader: 'ts', contents: `export { default as router } from "./src/routes/google-research"; export { googleRights } from "./src/lib/google-research";
  export { setEmergencyStopState } from "./src/lib/emergency-stop-state"; export * from "@workspace/lukas-core/agent/google-text"; export { default as express } from "express";
  export { lines } from ${JSON.stringify(logs)}; export { booked } from ${JSON.stringify(client)};` },
  bundle: true, platform: 'node', format: 'esm', outfile: output, banner: { js: 'import{createRequire as r}from"node:module";const require=r(import.meta.url);' },
  plugins: [{ name: 'stub', setup(b) { b.onResolve({ filter: /\/logger$/ }, () => ({ path: logs })); b.onResolve({ filter: /ai\/model-client$/ }, () => ({ path: client })); } }] });
const names = ['GEMINI_API_KEY', 'GOOGLE_GENERATIVE_AI_API_KEY', 'GOOGLE_API_KEY', 'LUKAS_GOOGLE_GROUNDING_ENABLED', 'LUKAS_GOOGLE_GROUNDING_MODEL', 'LUKAS_SPEND_ACCOUNT', 'LUKAS_ROUTE_POLICY', 'LUKAS_MODEL_PRIVACY'];
const before = Object.fromEntries(names.map(name => [name, process.env[name]])), real = globalThis.fetch;
for (const name of names) delete process.env[name];
let server;
try {
  const m = await import(output);

  // The same list is tried in the app.
  for (const { text, problem } of JSON.parse(readFileSync('../../lib/lukas-core/src/agent/google-text.cases.json', 'utf8')))
    assert.equal(m.googleProblem(text, 'mein-lukas.example.org') ?? null, problem, text);
  assert.equal(m.googleProblem('wort '.repeat(80)), 'long');
  assert.equal(m.googleAddress(' Köln & Bonn?\n#1 '), 'https://www.google.com/search?q=K%C3%B6ln+%26+Bonn%3F+%231');

  // Off by default, and off wherever its cost or its way out cannot be limited.
  assert.deepEqual(m.googleRights(), { open: true, research: false });
  process.env.GEMINI_API_KEY = 'test-key';
  assert.equal(m.googleRights().research, false, 'a key alone switches nothing on');
  process.env.LUKAS_GOOGLE_GROUNDING_ENABLED = 'true';
  assert.deepEqual(m.googleRights(), { open: true, research: true });
  for (const [name, value, open] of [['LUKAS_SPEND_ACCOUNT', 'a', true], ['LUKAS_ROUTE_POLICY', '{}', true], ['LUKAS_MODEL_PRIVACY', 'europe', true], ['LUKAS_MODEL_PRIVACY', 'local', false], ['LUKAS_MODEL_PRIVACY', 'restricted', false], ['LUKAS_MODEL_PRIVACY', 'typo', false]]) {
    process.env[name] = value;
    assert.deepEqual(m.googleRights(), { open, research: false }, name + '=' + value);
    delete process.env[name];
  }

  const app = m.express(); app.use(m.express.json()); app.use('/api', m.router);
  server = app.listen(0, '127.0.0.1'); await new Promise(r => server.once('listening', r));
  const address = `http://127.0.0.1:${server.address().port}/api/lukas/google`;
  const ask = async (frage, more = {}) => { const r = await real(address, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ frage, ...more }) }); return { status: r.status, body: await r.json(), cache: r.headers.get('cache-control') }; };
  const grounded = { candidates: [{ content: { parts: [{ text: 'gedacht', thought: true }, { text: 'Antwort von Google.' }] }, groundingMetadata: { webSearchQueries: ['a', 'b'], searchEntryPoint: { renderedContent: '<style>a{}</style><a href="https://google.com/x">x</a>' },
    groundingChunks: [{ web: { uri: 'https://quelle.example/1', title: 'Quelle' } }, { web: { uri: 'javascript:alert(1)', title: 'böse' } }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 20, thoughtsTokenCount: 5 } };
  const sent = []; let reply = () => Response.json(grounded);
  globalThis.fetch = async (url, init) => { sent.push({ url: String(url), init }); return reply(init); };

  const good = await ask('  Preise   Essen ');
  assert.equal(good.status, 200); assert.equal(good.cache, 'no-store');
  assert.deepEqual(good.body, { text: 'Antwort von Google.', sources: [{ title: 'Quelle', url: 'https://quelle.example/1' }], suggestions: grounded.candidates[0].groundingMetadata.searchEntryPoint.renderedContent, searched: true });
  const [{ url, init }] = sent, body = JSON.parse(init.body);
  assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent');
  assert.equal(init.headers['x-goog-api-key'], 'test-key'); assert.ok(!url.includes('test-key'));
  assert.deepEqual(body.tools, [{ google_search: {} }]); assert.equal(body.contents.length, 1); assert.match(body.contents[0].parts[0].text, /^Preise Essen\n/);
  assert.deepEqual(m.booked.splice(0), [['gemini-3.5-flash-lite', { prompt_tokens: 10, completion_tokens: 25 }, 'google', 'chat']]);

  // Without proof of a search it says so.
  reply = () => Response.json({ candidates: [{ content: { parts: [{ text: 'Aus dem Kopf.' }] } }] });
  const unproven = await ask('Preise Essen');
  assert.deepEqual([unproven.body.searched, unproven.body.sources, unproven.body.suggestions], [false, [], '']);
  assert.equal(m.booked.splice(0)[0][1], undefined, 'missing numbers are a gap in the books');

  // Refused, silent, stopped, forbidden text: nothing is repeated and nobody else is asked.
  for (const [answer, status, books] of [[() => new Response('', { status: 429 }), 429, 0], [() => new Response('', { status: 403 }), 502, 0], [() => { throw new TypeError('fetch failed'); }, 502, 1]]) {
    reply = answer; sent.length = 0; m.booked.length = 0;
    assert.equal((await ask('Preise Essen')).status, status); assert.equal(sent.length, 1); assert.equal(m.booked.length, books);
  }
  sent.length = 0;
  for (const frage of ['', 'Passwort: hund123', 'http://192.168.0.1/', 'http://127.0.0.1/']) assert.equal((await ask(frage)).status, 400);
  assert.equal((await ask('x', { chat: 'more than asked' })).status, 400);
  m.setEmergencyStopState(true, 'test'); assert.equal((await ask('Preise Essen')).status, 409); m.setEmergencyStopState(false, '');
  delete process.env.LUKAS_GOOGLE_GROUNDING_ENABLED; assert.equal((await ask('Preise Essen')).status, 404);
  assert.equal(sent.length, 0); process.env.LUKAS_GOOGLE_GROUNDING_ENABLED = 'true';

  // Twenty taps at once are one request.
  let open; const gate = new Promise(r => { open = r; }); reply = async () => { await gate; return Response.json(grounded); };
  // The first one answers only when all the others have been refused.
  let refused = 0; const many = Array.from({ length: 20 }, async () => { const answer = await ask('Preise Essen'); if (++refused === 19) open(); return answer; });
  setTimeout(open, 5_000).unref();
  assert.deepEqual((await Promise.all(many)).map(r => r.status).sort(), [200, ...Array(19).fill(409)]); assert.equal(sent.length, 1);

  // Neither question nor answer is in the log, and no other part of Lukas can reach this way.
  assert.doesNotMatch(m.lines.join('\n'), /Preise|Antwort|quelle\.example|test-key/);
  const users = readdirSync('src', { recursive: true }).filter(file => /\.ts$/.test(file) && /google-research"/.test(readFileSync(join('src', file), 'utf8')));
  assert.deepEqual(users.sort(), [join('routes', 'google-research.ts'), join('routes', 'index.ts')]);
  console.log('Google by hand: text rules, switches, one request, no trace PASS');
} finally {
  globalThis.fetch = real; server?.closeAllConnections(); server?.close();
  for (const name of names) if (before[name] === undefined) delete process.env[name]; else process.env[name] = before[name];
  rmSync(dir, { recursive: true, force: true });
}

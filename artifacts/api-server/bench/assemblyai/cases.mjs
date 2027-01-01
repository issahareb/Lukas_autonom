// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFile } from 'node:fs/promises';
import { wav } from './fixture.mjs';

// Load the actual adapter with a silent 200 ms fixture. No speech tools, keys or network.
export const source = await readFile(new URL('./provider.mjs', import.meta.url), 'utf8');
export async function adapter(code = source) {
  const isolated = code
    .replace("import { reserve } from './credits.mjs';", "const reserve = () => ({ settle() {} });")
    .replace("import WebSocket from 'ws';", 'const WebSocket = null;')
    .replace("import { fixture, wav, whisper } from './fixture.mjs';",
      'const fixture = () => Buffer.alloc(6400), whisper = null; ' + wav.toString());
  return (await import('data:text/javascript;base64,' + Buffer.from(isolated).toString('base64'))).transcribeSynthetic;
}
const env = { NODE_ENV: 'test', LUKAS_ASSEMBLYAI_SYNTHETIC: '1', ASSEMBLYAI_API_KEY: 'mock-key' };
const pause = async () => {};
const local = async pcm => {
  assert.deepEqual(pcm, Buffer.alloc(6400));
  return { text: 'lokal', segments: [] };
};

export async function gates(run) {
  let attempts = 0;
  const block = () => { attempts++; throw new Error('blocked'); };
  for (const [mode, patch] of [
    ['offline', {}], ['stream', { NODE_ENV: 'production' }], ['batch', { NODE_ENV: undefined }],
    ['batch', { LUKAS_ASSEMBLYAI_SYNTHETIC: '0' }], ['stream', { ASSEMBLYAI_API_KEY: ' ' }],
  ]) {
    const result = await run(mode, undefined, { env: { ...env, ...patch }, local, request: block,
      Socket: class { constructor() { block(); } } });
    assert.equal(result.provider, 'whisper-cli');
    assert.equal(result.fallback, false);
  }
  assert.equal(attempts, 0);
  await assert.rejects(run({ mode: 'batch', synthetic: true, audio: Buffer.alloc(7) }), /Invalid mode/);
}

export async function batch(run) {
  const calls = [];
  const replies = [{ upload_url: 'https://example.invalid/synthetic' }, { id: 'abc' },
    { status: 'queued' }, { status: 'completed', text: 'Hallo', utterances: [
      { speaker: 'B', text: 'Hallo', start: 5, end: 100 },
    ] }];
  const request = async (url, opts) => {
    calls.push([url, opts]);
    return { ok: true, json: async () => replies.shift() };
  };
  const result = await run('batch', undefined, { env, request, pause, local, audio: Buffer.from('private') });
  assert.equal(result.provider, 'assemblyai');
  assert.deepEqual(result.segments, [{ speaker: 'B', text: 'Hallo', startMs: 5, endMs: 100 }]);
  assert.deepEqual(calls.map(([url]) => url), ['/upload', '/transcript', '/transcript/abc', '/transcript/abc']
    .map(path => 'https://api.eu.assemblyai.com/v2' + path));
  for (const [, opts] of calls) {
    assert.equal(opts.headers.Authorization, 'mock-key');
    assert.equal(opts.redirect, 'error');
  }
  const bytes = calls[0][1].body;
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
  assert.equal(bytes.readUInt32LE(24), 16000);
  assert.deepEqual(bytes.subarray(44), Buffer.alloc(6400));
  assert.equal(JSON.parse(calls[1][1].body).speaker_labels, true);
}

export async function failures(run) {
  for (const status of [401, 429, 503]) {
    let count = 0;
    const result = await run('batch', undefined, { env, local, pause,
      request: async () => { count++; return { ok: false, status }; } });
    assert.equal(result.fallback, true);
    assert.equal(result.text, 'lokal');
    assert.equal(count, 1);
  }
  let polls = 0;
  const result = await run('batch', undefined, { env, local, pause, request: async () => ({
    ok: true, json: async () => [ { upload_url: 'https://example.invalid' }, { id: 'x' } ][polls++] ?? { status: 'queued' },
  }) });
  assert.equal(polls, 32);
  assert.equal(result.fallback, true);
}

export async function stream(run) {
  for (const broken of [false, true]) {
    const events = [], frames = [];
    let closed = false, address, options;
    class Socket extends EventEmitter {
      constructor(url, opts) {
        super();
        address = url;
        options = opts;
        queueMicrotask(() => this.receive({ type: 'Begin' }));
      }
      receive(event) { this.emit('message', JSON.stringify(event)); }
      send(data) {
        frames.push(data);
        const turn = { type: 'Turn', turn_order: 0, speaker_label: 'A', transcript: 'Hal', end_of_turn: false };
        if (frames.length === 1) this.receive(turn);
        if (broken) return this.emit('close');
        if (typeof data === 'string' && JSON.parse(data).type === 'Terminate') {
          const final = { ...turn, transcript: 'Hallo', end_of_turn: true };
          this.receive(final);
          this.receive(final);
          this.receive({ ...final, turn_order: 1, speaker_label: 'B', transcript: 'Welt' });
          this.receive({ type: 'Termination' });
        }
      }
      terminate() { closed = true; }
      close() { closed = true; }
    }
    const result = await run('stream', event => events.push(event), { env, Socket, pause, local });
    assert.ok(closed);
    assert.equal(new URL(address).hostname, 'streaming.eu.assemblyai.com');
    assert.ok(!address.includes('mock-key'));
    assert.equal(options.headers.Authorization, 'mock-key');
    assert.equal(options.followRedirects, false);
    if (broken) {
      assert.deepEqual(events.at(-1), { reset: true });
      assert.equal(result.text, 'lokal');
      assert.equal(result.fallback, true);
    } else {
      assert.deepEqual(events.map(e => e.final), [false, true, true]);
      assert.equal(result.text, 'Hallo Welt');
      assert.deepEqual(result.segments.map(s => s.speaker), ['A', 'B']);
      assert.deepEqual(frames.slice(0, 2).map(b => b.length), [3200, 3200]);
      assert.deepEqual(frames.slice(2).map(f => JSON.parse(f).type), ['ForceEndpoint', 'Terminate']);
    }
  }
}

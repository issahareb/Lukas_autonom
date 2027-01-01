// SPDX-License-Identifier: AGPL-3.0-only
// Node >=22.13, synthetic inputs only. No HTTP, paid models, microphone or real timers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { runInNewContext } from 'node:vm';

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
const live = read('../src/lib/ai/live-efficiency.ts');
const widget = read('../public/widget.js');
const load = source => import('data:text/javascript;base64,' +
  Buffer.from(stripTypeScriptTypes(source)).toString('base64'));

async function policy(source) {
  const { standbyConfig, TranscriptWindow, canRelease, pausedGraceMs } = await load(source);
  assert.deepEqual(standbyConfig(false, 'verified'), {});
  assert.deepEqual(standbyConfig(true, 'off'), {});
  assert.deepEqual(standbyConfig(true, 'verified'), { wake_policy: { type: 'speech' }, idle_timeout_s: 60 });
  assert.equal(pausedGraceMs, 300000);
  const state = { transport: 'webrtc', working: false, ended: false, queue: [], commentaryAcks: new Map() };
  assert.ok(canRelease(state, 100));
  for (const patch of [{ transport: 'sip' }, { working: true }, { queue: [{}] }, { ended: true },
    { activeWork: {} }, { closing: {} }, { challenge: { expires: 101 } }, { commentaryAcks: { size: 1 } }])
    assert.equal(canRelease({ ...state, ...patch }, 100), false);
  const history = new TranscriptWindow();
  assert.equal(history.seen('user', 1, 2, 'ja'), false);
  assert.equal(history.seen('user', 1, 2, 'ja'), true);
  assert.equal(history.seen('assistant', 1, 2, 'ja'), false);
  assert.equal(history.seen('user', 2, 3, 'ja'), false);
  assert.equal(history.seen('user', 1, 2, 'nein'), false);
  history.clear();
  assert.equal(history.seen('user', 1, 2, 'ja'), false);
}

test('standby eligibility, idle blockers and session-local replay', () => policy(live));
test('resuming or interrupting cancels idle cleanup even when its callback was already queued', async () => {
  const { PausedSession } = await load(live);
  const callbacks = [];
  const original = globalThis.setTimeout, clear = globalThis.clearTimeout;
  try {
    globalThis.setTimeout = (fn, delay) => {
      assert.equal(delay, 300000);
      callbacks.push(fn);
      return { unref() {} };
    };
    globalThis.clearTimeout = () => {};
    let count = 0, ready = false;
    const idle = new PausedSession();
    const pause = () => idle.pause(() => ready, () => count++);
    for (const type of ['session.resumed', 'session.input_transcript.delta', 'session.output_audio.delta',
      'session.delegation.created', 'session.output_transcript.delta']) {
      pause(); pause();
      idle.activity(type);
      callbacks.shift()();
      assert.equal(callbacks.length, 0);
    }
    pause(); callbacks.shift()();
    assert.equal(count, 0);
    ready = true; callbacks.shift()();
    assert.equal(count, 1);
  } finally { globalThis.setTimeout = original; globalThis.clearTimeout = clear; }
});

test('same audio only reuses text in same call and authorization scope', async () => {
  const { HintTranscripts } = await load(read('../src/lib/ai/hint-transcripts.ts'));
  const memo = new HintTranscripts();
  let requests = 0;
  const call = (auth, id, context, value) => memo.read(auth, id, context, 'audio/wav', Buffer.from(value),
    async () => String(++requests));
  assert.equal(await call('a', 1, 'x', 'sample'), '1');
  assert.equal(await call('a', 1, 'x', 'sample'), '1');
  assert.equal(await call('b', 1, 'x', 'sample'), '2');
  assert.equal(await call('a', 2, 'x', 'sample'), '3');
  assert.equal(await call('a', 1, 'y', 'sample'), '4');
  assert.equal(await call('a', 1, 'x', 'other'), '5');
  assert.equal(await call(undefined, 1, 'x', 'sample'), '6');
  assert.equal(await call(undefined, 1, 'x', 'sample'), '7');
});

test('widget caches complete audio only in the open instance', () => {
  const timers = [];
  const js = widget.slice(widget.indexOf('var speechCache ='), widget.indexOf('var audioQueue ='));
  const instance = () => runInNewContext(js + '\n({ speechCache, rememberSpeech, clearSpeechCache })', {
    window: { setTimeout(fn, delay) { assert.equal(delay, 60000); timers.push(fn); }, clearTimeout() {} },
  });
  const a = instance(), b = instance();
  const clip = { type: 'audio/mpeg', size: 128 };
  a.rememberSpeech('bad', { ...clip, size: 0 });
  a.rememberSpeech('large', { ...clip, size: 500000 });
  a.rememberSpeech('html', { ...clip, type: 'text/html' });
  assert.equal(a.speechCache.size, 0);
  a.rememberSpeech('test', clip);
  assert.equal(a.speechCache.get('test').blob, clip);
  assert.equal(b.speechCache.size, 0);
  timers.shift()();
  assert.equal(a.speechCache.size, 0);
  a.rememberSpeech('test', clip);
  a.clearSpeechCache();
  assert.equal(a.speechCache.size, 0);
});

test('reviewed delegation preserves primary on regressions or tier changes', async () => {
  const { preferred } = await load(read('../../../lib/lukas-core/src/model/reviewed-routing.ts'));
  const routes = ['one', 'two'].map(model => ({ provider: 'fake', profile: 'fast', model }));
  const record = { source: 'fake:one', target: 'fake:two', task: 'text', profile: 'fast',
    samples: 30, sourceSolved: 30, targetSolved: 30, sourceMicros: 200, targetMicros: 100,
    regressions: 0, measuredAt: 100 };
  const pick = (patch, tier = true) => preferred(routes, 'text', () => tier, JSON.stringify([{ ...record, ...patch }]), 100);
  assert.equal(pick({})[0], routes[1]);
  assert.equal(pick({ regressions: 1 }), routes);
  assert.equal(pick({ samples: 29 }), routes);
  assert.equal(pick({}, false), routes);
});

test('mutations must fail an assertion', async () => {
  for (const [before, after] of [
    ['browser && enabled', 'enabled'], ['enabled === "verified"', 'true'],
    ['!state.working', 'true'], ['!state.queue.length', 'true'],
    ['!state.commentaryAcks.size', 'true'], ['state.challenge.expires <= now', 'true'],
    ['[role, start, end, fragment]', '[start, end, fragment]'],
    ['if (this.keys.has(key)) return true', 'if (this.keys.has(key)) return false'],
  ]) {
    assert.ok(live.includes(before));
    await assert.rejects(policy(live.replace(before, after)), { code: 'ERR_ASSERTION' });
  }
});

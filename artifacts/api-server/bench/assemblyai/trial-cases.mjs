// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { reference, wav } from './fixture.mjs';

export async function trialCases({ initialize, reserve, limits }, synthesize) {
  const dir = mkdtempSync(join(tmpdir(), 'lukas-trial-'));
  const file = join(dir, 'ledger.sqlite');
  const env = { NODE_ENV: 'test', LUKAS_ASSEMBLYAI_SYNTHETIC: '1', ASSEMBLYAI_API_KEY: 'mock',
    LUKAS_ASSEMBLYAI_TRIAL: 'shared-50-free-only', LUKAS_ASSEMBLYAI_LEDGER: file };
  const local = () => Buffer.alloc(3200);
  const calls = [];
  const request = async (url, opts) => {
    calls.push({ url, opts });
    return new Response(wav(local()), { headers: { 'Content-Type': 'audio/wav' } });
  };
  try {
    assert.deepEqual(limits, { tts: 25000000, stream: 15000000, batch: 10000000 });
    assert.equal(reserve(env, 'tts', 1), null);
    initialize(file);
    assert.throws(() => initialize(file), { code: 'EEXIST' });
    for (const patch of [{ NODE_ENV: 'production' }, { LUKAS_ASSEMBLYAI_TRIAL: undefined },
      { LUKAS_ASSEMBLYAI_TRIAL: 'yes' }, { ASSEMBLYAI_API_KEY: '' }, { LUKAS_ASSEMBLYAI_SYNTHETIC: '0' }]) {
      const denied = { ...env, ...patch };
      for (const mode of ['stream', 'batch', 'tts']) assert.equal(reserve(denied, mode, 1), null);
      const result = await synthesize({ env: denied, request, local });
      assert.equal(result.provider, 'espeak-ng');
    }
    assert.equal(calls.length, 0);
    const db = new DatabaseSync(file);
    const used = mode => db.prepare('SELECT used FROM trial WHERE mode=?').get(mode).used;
    try {
      const result = await synthesize({ env, request, local, text: 'ignored', voice_id: 'ignored' });
      assert.equal(result.provider, 'assemblyai');
      assert.deepEqual(result.audio, wav(local()));
      assert.equal(calls.length, 1);
      const { url, opts } = calls[0];
      assert.equal(url, 'https://tts.eu.assemblyai.com/v1/speech');
      assert.equal(opts.redirect, 'error');
      assert.equal(opts.headers.Authorization, 'mock');
      const body = JSON.parse(opts.body);
      assert.equal(body.language, 'german');
      assert.equal(body.text, reference);
      assert.equal(body.voice_id, 'aai-montgomery');
      const price = [...reference].length * 15;
      assert.equal(used('tts'), price);
      for (const response of [new Response(null, { status: 429 }),
        new Response('invalid', { headers: { 'Content-Type': 'audio/wav' } })]) {
        let attempts = 0;
        const fallback = await synthesize({ env, local, request: async () => { attempts++; return response; } });
        assert.equal(attempts, 1);
        assert.equal(fallback.provider, 'espeak-ng');
        assert.equal(fallback.fallback, true);
      }
      assert.equal(used('tts'), price * 3);
      db.prepare("UPDATE trial SET used=? WHERE mode='tts'").run(limits.tts - price);
      assert.equal((await synthesize({ env, request, local })).provider, 'assemblyai');
      assert.equal((await synthesize({ env, request, local })).provider, 'espeak-ng');
      assert.equal(calls.length, 2);
      assert.equal(used('tts'), limits.tts);
      assert.ok(reserve(env, 'batch', 1001));
      assert.equal(used('batch'), 95);
      const hold = reserve(env, 'stream', 1000);
      assert.equal(used('stream'), 1267000);
      hold.settle(undefined);
      assert.equal(used('stream'), 1267000);
      hold.settle(12);
      const next = reserve(env, 'stream', 1000);
      hold.settle(12);
      assert.equal(used('stream'), 1268400);
      next.settle(1);
      assert.equal(used('stream'), 1517);
      assert.equal(used('batch'), 95);
      assert.equal(used('tts'), limits.tts);
    } finally { db.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

export const sourceOf = name => readFileSync(new URL(name, import.meta.url), 'utf8');

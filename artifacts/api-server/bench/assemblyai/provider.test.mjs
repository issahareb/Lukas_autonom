// SPDX-License-Identifier: AGPL-3.0-only
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adapter, gates, batch, failures, stream } from './cases.mjs';
import { wordErrorRate } from './compare.mjs';

const run = await adapter();
for (const scenario of [gates, batch, failures, stream]) test(scenario.name, () => scenario(run));
test('word errors', () => {
  assert.equal(wordErrorRate('Hallo, Welt!', 'hallo welt'), 0);
  assert.equal(wordErrorRate('eins zwei', 'eins drei'), 0.5);
  assert.equal(wordErrorRate('eins zwei', 'eins'), 0.5);
});

import * as trial from './credits.mjs';
import { synthesizeSynthetic } from './tts.mjs';
import { trialCases } from './trial-cases.mjs';
test('synthetic TTS, shared trial gate and durable category reservations',
  () => trialCases(trial, synthesizeSynthetic));

import { nonLiveScenario } from './nonlive.mjs';
test('one synthetic batch for text and labels, immutable speech reuse, no live route', async () => {
  let batchCalls = 0, speechCalls = 0;
  const scope = nonLiveScenario({
    transcribe: async mode => {
      assert.equal(mode, 'batch');
      batchCalls++;
      return { text: 'Hallo', segments: [{ speaker: 'A' }] };
    },
    synthesize: async () => { speechCalls++; return { audio: Buffer.from('wav') }; },
  });
  await assert.rejects(scope.run('live'));
  await assert.rejects(scope.run({ kind: 'recording', bytes: 'private' }));
  const [first, second] = await Promise.all([scope.run('recording'), scope.run('speaker-labels')]);
  first.segments[0].speaker = 'B';
  assert.equal(second.segments[0].speaker, 'A');
  assert.equal(second.reused, true);
  assert.equal(batchCalls, 1);
  (await scope.run('read-aloud')).audio.fill(0);
  assert.equal((await scope.run('read-aloud')).audio.toString(), 'wav');
  assert.equal(speechCalls, 1);
  scope.close();
  await assert.rejects(scope.run('read-aloud'));
});

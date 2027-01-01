// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { adapter, source, gates, batch, failures, stream } from './cases.mjs';

const original = await adapter();
for (const scenario of [gates, batch, failures, stream]) await scenario(original);
for (const [before, after, scenario] of [
  ["env.NODE_ENV === 'test'", 'true', gates],
  ["env.LUKAS_ASSEMBLYAI_SYNTHETIC === '1'", 'true', gates],
  ["mode !== 'offline'", 'true', gates],
  ["redirect: 'error'", "redirect: 'follow'", batch],
  ['speaker_labels: true', 'speaker_labels: false', batch],
  ['attempt < 30', 'attempt < 31', failures],
  ['Boolean(hold)', 'false', failures],
  ['if (turns.has(order)) return;', '', stream],
  ['reset: true', 'reset: false', stream],
  ['followRedirects: false', 'followRedirects: true', stream],
]) {
  const changed = source.replace(before, after);
  assert.notEqual(changed, source, 'Stale mutation: ' + before);
  const mutant = await adapter(changed);
  await assert.rejects(scenario(mutant), { code: 'ERR_ASSERTION' }, 'Survived: ' + before);
}

import { sourceOf, trialCases } from './trial-cases.mjs';
import * as trial from './credits.mjs';
import { synthesizeSynthetic } from './tts.mjs';

await trialCases(trial, synthesizeSynthetic);
const dataUrl = code => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
for (const [file, before, after] of [
  ['credits', "env.LUKAS_ASSEMBLYAI_TRIAL !== 'shared-50-free-only'", 'false'],
  ['credits', 'units * 15', 'units * 14'],
  ['credits', 'used+? BETWEEN 0 AND ?', 'used+? BETWEEN 0 AND ?+10000'],
  ['credits', 'if (closed ||', 'if (false ||'],
  ['credits', 'Math.ceil(units / 1000)', 'Math.floor(units / 1000)'],
  ['tts', "redirect: 'error'", "redirect: 'follow'"],
  ['tts', 'text: reference', "text: 'unexpected'"],
  ['tts', 'size <= 44', 'size <= 4000000'],
]) {
  const mutate = name => {
    const code = sourceOf('./' + name + '.mjs');
    if (name !== file) return code;
    assert.ok(code.includes(before));
    return code.replace(before, after);
  };
  const ledger = dataUrl(mutate('credits').replace('./guards.mjs', new URL('./guards.mjs', import.meta.url).href));
  const speech = dataUrl(mutate('tts').replace('./credits.mjs', ledger)
    .replace('./fixture.mjs', new URL('./fixture.mjs', import.meta.url).href));
  const mutated = await import(speech);
  await assert.rejects(trialCases(await import(ledger), mutated.synthesizeSynthetic),
    { code: 'ERR_ASSERTION' }, 'Survived: ' + before);
}

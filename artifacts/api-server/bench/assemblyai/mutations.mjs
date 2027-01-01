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
  ['Boolean(enabled)', 'false', failures],
  ['if (turns.has(order)) return;', '', stream],
  ['reset: true', 'reset: false', stream],
  ['followRedirects: false', 'followRedirects: true', stream],
]) {
  const changed = source.replace(before, after);
  assert.notEqual(changed, source, 'Stale mutation: ' + before);
  const mutant = await adapter(changed);
  await assert.rejects(scenario(mutant), { code: 'ERR_ASSERTION' }, 'Survived: ' + before);
}

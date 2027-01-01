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

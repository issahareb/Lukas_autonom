// SPDX-License-Identifier: AGPL-3.0-only
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as guards from './guards.mjs';

function storage({ requireLedger, limits }) {
  const file = '/data/assemblyai/trial.sqlite';
  const base = { uid: process.getuid(), gid: process.getgid(), nlink: 1 };
  const dir = { ...base, mode: 0o700, isDirectory: () => true };
  const db = { ...base, mode: 0o600, isFile: () => true };
  const fs = (entry, parent = dir) => ({
    stat(path) {
      if (path === '/data/assemblyai') return parent;
      if (path === file && entry) return entry;
      throw Object.assign(Error(), { code: 'ENOENT' });
    },
    access() {},
  });
  requireLedger(file, true, fs(null));
  requireLedger(file, false, fs(db));
  assert.throws(() => requireLedger(file, true, fs(db)));
  for (const entry of [null, { ...db, uid: db.uid + 1 }, { ...db, gid: db.gid + 1 },
    { ...db, nlink: 2 }, { ...db, isFile: () => false }, { ...db, mode: 0o644 }])
    assert.throws(() => requireLedger(file, false, fs(entry)));
  for (const entry of [{ ...dir, uid: dir.uid + 1 }, { ...dir, mode: 0o755 },
    { ...dir, isDirectory: () => false }])
    assert.throws(() => requireLedger(file, false, fs(db, entry)));
  assert.throws(() => requireLedger(file, false, { ...fs(db), access() { throw Error(); } }));
  limits('200000 100000', '2147483648');
  for (const pair of [['max 100000','2000000000'],['200001 100000','2000000000'],
    ['100000 100000','max'],['100000 100000','2147483649'],['0 0','0']])
    assert.throws(() => limits(...pair));
}

test('ledger permissions and resource ceilings', () => storage(guards));
test('mutants cannot weaken permissions or enlarge resource limits', async () => {
  const source = readFileSync(new URL('./guards.mjs', import.meta.url), 'utf8');
  for (const [before, after] of [
    ['stat.uid === uid', 'true'], ['stat.gid === gid', 'true'], ['stat.nlink === 1', 'true'],
    ['stat.isFile()', 'true'], ['stat.isDirectory()', 'true'], ['requireThat(!exists', 'requireThat(true'],
    ['2 * Number(match[2])', '3 * Number(match[2])'], ['2147483648', '4294967296'],
  ]) {
    assert.ok(source.includes(before));
    const mutant = await import('data:text/javascript;base64,' + Buffer.from(source.replace(before, after)).toString('base64'));
    assert.throws(() => storage(mutant), { code: 'ERR_ASSERTION' });
  }
});

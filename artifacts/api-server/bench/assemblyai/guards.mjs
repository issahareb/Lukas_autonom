// SPDX-License-Identifier: AGPL-3.0-only
import { accessSync, constants, lstatSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';

export class Blocked extends Error {}
const requireThat = (ok, message, code) => {
  if (!ok) throw Object.assign(new Blocked(message), code ? { code } : {});
};

export function limits(cpu, memory) {
  const match = /^(\d+)\s+(\d+)$/.exec(cpu.trim());
  requireThat(match && Number(match[1]) > 0 && Number(match[2]) > 0 &&
    Number(match[1]) <= 2 * Number(match[2]), 'Set a hard CPU limit of at most 2 vCPU.');
  requireThat(/^\d+$/.test(memory.trim()) && Number(memory) > 0 &&
    Number(memory) <= 2147483648, 'Set a hard memory limit of at most 2 GiB.');
}

export function requireLimits() {
  let cpu, memory;
  try {
    cpu = readFileSync('/sys/fs/cgroup/cpu.max', 'utf8');
    memory = readFileSync('/sys/fs/cgroup/memory.max', 'utf8');
  } catch { throw new Blocked('Cannot confirm cgroup v2 CPU and memory limits.'); }
  limits(cpu, memory);
}

export const fileSystem = { stat: lstatSync, access: accessSync };
export function requireLedger(file, creating = false, fs = fileSystem) {
  const dir = dirname(file);
  const uid = process.getuid(), gid = process.getgid();
  function inspect(path, directory) {
    const stat = fs.stat(path);
    requireThat(directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1,
      'Expected a private directory or regular ledger file without links.');
    requireThat(stat.uid === uid && stat.gid === gid, 'Unexpected ledger owner or group.');
    requireThat((stat.mode & 0o7777) === (directory ? 0o700 : 0o600),
      'Ledger directory must be 0700 and files 0600.');
    fs.access(path, constants.R_OK | constants.W_OK | (directory ? constants.X_OK : 0));
  }
  try {
    inspect(dir, true);
    for (const suffix of ['', '-wal', '-shm', '-journal']) {
      let exists = true;
      try { fs.stat(file + suffix); } catch (e) {
        if (e.code !== 'ENOENT') throw e;
        exists = false;
      }
      if (creating) requireThat(!exists, 'Existing ledger or journal. Refusing reinitialization.', 'EEXIST');
      else if (exists || !suffix) inspect(file + suffix, false);
    }
  } catch (e) {
    if (e instanceof Blocked) throw e;
    throw new Blocked('Missing ledger or insufficient access to the private accounting volume.');
  }
}

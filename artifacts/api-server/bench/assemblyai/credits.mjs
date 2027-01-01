// SPDX-License-Identifier: AGPL-3.0-only
import { requireLedger } from './guards.mjs';
import { DatabaseSync } from 'node:sqlite';
import { openSync, closeSync, statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';

// One non-renewing trial. All amounts are integer microdollars.
export const limits = Object.freeze({ tts: 25000000, stream: 15000000, batch: 10000000 });
const maxSeconds = 10860;
const liveCost = seconds => Math.ceil(Math.ceil(seconds) * 420000 / 3600);

export function initialize(file) {
  if (!file || !isAbsolute(file)) throw new Error('Persistent absolute path required');
  requireLedger(file, true);
  closeSync(openSync(file, 'wx', 0o600));
  requireLedger(file);
  const db = new DatabaseSync(file);
  try {
    db.exec('BEGIN IMMEDIATE; CREATE TABLE trial (mode TEXT PRIMARY KEY, used INTEGER NOT NULL CHECK(used >= 0)) STRICT');
    for (const mode of Object.keys(limits)) db.prepare('INSERT INTO trial VALUES (?, 0)').run(mode);
    db.exec('COMMIT');
  } finally { db.close(); }
}

function adjust(file, mode, delta) {
  if (!file || !isAbsolute(file) || !statSync(file).isFile()) return false;
  requireLedger(file);
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA busy_timeout=2000; PRAGMA synchronous=FULL');
    return db.prepare('UPDATE trial SET used=used+? WHERE mode=? AND used+? BETWEEN 0 AND ?')
      .run(delta, mode, delta, limits[mode]).changes === 1;
  } finally { db.close(); }
}

// A missing, locked or corrupt ledger never authorizes egress. No automatic reset.
export function reserve(env, mode, units) {
  if (env.NODE_ENV !== 'test' || env.LUKAS_ASSEMBLYAI_SYNTHETIC !== '1' ||
      env.LUKAS_ASSEMBLYAI_TRIAL !== 'shared-50-free-only' || !env.ASSEMBLYAI_API_KEY?.trim() ||
      !Object.hasOwn(limits, mode) || !Number.isSafeInteger(units) || units < 1) return null;
  const file = env.LUKAS_ASSEMBLYAI_LEDGER;
  const amount = mode === 'tts' ? units * 15 : mode === 'batch'
    ? Math.ceil(Math.ceil(units / 1000) * 170000 / 3600) : liveCost(maxSeconds);
  if (!Number.isSafeInteger(amount) || amount > limits[mode]) return null;
  try {
    if (!adjust(file, mode, amount)) return null;
  } catch { return null; }

  let closed = false;
  return {
    settle(seconds) {
      if (closed || mode !== 'stream' || !Number.isFinite(seconds) || seconds <= 0 || seconds > maxSeconds) return;
      closed = true;
      // Only a successful Termination event can release the unused reservation.
      try { adjust(file, mode, liveCost(seconds) - amount); } catch { /* retain full hold */ }
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env;
  if (process.argv[2] !== 'init' || env.NODE_ENV !== 'test' ||
      env.LUKAS_ASSEMBLYAI_TRIAL !== 'shared-50-free-only' || env.LUKAS_ASSEMBLYAI_SYNTHETIC === '1')
    throw new Error('Initialize only a confirmed trial with remote use disabled');
  initialize(env.LUKAS_ASSEMBLYAI_LEDGER);
}

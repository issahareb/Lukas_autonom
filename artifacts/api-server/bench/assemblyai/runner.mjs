// SPDX-License-Identifier: AGPL-3.0-only
import { accessSync, constants, lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { Blocked, requireLedger, requireLimits } from './guards.mjs';
import { spawnSync } from 'node:child_process';

const mount = '/data/assemblyai';
const ledger = mount + '/trial.sqlite';
const model = '/opt/models/ggml-base.bin';

function once() {
  const env = process.env;
  const mode = env.LUKAS_SPEECH_JOB || 'disabled';
  if (mode === 'disabled') {
    console.log('No speech job selected. Exiting.');
    return;
  }
  if (process.getuid() !== 1000 || process.getgid() !== 1000 || env.NODE_ENV !== 'test' || env.WHISPER_MODEL !== model ||
      env.LUKAS_ASSEMBLYAI_LEDGER !== ledger || process.argv.length !== 2) throw Error();
  process.umask(0o077);
  requireLimits();
  const local = {
    PATH: '/usr/local/bin:/usr/bin:/bin', TMPDIR: '/tmp/speech', NODE_ENV: 'test',
    WHISPER_MODEL: model, LUKAS_ASSEMBLYAI_SYNTHETIC: '0',
  };
  const jobs = new Map([
    ['offline', ['compare.mjs', 'offline']],
    ['tests', ['--test', 'provider.test.mjs', 'guards.test.mjs']],
    ['mutations', ['mutations.mjs']],
  ]);
  if (jobs.has(mode)) {
    if (env.LUKAS_ASSEMBLYAI_SYNTHETIC !== '0') throw Error();
    // Never inherit credentials, production URLs or Node preload options in a child.
    const child = spawnSync(process.execPath, jobs.get(mode), { env: local, stdio: 'inherit' });
    process.exitCode = child.status ?? 1;
    return;
  }
  if (!['init', 'batch', 'speaker-labels', 'read-aloud'].includes(mode) ||
      env.LUKAS_ASSEMBLYAI_TRIAL !== 'shared-50-free-only' ||
      !readFileSync('/proc/self/mountinfo', 'utf8').split('\n').some(row => row.split(' ')[4] === mount) ||
      !lstatSync(mount).isDirectory()) throw Error();
  requireLedger(ledger, mode === 'init');
  if (mode === 'init') {
    if (env.LUKAS_ASSEMBLYAI_SYNTHETIC !== '0') throw Error();
    const child = spawnSync(process.execPath, ['credits.mjs', 'init'], { stdio: 'inherit',
      env: { ...local, LUKAS_ASSEMBLYAI_LEDGER: ledger, LUKAS_ASSEMBLYAI_TRIAL: env.LUKAS_ASSEMBLYAI_TRIAL } });
    process.exitCode = child.status ?? 1;
    return;
  }
  const ticket = env.LUKAS_SPEECH_RUN_ID;
  if (!ticket || !/^[a-z0-9-]{12,64}$/.test(ticket) || env.LUKAS_ASSEMBLYAI_SYNTHETIC !== '1' ||
      !env.ASSEMBLYAI_API_KEY?.trim() || !lstatSync(ledger).isFile()) throw Error();
  accessSync(ledger, constants.R_OK | constants.W_OK);
  // Burn the operator's single-use ID before dispatch, including on ambiguous failure.
  writeFileSync(mount + '/run-' + ticket, mode, { flag: 'wx', mode: 0o600, flush: true });
  return runRemote(mode);
}

async function runRemote(mode) {
  const { nonLiveScenario } = await import('./nonlive.mjs');
  const scope = nonLiveScenario();
  try {
    const result = await scope.run(mode === 'batch' ? 'recording' : mode);
    const { provider, elapsedMs, estimatedUsd, fallback } = result;
    console.log(JSON.stringify({ mode, provider, elapsedMs, estimatedUsd, fallback,
      audioBytes: result.audio?.length, segments: result.segments?.length }));
    if (provider !== 'assemblyai') process.exitCode = 1;
  } finally { scope.close(); }
}

try { await once(); }
catch (error) {
  console.error(error instanceof Blocked ? error.message :'Speech job blocked or failed. Check mode, trial gates, mount permissions and unused run ID.');
  process.exitCode = 1;
}

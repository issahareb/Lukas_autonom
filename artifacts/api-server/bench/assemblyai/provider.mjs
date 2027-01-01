// SPDX-License-Identifier: AGPL-3.0-only
import { reserve } from './credits.mjs';
import WebSocket from 'ws';
import { setTimeout as sleep } from 'node:timers/promises';
import { fixture, wav, whisper } from './fixture.mjs';

const api = 'https://api.eu.assemblyai.com/v2';
const socket = 'wss://streaming.eu.assemblyai.com/v3/ws?speech_model=assemblyai-stt-3-7-realtime&sample_rate=16000&encoding=pcm_s16le&speaker_labels=true';

function segment(speaker, text) {
  return { speaker: typeof speaker === 'string' ? speaker : null, text: text.trim() };
}

async function recorded(pcm, key, request, pause) {
  const signal = AbortSignal.timeout(60000);
  async function call(path, body) {
    const response = await request(api + path, {
      method: body ? 'POST' : 'GET', redirect: 'error', signal,
      headers: { Authorization: key, 'Content-Type': Buffer.isBuffer(body) ? 'application/octet-stream' : 'application/json' },
      body,
    });
    if (!response.ok) throw new Error('Transcription service unavailable');
    return response.json();
  }
  const { upload_url } = await call('/upload', wav(pcm));
  if (typeof upload_url !== 'string' || !upload_url.startsWith('https://')) throw new Error('Invalid upload');
  const { id } = await call('/transcript', JSON.stringify({
    audio_url: upload_url, speech_models: ['universal-2'], language_code: 'de', speaker_labels: true,
  }));
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error('Invalid job');
  for (let attempt = 0; attempt < 30; attempt++) {
    await pause(1500, undefined, { signal });
    const job = await call('/transcript/' + id);
    if (job.status === 'completed' && job.text?.trim()) {
      return { text: job.text.trim(), segments: (job.utterances ?? []).map(u => ({
        ...segment(u.speaker, u.text), startMs: u.start, endMs: u.end,
      })) };
    }
    if (!['processing', 'queued'].includes(job.status)) throw new Error('Invalid transcript');
  }
  throw new Error('Polling exhausted');
}

function streaming(pcm, key, Socket, pause, onTurn) {
  return new Promise((resolve, reject) => {
    const ws = new Socket(socket, {
      headers: { Authorization: key }, handshakeTimeout: 5000, followRedirects: false, maxPayload: 262144,
    });
    const turns = new Map();
    const pending = new Set();
    let started = false, ending = false, done = false;
    const timeout = setTimeout(fail, pcm.length / 32 + 12000);
    function fail() {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      ws.terminate();
      reject(new Error('Stream interrupted'));
    }
    async function pump() {
      for (let offset = 0; offset < pcm.length; offset += 3200) {
        if (done) return;
        if (ws.bufferedAmount > 64000) return fail();
        ws.send(pcm.subarray(offset, offset + 3200));
        await pause(100);
      }
      if (done) return;
      ws.send(JSON.stringify({ type: 'ForceEndpoint' }));
      ending = true;
      ws.send(JSON.stringify({ type: 'Terminate' }));
    }
    ws.on('error', fail);
    ws.on('close', fail);
    ws.on('message', raw => {
      if (done) return;
      try {
        const event = JSON.parse(raw.toString());
        if (event.type === 'Begin' && !started) {
          started = true;
          void pump().catch(fail);
        } else if (event.type === 'Turn' && started) {
          const order = event.turn_order;
          if (!Number.isSafeInteger(order) || order < 0 || typeof event.end_of_turn !== 'boolean') return fail();
          if (turns.has(order)) return;
          const part = segment(event.speaker_label, event.transcript);
          if (event.end_of_turn) {
            pending.delete(order);
            if (part.text) turns.set(order, part);
          } else if (part.text) pending.add(order);
          if (part.text) onTurn({ ...part, order, final: event.end_of_turn });
        } else if (event.type === 'Termination') {
          if (!ending || pending.size || !turns.size) return fail();
          const segments = [...turns].sort(([a], [b]) => a - b).map(([, part]) => part);
          done = true;
          clearTimeout(timeout);
          ws.close();
          resolve({ sessionSeconds: event.session_duration_seconds, text: segments.map(s => s.text).join(' '), segments });
        } else if (event.type === 'Error' || event.error) fail();
      } catch { fail(); }
    });
  });
}

// No file, URL, text, provenance flag or audio input. Only this process synthesizes speech.
export async function transcribeSynthetic(mode, onTurn = () => {}, {
  env = process.env, request = fetch, Socket = WebSocket, pause = sleep, local = whisper,
} = {}) {
  if (!['offline', 'batch', 'stream'].includes(mode)) throw new Error('Invalid mode');
  const pcm = fixture();
  const start = performance.now();
  const key = env.ASSEMBLYAI_API_KEY?.trim();
  const enabled = mode !== 'offline' && env.NODE_ENV === 'test' &&
    env.LUKAS_ASSEMBLYAI_SYNTHETIC === '1' && key;
  const report = (provider, result, fallback) => ({
    ...result, provider, fallback, audioMs: pcm.length / 32, elapsedMs: performance.now() - start,
  });
  const hold = enabled && reserve(env, mode, pcm.length / 32);
  if (hold) {
    try {
      let firstTextMs = null;
      const result = mode === 'stream'
        ? await streaming(pcm, key, Socket, pause, turn => {
            firstTextMs ??= performance.now() - start;
            onTurn(turn);
          })
        : await recorded(pcm, key, request, pause);
      hold.settle(result.sessionSeconds);
      return report('assemblyai', { ...result, firstTextMs }, false);
    } catch {
      // Never replay a possibly billed job. Replace provisional turns with one local result.
      if (mode === 'stream') onTurn({ reset: true });
    }
  }
  return report('whisper-cli', await local(pcm, env.WHISPER_MODEL), Boolean(hold));
}

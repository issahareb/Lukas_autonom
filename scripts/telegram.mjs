// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// One private owner per Personal instance. No inbound port or webhook.
import { DatabaseSync } from 'node:sqlite';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const positive = n => Number.isSafeInteger(n) && n > 0;
const cap = 20_000_000;
function check(condition) {
  if (!condition) throw Error('Invalid configuration, update or response');
}

export function config(env) {
  const { TELEGRAM_TOKEN: token, LUKAS_API_TOKEN: key, TELEGRAM_OWNER: owner,
    LUKAS_CONVERSATION: chat, LUKAS_PORT: port = '8080' } = env;
  check(/^\d+:[A-Za-z0-9_-]{20,}$/.test(token) && key?.trim() &&
    [owner, chat, port].every(n => /^[1-9]\d*$/.test(n) && positive(Number(n))) &&
    Number(chat) <= 2147483647 && Number(port) <= 65535);
  return { token, key, owner: Number(owner), chat, base: 'http://127.0.0.1:' + port + '/api',
    media: env.TELEGRAM_MEDIA === '1', model: env.WHISPER_MODEL };
}

export function ledger(file) {
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE IF NOT EXISTS seen (bot TEXT, id INTEGER, ts INTEGER, PRIMARY KEY(bot,id))');
  db.exec("DELETE FROM seen WHERE ts < unixepoch()-86400");
  const insert = db.prepare('INSERT OR IGNORE INTO seen VALUES (?, ?, unixepoch())');
  return { claim: (bot, id) => insert.run(bot, id).changes === 1, close: () => db.close() };
}

async function limited(response, limit) {
  check(response.ok && Number(response.headers.get('content-length') ?? 0) <= limit);
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    check(size <= limit);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function answer(stream) {
  let final = '', done = false;
  for (const line of stream.split(/\r?\n/)) {
    if (!line.startsWith('data:')) continue;
    const event = JSON.parse(line.slice(5));
    check(!done && !event.error);
    if (event.neustart) final = '';
    if (typeof event.content === 'string') final = event.content;
    done = event.done === true;
  }
  check(done && final.trim());
  return final;
}

export async function transcript(bytes, model, execute = promisify(execFile)) {
  check(model && bytes.subarray(0, 4).toString() === 'OggS');
  const dir = await mkdtemp(join(tmpdir(), 'lukas-voice-'));
  const opts = { cwd: dir, timeout: 120000, env: { PATH: process.env.PATH } };
  try {
    await writeFile(join(dir,'in.ogg'), bytes, { mode: 0o600 });
    await execute('ffmpeg', ['-nostdin','-v','error','-f','ogg','-i','in.ogg','-t','121',
      '-ac','1','-ar','16000','-c:a','pcm_s16le','out.wav'], opts);
    await execute('whisper-cli', ['-m',model,'-l','auto','-f','out.wav','-otxt','-of','out'], opts);
    const text = (await readFile(join(dir,'out.txt'),'utf8')).trim();
    check(text && text.length <= 3800);
    return text;
  } finally { await rm(dir, { recursive:true, force:true }); }
}

export function bridge(c, state, request = fetch, transcribe = transcript) {
  const bot = c.token.split(':')[0];
  const send = async (url, opts, ms = 45000, limit = 1048576) =>
    limited(await request(url, { ...opts, redirect:'error', signal:AbortSignal.timeout(ms) }), limit);
  const json = body => ({ method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(body) });
  async function telegram(method, body) {
    const data = JSON.parse(await send('https://api.telegram.org/bot' + c.token + '/' + method, json(body)));
    check(data.ok === true);
    return data.result;
  }
  async function reply(text) {
    while (text) {
      let end = Math.min(4000, text.length);
      if (/[\uD800-\uDBFF]/.test(text[end-1])) end--;
      check(end);
      await telegram('sendMessage', { chat_id:c.owner, text:text.slice(0,end),
        protect_content:true, link_preview_options:{is_disabled:true} });
      text = text.slice(end);
    }
  }
  async function local(path, opts) {
    opts.headers = { ...opts.headers, authorization:'Bearer ' + c.key };
    return send(c.base + path, opts, 600000, 8388608);
  }
  async function run(m) {
    if (m.text === '/start') return 'L.U.K.A.S. · Private chat. Review approvals in the dashboard.';
    if (m.media_group_id) return 'Send one file at a time.';
    const photo = m.photo?.at(-1);
    const file = photo || m.video || m.voice;
    let content = m.text?.trim();
    const attachmentIds = [];
    if (file) {
      if (!c.media) return 'Media disabled.';
      if (m.voice && !c.model) return 'Voice transcription disabled.';
      if (m.voice && !(m.voice.duration > 0 && m.voice.duration <= 120)) return 'Voice limit: 120 s.';
      if (m.video && m.video.mime_type !== 'video/mp4') return 'MP4 only.';
      if (!positive(file.file_size) || file.file_size > cap) return 'File limit: 20 MB.';
      const info = await telegram('getFile', {file_id:file.file_id});
      check(/^[\w-]+\/[\w-]+\.[\w]+$/.test(info.file_path) && !(info.file_size > cap));
      const bytes = await send('https://api.telegram.org/file/bot' + c.token + '/' + info.file_path, {}, 60000, cap);
      check(bytes.length === file.file_size);
      // A mistranscription must never silently become an owner instruction.
      if (m.voice) return 'Draft · check and resend as text:\n' + await transcribe(bytes, c.model);
      const form = new FormData();
      form.append('files', new Blob([bytes], {type: photo ? 'image/jpeg' : 'video/mp4'}), photo ? 'photo.jpg' : 'video.mp4');
      const rows = JSON.parse(await local('/attachments/' + c.chat, {method:'POST',body:form}));
      check(rows.length === 1 && positive(rows[0].id));
      attachmentIds.push(rows[0].id);
      content = m.caption?.trim() || 'Describe this attachment.';
    }
    if (!content) return 'Send text or a supported attachment.';
    const stream = await local('/anthropic/conversations/' + c.chat + '/messages', json({content,attachmentIds}));
    return answer(stream.toString());
  }
  async function handle(update, now = Math.floor(Date.now()/1000)) {
    const m = update.message;
    if (!positive(update.update_id) || m?.chat?.type !== 'private' || m.chat.id !== c.owner ||
      m.from?.id !== c.owner || m.from.is_bot !== false || m.forward_origin || m.via_bot ||
      !positive(m.date) || m.date < Math.max(c.started ?? 0, now-300) || m.date > now+30 ||
      !state.claim(bot, update.update_id)) return;
    let result;
    try { result = await run(m); }
    catch { result = 'Request interrupted. Check the dashboard before retrying.'; }
    await reply(result);
  }
  async function poll(offset) {
    const updates = await telegram('getUpdates', {offset, limit:10, timeout:25, allowed_updates:['message']});
    for (const update of updates) {
      check(positive(update.update_id));
      await handle(update);
      offset = update.update_id + 1;
    }
    return offset;
  }
  async function createChat() {
    const row = JSON.parse(await local('/anthropic/conversations', json({title:'Telegram · ' + bot})));
    check(positive(row.id));
    return row.id;
  }
  return {handle, poll, createChat};
}

async function main() {
  process.umask(0o077);
  if (process.argv[2] === '--init') {
    const c = config({...process.env, LUKAS_CONVERSATION:'1'});
    console.log('LUKAS_CONVERSATION=' + await bridge(c).createChat());
    return;
  }
  check(process.argv.length === 2);
  const c = config(process.env);
  c.started = Math.floor(Date.now()/1000) + 1;
  const service = bridge(c, ledger('telegram-' + c.token.split(':')[0] + '.sqlite'));
  let offset;
  for (;;) {
    try { offset = await service.poll(offset); }
    catch { console.error('Telegram polling or delivery failed. Check bot configuration and dashboard.'); await sleep(5000); }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch(() => { console.error('Check Telegram settings and writable state directory.'); process.exitCode = 1; });

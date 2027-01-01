// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtempSync, rmSync, writeFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPairSync, sign, createHmac } from 'node:crypto';
import { createRequire } from 'node:module';
import express from 'express';
const dir = mkdtempSync(join(tmpdir(), 'lukas-telnyx-'));
const oldFetch = globalThis.fetch;
let server;
try {
  const out = join(dir, 'telnyx.mjs');
  await build({ entryPoints: ['src/lib/telnyx.ts'], outfile: out, bundle: true, platform: 'node', format: 'esm' });
  const t = await import(out);
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  Object.assign(process.env, { TELNYX_API_KEY: 'test-only', TELNYX_PUBLIC_KEY: publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64'), TELNYX_NUMMER: '+49201123456', TELNYX_APP_ID: 'test-app', OPENAI_PROJECT_ID: 'proj_test', OPENAI_WEBHOOK_SECRET: 'whsec_' + Buffer.from('local-webhook-regression-secret').toString('base64'), LUKAS_TELEFON_ANBIETER: 'telnyx' });
  const body = Buffer.from('From=%2B4915112345678&To=%2B49201123456&ConnectionId=test-app');
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signed = (bytes, time = timestamp) => sign(null, Buffer.concat([Buffer.from(time + '|'), bytes]), privateKey).toString('base64');
  assert.equal(t.telnyxSignatur(body, timestamp, signed(body)), true);
  assert.equal(t.telnyxSignatur(Buffer.from(body + 'x'), timestamp, signed(body)), false);
  const expired = String(Number(timestamp) - 301);
  assert.equal(t.telnyxSignatur(body, expired, signed(body, expired)), false);
  assert.equal(t.telnyxSignatur(body, timestamp, ''), false);
  const token = t.telefonKontext('+4915112345678', 'ausgehend', 'Termin & Rückruf');
  assert.equal(t.pruefeTelefonKontext(token).anlass, 'Termin & Rückruf');
  assert.equal(t.pruefeTelefonKontext('x' + token), null);
  const now = Date.now;
  Date.now = () => now() + 181000;
  assert.equal(t.pruefeTelefonKontext(token), null);
  Date.now = now;
  assert.throws(() => t.telnyxXml('"/><Say>bad', 'eingehend'));
  assert.match(t.telnyxXml('', 'eingehend'), /transport=tls;secure=srtp\?X-Lukas-Context=/);
  assert.doesNotMatch(t.telnyxXml('', 'eingehend'), /audioUrl=/, 'incoming callers retain normal ringback until the SIP leg answers');
  for (const region of ['US','Europe','Canada','Australia','Middle East']) {
    process.env.TELNYX_SIP_REGION = region;
    assert.ok(t.telnyxXml('', 'eingehend').includes('<Sip sipRegion="' + region + '">'));
  }
  process.env.TELNYX_SIP_REGION = 'Europe"><Bad />';
  assert.throws(()=>t.telnyxXml('', 'eingehend'), /SIP-Region/);
  delete process.env.TELNYX_SIP_REGION;
  process.env.LUKAS_PUBLIC_URL = 'https://lukas.example.test';
  let calls = [], numberStatus = 'requirement-info-pending';
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify({ data: options.method === 'GET' ? [{ phone_number: process.env.TELNYX_NUMMER, connection_id: 'test-app', status: numberStatus }] : { sid: 'call-test' } }), { status: 200 });
  };
  await assert.rejects(t.telnyxWaehle('+4915112345678', 'Test'), /noch nicht freigeschaltet/);
  assert.equal(calls.filter(c => c.options.method === 'POST').length, 0);
  numberStatus = 'active'; await t.telnyxWaehle('+4915112345678', 'Test');
  const dial = calls.find(c => c.options.method === 'POST');
  assert.equal(dial.url, 'https://api.telnyx.com/v2/texml/calls/test-app');
  const payload = JSON.parse(dial.options.body);
  assert.match(payload.Texml, /<Sip sipRegion="Europe">sip:[^<]+;transport=tls;secure=srtp\?X-Lukas-Context=/, "outbound bridge requires TLS signaling and SRTP audio");
  const ringbackUrl = payload.Texml.match(/audioUrl="([^"]+)"/)[1];
  assert.equal(ringbackUrl, 'https://lukas.example.test/audio/telnyx-ringback-silence.wav');
  assert.equal(payload.From, process.env.TELNYX_NUMMER); assert.equal(payload.To, '+4915112345678');
  const context = t.pruefeTelefonKontext(payload.Texml.match(/X-Lukas-Context=([^<]+)/)[1]);
  assert.equal(context.nummer, payload.To); assert.equal(context.richtung, 'ausgehend');
  assert.match((await t.telnyxStand()).hinweis, /noch nicht geprüft/);
  const setupCalls = [];
  globalThis.fetch = async (url, options) => {
    setupCalls.push({ url, ...options });
    if (url.includes('/phone_numbers')) return new Response(JSON.stringify({ data: [{ phone_number: process.env.TELNYX_NUMMER, connection_id: 'test-app', status: 'active' }] }));
    if (options.method === 'GET') return new Response(JSON.stringify({ data: { status_callback: null } }));
    if (options.method === 'PATCH') return new Response(JSON.stringify({ data: {} }));
    return new Response(JSON.stringify({ call_sid: 'v3:root-call', status: 'queued' }));
  };
  assert.equal(await t.telnyxWaehle('+4915112345678', 'Status-Test', '00000000-0000-4000-8000-000000000000'), 'v3:root-call');
  assert.deepEqual(JSON.parse(setupCalls.find(c => c.method === 'PATCH').body), { status_callback: 'https://lukas.example.test/api/telefon/telnyx/status', status_callback_method: 'post' });
  const tracked = JSON.parse(setupCalls.find(c => c.method === 'POST').body);
  assert.match(tracked.Texml, /statusCallbackEvent="initiated ringing answered completed"/);
  assert.match(tracked.Texml, /statusCallback="https:\/\/lukas.example.test\/api\/telefon\/telnyx\/status\?anruf=00000000-0000-4000-8000-000000000000"/);
  assert.equal(t.pruefeTelefonKontext(tracked.Texml.match(/X-Lukas-Context=([^<]+)/)[1]).id, '00000000-0000-4000-8000-000000000000');
  assert.match(tracked.Texml, /record="do-not-record"/);
  const recordingXml = t.telnyxXml('+4915112345678', 'ausgehend', 'Test', '00000000-0000-4000-8000-000000000000', true);
  assert.match(recordingXml, /record="record-from-answer-dual"/);
  assert.match(recordingXml, /audioUrl="https:\/\/lukas.example.test\/audio\/telnyx-ringback-silence.wav"/);
  assert.match(recordingXml, /recordingStatusCallback="https:\/\/lukas.example.test\/api\/telefon\/telnyx\/aufnahme\?anruf=/);
  assert.doesNotMatch(recordingXml, /<Say|<Play|<Record/);
  assert.throws(() => t.telnyxXml('+4915112345678', 'eingehend', '', undefined, true));
  let providerErrorCode = '10010';
  globalThis.fetch = async () => new Response(JSON.stringify({
    errors: [{ code: providerErrorCode, detail: 'secret-provider-detail', title: 'secret-provider-title' }],
  }), { status: 403 });
  await assert.rejects(t.telnyxAnfrage('/texml/calls/secret-app-id', {}), error => {
    assert.match(error.message, /Telnyx 403/);
    assert.match(error.message, /Anrufaufbau/);
    assert.match(error.message, /Code 10010/);
    assert.match(error.message, /Berechtigung/);
    assert.doesNotMatch(error.message, /secret|trial|Guthaben/i);
    return true;
  });
  await assert.rejects(t.telnyxAnfrage('/phone_numbers?filter[phone_number]=secret-number'), /Nummernstatus/);
  providerErrorCode = 10010;
  await assert.rejects(t.telnyxAnfrage('/texml/calls/test', {}), /Code 10010/);
  for (const invalid of ['10010\nsecret', 'https://secret.invalid/key', '123456789012345', { value: 'secret' }, null]) {
    providerErrorCode = invalid;
    await assert.rejects(t.telnyxAnfrage('/secret-unknown-path'), error => {
      assert.match(error.message, /API-Anfrage/);
      assert.match(error.message, /Code unbekannt/);
      assert.doesNotMatch(error.message, /secret/);
      return true;
    });
  }
  globalThis.fetch = oldFetch;
  const stub = join(dir, 'stub.mjs');
  writeFileSync(stub, `
export const db = {select: () => ({from: () => ({orderBy: async () => []})})}, phoneNumbers = {}, desc = () => {}, eq = () => {};
export async function reserveDirectAttempt() { throw Error("Webhook fixture cannot initiate billable work"); }
export const logger = { warn(...args){ globalThis.telefonLogs?.push(args); }, info(...args){ globalThis.telefonLogs?.push(args); }, error(){} };
import OpenAI from "openai";
export const openai = new OpenAI({ apiKey: "local-test-only", webhookSecret: process.env.OPENAI_WEBHOOK_SECRET });
export class LiveSessionError extends Error { constructor(message, accepted = false) { super(message); this.accepted = accepted; } }
export const acceptCall = async (...args) => {
  globalThis.acceptedCalls.push(args);
  if (globalThis.acceptGate) await globalThis.acceptGate;
  if (globalThis.acceptFailure) throw new Error("temporary provider failure");
  if (globalThis.acceptTerminalFailure) throw new LiveSessionError("sideband unavailable after accept", true);
  return "oeffentlich";
};
export const rejectCall = async () => { globalThis.rejectedCalls++; };
export const numberFromSip = () => 'untrusted', normalize = s => s.replace(/[^0-9]/g, '');
export const lastCalls = async () => [], log = async () => {};
export const telnyxStatusInbox = async (...args) => { globalThis.statusCalls.push(args); return true; }, updateCall = async () => {};
export const telnyxRecordingInbox = async (...args) => { globalThis.recordingCalls.push(args); };
export class PhoneRecordingError extends Error {}
export const getActiveCallForHint = async () => ({});
export const phoneHint = async () => "Hinweis übermittelt";
export const handleMonitorTicket = async (_req, res) => res.status(409).json({ error: "not running" });
export const handleCallMonitoring = async (_req, res) => res.status(409).json({ error: "not running" });
export const loadPhoneRecording = async () => { globalThis.mediaAccess++; return new Response('test-audio', { headers: { 'content-type': 'audio/mpeg' } }); };
export const twilioAccess = () => null, twilioStatus = async () => ({}), twilioConfigure = async () => [], startCall = async () => '';
export class SmsInputError extends Error {}
export const recordInboundSms = async () => { throw new Error("Voice callbacks cannot record SMS"); };
export const receiptToken = () => null, validSmsReference = () => false, checkSmsDelivery = async () => 'ineligible';
export const sendSms = async () => ({}), listSms = async () => [], hasSmsCredentials = () => false, receiveSms = async () => ({}), notifyOperator = async () => {}, recordDebugEvent = () => {};
`);
  const routes = join(dir, 'routes.mjs');
  await build({ entryPoints: ['src/routes/phone.ts'], outfile: routes, bundle: true, platform: 'node', format: 'esm', packages: 'external', plugins: [{ name: 'test-adapters', setup(b) {
    b.onResolve({ filter: /^(@workspace\/|drizzle-orm$|\.\.\/lib\/)/ }, args => ['../lib/telnyx','../lib/ai/hint-transcripts','../lib/business-call','../lib/modules'].includes(args.path) ? undefined : { path: stub });
  } }] });
  const require = createRequire(import.meta.url);
  symlinkSync(require.resolve('express/package.json').replace(/\/express\/package.json$/, ''), join(dir, 'node_modules'));
  const { telefonWebhookRouter: phoneWebhookRouter, default: phoneRouter } = await import(routes);
  const authOut = join(dir, 'auth.mjs');
  await build({ entryPoints: ['src/middlewares/auth.ts'], outfile: authOut, bundle: true, platform: 'node', format: 'esm',
    plugins: [{ name: 'logger', setup(b) { b.onResolve({ filter: /\/logger$/ }, () => ({ path: stub })); } }] });
  const { lukasAuth } = await import(authOut);
  process.env.LUKAS_API_TOKEN = 'local-recording-test';
  globalThis.acceptedCalls = []; globalThis.rejectedCalls = 0; globalThis.telefonLogs = [];
  const app = express(), capture = (req, _res, bytes) => { req.rawBody = bytes; };
  // Match app.ts: public assets are served before private API authentication.
  app.use(express.static('public'));
  app.use(express.json({ verify: capture })); app.use(express.urlencoded({ extended: false, verify: capture })); app.use('/api', phoneWebhookRouter);
  app.use('/api', lukasAuth, phoneRouter);
  server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const silentAudio = await oldFetch(new URL(new URL(ringbackUrl).pathname, base));
  assert.equal(silentAudio.status, 200, 'Telnyx must fetch the ringback file without authentication');
  assert.equal(silentAudio.headers.get('content-type'), 'audio/wav');
  const wav = Buffer.from(await silentAudio.arrayBuffer());
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
  assert.equal(wav.toString('ascii', 12, 16), 'fmt ');
  assert.equal(wav.readUInt16LE(20), 1, 'uncompressed PCM');
  assert.equal(wav.readUInt16LE(22), 1, 'mono');
  assert.equal(wav.readUInt32LE(24), 8000, '8 kHz telephony audio');
  assert.equal(wav.readUInt16LE(34), 16, '16-bit PCM');
  assert.equal(wav.toString('ascii', 36, 40), 'data');
  const dialTimeout = Number(payload.Texml.match(/timeout="(\d+)"/)[1]);
  const dataSize = wav.readUInt32LE(40);
  assert.equal(dataSize / wav.readUInt32LE(28), dialTimeout, 'silence covers the full bridge timeout without assuming playback loops');
  assert.equal(wav.length, 44 + dataSize);
  assert.equal(wav.readUInt32LE(4), wav.length - 8);
  assert.ok(wav.subarray(44).every(sample => sample === 0), 'the entire audio must be silent');
  globalThis.mediaAccess = 0;
  assert.equal((await oldFetch(base + '/lukas/telefon/anrufe/42/aufnahme')).status, 401);
  assert.equal(globalThis.mediaAccess, 0, 'Unauthenticated clients cannot retrieve recordings');
  const mediaResponse = await oldFetch(base + '/lukas/telefon/anrufe/42/aufnahme', { headers: { Authorization: 'Bearer local-recording-test' } });
  assert.equal(mediaResponse.status, 200);
  assert.equal(mediaResponse.headers.get('cache-control'), 'private, no-store');
  assert.equal(mediaResponse.headers.get('content-type'), 'audio/mpeg');
  assert.equal(await mediaResponse.text(), 'test-audio');
  assert.equal(globalThis.mediaAccess, 1);
  globalThis.statusCalls = [];
  globalThis.recordingCalls = [];
  const recordingBody = Buffer.from('CallSid=root&RecordingStatus=completed');
  const recordingRequest = signature => oldFetch(base + '/telefon/telnyx/aufnahme?anruf=00000000-0000-4000-8000-000000000000', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'telnyx-timestamp': timestamp, 'telnyx-signature-ed25519': signature }, body: recordingBody });
  assert.equal((await recordingRequest('')).status, 401);
  assert.equal(globalThis.recordingCalls.length, 0);
  assert.equal((await recordingRequest(signed(recordingBody))).status, 200);
  assert.equal(globalThis.recordingCalls.length, 1);
  const statusBody = Buffer.from('CallSid=root&CallStatus=completed&CallDuration=42');
  const statusRequest = (signature) => oldFetch(base + '/telefon/telnyx/status?anruf=00000000-0000-4000-8000-000000000000', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'telnyx-timestamp': timestamp, 'telnyx-signature-ed25519': signature }, body: statusBody });
  assert.equal((await statusRequest('')).status, 401); assert.equal(globalThis.statusCalls.length, 0);
  assert.equal((await statusRequest(signed(statusBody))).status, 200);
  assert.deepEqual(globalThis.statusCalls[0], [{ CallSid: 'root', CallStatus: 'completed', CallDuration: '42' }, '00000000-0000-4000-8000-000000000000']);
  const request = (bytes, signature = signed(bytes)) => oldFetch(base + '/telefon/telnyx/texml', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'telnyx-timestamp': timestamp, 'telnyx-signature-ed25519': signature }, body: bytes });
  assert.equal((await request(body, '')).status, 401);
  assert.equal(globalThis.telefonLogs.at(-1)[0].reason, 'invalid_signature');
  assert.equal((await request(Buffer.from(body + '&ConnectionId=other'))).status, 403);
  assert.equal(globalThis.telefonLogs.at(-1)[0].reason, 'configuration_mismatch');
  assert.equal(globalThis.telefonLogs.at(-1)[0].connectionMatches, false);
  const incoming = await request(body); assert.equal(incoming.status, 200);
  assert.deepEqual(globalThis.telefonLogs.at(-1)[0], { route: 'telnyx/texml', outcome: 'xml_returned', httpStatus: 200 });
  assert.doesNotMatch(JSON.stringify(globalThis.telefonLogs), /4915112345678|49201123456|test-app|test-only|X-Lukas-Context|local-webhook-regression-secret/);
  const incomingXml = await incoming.text();
  assert.match(incomingXml, /<Sip sipRegion="Europe">sip:[^<]+;transport=tls;secure=srtp\?X-Lukas-Context=/, "incoming bridge requires TLS signaling and SRTP audio");
  delete process.env.LUKAS_BUSINESS_CALL;
  delete process.env.RAILWAY_REPLICA_COUNT;
  const overview = async () => (await oldFetch(base + '/lukas/telefon', {headers:{Authorization:'Bearer local-recording-test'}})).json();
  assert.equal((await overview()).bereit.businessCall, false);
  process.env.LUKAS_BUSINESS_CALL = 'true';
  assert.equal((await overview()).bereit.businessCall, true);
  assert.equal((await oldFetch(base + '/lukas/telefon/business-call', {method:'POST'})).status, 401);
  const direct = await oldFetch(base + '/lukas/telefon/business-call', {method:'POST', headers:{Authorization:'Bearer local-recording-test'}});
  assert.equal(direct.status, 200);
  const privateBody = Buffer.from(body + '&CallSid=v3%3Atest');
  assert.equal((await request(privateBody, '')).status, 401);
  assert.equal((await request(Buffer.from(privateBody + '&To=other'))).status, 403);
  const directXml = await (await request(privateBody)).text();
  assert.match(directXml, /<Connect><Stream .*track="inbound_track".*<\/Connect><Hangup\/>/);
  assert.doesNotMatch(directXml, /Sip|Dial|Record|openai|test-app|49151/i);
  assert.equal(await (await request(privateBody)).text(), directXml);
  await direct.body.cancel();
  delete process.env.LUKAS_BUSINESS_CALL;
  const incomingToken = incomingXml.match(/X-Lukas-Context=([^<]+)/)[1];
  assert.equal(t.pruefeTelefonKontext(incomingToken).richtung, 'eingehend');
  const event = { type: 'live.transport.incoming', data: { type: 'sip', session_id: 'live_one', sip_headers: [{ name: 'X-Lukas-Context', value: token }] } };
  const sendEvent = (options = {}) => {
    const bytes = JSON.stringify(event);
    const ts = String(Math.floor(Date.now() / 1000) - (options.expired ? 600 : 0));
    const id = 'whmsg_regression';
    const signature = createHmac('sha256', Buffer.from('local-webhook-regression-secret'))
      .update(id + '.' + ts + '.' + bytes).digest('base64');
    return oldFetch(base + '/telefon/eingehend', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'webhook-id': id,
        'webhook-timestamp': ts, 'webhook-signature': 'v1,' + (options.invalid ? 'invalid' : signature) },
      body: bytes,
    });
  };
  // Real SDK signature verification is asynchronous; missing await breaks this.
  assert.equal((await sendEvent({ invalid: true })).status, 401);
  assert.equal((await sendEvent({ expired: true })).status, 401);
  assert.equal(globalThis.acceptedCalls.length, 0);
  assert.equal((await sendEvent()).status, 200);
  assert.equal((await sendEvent()).status, 200);
  assert.equal(globalThis.acceptedCalls.length, 1);
  assert.equal(globalThis.acceptedCalls[0][0], 'live_one');
  assert.equal(globalThis.acceptedCalls[0][1], '+4915112345678');
  assert.equal(globalThis.acceptedCalls[0][2].richtung, 'ausgehend');
  event.data.session_id = 'live_parallel';
  let releaseAccept;
  globalThis.acceptGate = new Promise(resolve => { releaseAccept = resolve; });
  const parallel = [sendEvent(), sendEvent()];
  await new Promise(resolve => setTimeout(resolve, 30));
  releaseAccept(); globalThis.acceptGate = null;
  assert.deepEqual((await Promise.all(parallel)).map(r => r.status), [200, 200]);
  assert.equal(globalThis.acceptedCalls.filter(args => args[0] === 'live_parallel').length, 1);
  event.data.session_id = 'live_retry'; globalThis.acceptFailure = true;
  assert.equal((await sendEvent()).status, 503);
  assert.equal(globalThis.rejectedCalls, 0, 'ambiguous accept must not reject a potentially live call');
  globalThis.acceptFailure = false;
  assert.equal((await sendEvent()).status, 200);
  event.data.session_id = 'live_terminal'; globalThis.acceptTerminalFailure = true;
  assert.equal((await sendEvent()).status, 200);
  assert.equal((await sendEvent()).status, 200);
  assert.equal(globalThis.acceptedCalls.filter(args => args[0] === 'live_terminal').length, 1);
  globalThis.acceptTerminalFailure = false;
  event.data.session_id = 'live_badcontext'; event.data.sip_headers[0].value = 'forged';
  assert.equal((await sendEvent()).status, 200);
  assert.equal(globalThis.rejectedCalls, 1);
  event.data.session_id = 'invalid session id';
  assert.equal((await sendEvent()).status, 400);
  const beforeIgnored = globalThis.acceptedCalls.length;
  event.type = 'realtime.call.incoming'; event.data.call_id = 'legacy_call';
  assert.equal((await sendEvent()).status, 200);
  assert.equal(globalThis.acceptedCalls.length, beforeIgnored);
  console.log('OK — Telnyx: form signatures, tamper/expiry rejection, context correlation, webhook deduplication, pending-number guard and outbound payload.');
} finally {
  globalThis.fetch = oldFetch;
  if (server) await new Promise(resolve => server.close(resolve));
  delete globalThis.telefonLogs;
  rmSync(dir, { recursive: true, force: true });
}

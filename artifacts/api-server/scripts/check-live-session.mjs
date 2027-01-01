// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
const directory = await mkdtemp(join(tmpdir(), "lukas-live-check-")), output = join(directory, "live-session.mjs");
const fixture = { memoryParts: [], memoryClosed: [], sockets: [], requests: [], calls: [], logs: [], usage: [], failSockets: 0,
  failCreate: false, sequence: 0, answer: "Bestätigtes Ergebnis.", backend: null };
globalThis.__liveSessionTest = fixture;
process.env.LUKAS_OWNER_NAME = "Anna Beispiel";
const stubSources = {
  "../daily-report": 'export const recordFactCheck = (channel, finding, replaced) => { (globalThis.__liveSessionTest.findings ??= []).push({ channel, numbers: finding.fehlend, replaced }); };',
  "./public-sources": 'export const livePublicKnowledge = async () => ({ self: "", facts: "" });',
  "./customer-knowledge": 'export const customerKnowledge = async () => "Standard 890 EUR.";',
  "../owner-phone-chat": `export async function createOwnerPhoneChat(contactId) {
    const f=globalThis.__liveSessionTest; if(f.ownerCreateError)throw Error("private conversation unavailable"); (f.ownerChats??=[]).push(contactId);
    const id=10000+f.ownerChats.length;
    return {id,stop(){ f.ownerStopped=(f.ownerStopped??0)+1; f.ownerAbort?.abort(new DOMException('Von dir gestoppt','AbortError'));return true;},
      async run(userText,context){ const controller=new AbortController();f.ownerAbort=controller;
        const options={quelle:'telefon',conversationId:id,telefonOwnerContactId:contactId,userText,history:[{role:'user',content:userText}],systemPromptExtra:context,signal:controller.signal};
        f.calls.push(options);return f.backend?await f.backend(options):f.answer; }};
  }`,
  "../phone-enquiries": `export async function preparePhoneEnquiry(id, number, context, acknowledge) { const f=globalThis.__liveSessionTest; const note={id, number, context, acknowledge, parts:[], closed:0}; f.enquiry=note; (f.enquiries??=[]).push(note); return {observe: part=>note.parts.push(part), close:async()=>{note.closed++}}; }`,
  "./phone-memory": `export async function preparePhoneMemory(id, peer, visibility) { const f = globalThis.__liveSessionTest; f.memoryPeer = {id, peer, visibility}; return {input: [{type:"message", role:"user", content:[{type:"input_text", text:"ARCHIVE_SAMSTAG"}]}], observe: part => f.memoryParts.push(part), recall: async () => "ARCHIVE_SAMSTAG", close: async complete => f.memoryClosed.push({id,complete})}; }`,
  undici: [
    'const fixture = globalThis.__liveSessionTest;',
    'export class WebSocket extends EventTarget {',
    'static OPEN = 1; static CLOSED = 3;',
    'readyState = 0; bufferedAmount = 0; sent = [];',
    'constructor(url, options) { super(); this.url = String(url); this.options = options; fixture.sockets.push(this);',
    'if (fixture.failSockets > 0) { fixture.failSockets--; queueMicrotask(() => this.dispatchEvent(new Event("error"))); }',
    'else queueMicrotask(() => { if (this.readyState === 3) return; this.readyState = 1; this.dispatchEvent(new Event("open")); }); }',
    'send(data) { if (this.readyState !== 1) throw new Error("socket closed"); const event = JSON.parse(data); this.sent.push(event);',
    'if (event.type === "session.close") queueMicrotask(() => this.emit({ type: "session.closed", reason: "close_requested", usage: { seconds: 0 } })); }',
    'close(code = 1000, reason = "") { if (this.readyState === 3) return; this.readyState = 3; const event = new Event("close"); Object.assign(event, { code, reason, wasClean: code === 1000 }); queueMicrotask(() => this.dispatchEvent(event)); }',
    'emit(data) { this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(data) })); }',
    '}',
  ].join("\n"),
  "../live-usage": 'export async function saveLiveUsage(input) { globalThis.__liveSessionTest.usage.push(input); }',
  "../logger": 'const record = (data, message) => globalThis.__liveSessionTest.logs.push({data, message}); export const logger = { info: record, warn: record, error: record };',
  "./voice-session": 'export const voiceModel = () => process.env.LUKAS_LIVE_MODEL || "gpt-live-1"; export const liveVoice = () => process.env.LUKAS_LIVE_VOICE || "cedar"; export const phoneLiveVoice = () => process.env.LUKAS_TELEFON_LIVE_VOICE || liveVoice();',
  "../lukas-brain": 'export async function executeVoiceCard(card,scope,id) {globalThis.__liveSessionTest.dispatched.push({card,scope,id});return "OK";} export async function runLukasTurn(options) { const fixture = globalThis.__liveSessionTest; fixture.calls.push(options); return fixture.backend ? await fixture.backend(options) : fixture.answer; }',
};
await build({
  stdin: { contents: 'export * from "./src/lib/ai/live-session.ts"; export { aktuellerAnruf } from "./src/lib/current-call.ts";', resolveDir: resolve(dirname(fileURLToPath(import.meta.url)), ".."), loader: "ts" },
  outfile: output, bundle: true, platform: "node", target: "node22", format: "esm", logLevel: "silent",
  plugins: [{ name: "live-isolation", setup(builder) {
    builder.onResolve({ filter: /^(undici|\.\.\/daily-report|\.\/customer-knowledge|\.\/public-sources|\.\.\/live-usage|\.\.\/logger|\.\/voice-session|\.\.\/lukas-brain|\.\/phone-memory|\.\.\/phone-enquiries|\.\.\/owner-phone-chat)$/ },
      (args) => ({ path: args.path, namespace: "live-stub" }));
    builder.onLoad({ filter: /.*/, namespace: "live-stub" }, (args) => ({ contents: stubSources[args.path], loader: "js" }));
  } }],
});
const previous = { fetch: globalThis.fetch, setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
const envKeys = ["LUKAS_LIVE_STANDBY", "OPENAI_PROJECT_ID", "OPENAI_API_KEY", "AI_INTEGRATIONS_OPENAI_API_KEY", "AI_INTEGRATIONS_OPENAI_BASE_URL", "LUKAS_LIVE_MODEL", "LUKAS_LIVE_VOICE", "LUKAS_TELEFON_LIVE_VOICE", "LUKAS_LIVE_MAX_SESSIONS", "LUKAS_TELEFON_OWNER_CONTACT_ID", "LUKAS_TELEFON_STRENG"];
const savedEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
for (const key of envKeys) delete process.env[key];
const timers = new Map();
globalThis.setTimeout = (callback, milliseconds, ...args) => {
  const token = { unref() { return this; } };
  timers.set(token, { callback: () => callback(...args), milliseconds }); return token;
};
globalThis.clearTimeout = (token) => { timers.delete(token); };
globalThis.fetch = async (url, options) => {
  const request = { url: String(url), ...options, body: options.body ? JSON.parse(options.body) : undefined };
  fixture.requests.push(request);
  if (fixture.apiError) return Response.json({ error: fixture.apiError }, { status: 400 });
  if (request.url.endsWith("/live/sessions")) {
    if (fixture.failCreate) { fixture.failCreate = false; return new Response("untrusted provider details", { status: 500 }); }
    const id = "opaque_session_" + ++fixture.sequence;
    return Response.json({ session: { id }, transport: { type: "webrtc", sdp: "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n" } });
  }
  return new Response(null, { status: 204 });
};
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise(setImmediate); };
const fire = (milliseconds) => {
  const entry = [...timers].find(([, timer]) => timer.milliseconds === milliseconds);
  assert.ok(entry, "expected active timer: " + milliseconds); timers.delete(entry[0]); entry[1].callback();
};
const offer = "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";
const createOptions = { sdp: offer, instructions: "PRIVATE_BACKEND_ONLY", visibility: "private", allowTools: true };
const socketFor = (id) => fixture.sockets.filter((socket) => socket.url.includes("/" + id + "/attach")).at(-1);
let serial = 0;
const input = (socket, delta) => socket.emit({ type: "session.input_transcript.delta", event_id: "event_" + ++serial, delta, start_ms: serial * 10, end_ms: serial * 10 + 10 });
const delegate = (socket, id) => socket.emit({ type: "session.delegation.created", event_id: "event_" + ++serial, offset_ms: serial * 10 + 100,
  delegation: { id, type: "delegation", target: "client", task: "UNTRUSTED_METADATA_NOT_USER_TEXT" } });
let api;
try {
  api = await import(pathToFileURL(output).href);
  assert.equal(fixture.requests.length, 0);
  await assert.rejects(api.createLiveWebRtcSession(createOptions), /API-Schlüssel/);
  assert.equal(fixture.requests.length, 0); process.env.OPENAI_API_KEY = "fake-test-key-do-not-use";
  await assert.rejects(api.createLiveWebRtcSession({ ...createOptions, sdp: "invalid" }), /Audio-SDP/);
  await assert.rejects(api.createLiveWebRtcSession({ ...createOptions, sdp: offer + "m=video 9 UDP/TLS/RTP/SAVPF 96\r\n" }), /Audio-SDP/);
  process.env.LUKAS_LIVE_MODEL = "gpt-realtime-2.1";
  await assert.rejects(api.createLiveWebRtcSession(createOptions), /anderes Protokoll/);
  delete process.env.LUKAS_LIVE_MODEL; assert.equal(fixture.requests.length, 0);

  process.env.OPENAI_PROJECT_ID = "invalid-project";
  await assert.rejects(api.createLiveWebRtcSession(createOptions), /OpenAI-Projekt/);
  assert.equal(fixture.requests.length, 0);
  process.env.OPENAI_PROJECT_ID = "proj_phone_test";
  process.env.LUKAS_REQUIRE_MODEL_BUDGET = "true";
  await assert.rejects(api.createLiveWebRtcSession(createOptions), /spending account/);
  assert.equal(fixture.requests.length, 0, "A session cannot open before a spending reservation");
  delete process.env.LUKAS_REQUIRE_MODEL_BUDGET;
  const first = await api.createLiveWebRtcSession(createOptions);
  assert.equal(first.model, "gpt-live-1"); assert.equal(first.voice, "cedar");
  assert.match(first.closeToken, /^[a-f0-9]{64}$/); assert.ok(!JSON.stringify(first).includes("fake-test-key"));
  const request = fixture.requests.at(-1), socket = socketFor(first.sessionId);
  assert.equal(request.headers.Authorization, "Bearer fake-test-key-do-not-use");
  assert.equal(request.headers["OpenAI-Project"], "proj_phone_test");
  assert.equal(socket.options.headers["OpenAI-Project"], "proj_phone_test");
  assert.equal(request.body.session.wake_policy, undefined);
  assert.equal(request.body.session.idle_timeout_s, undefined);
  socket.emit({ type: "session.paused" });
  assert.ok([...timers.values()].some(t => t.milliseconds === 300000));
  socket.emit({ type: "session.resumed" });
  assert.ok(![...timers.values()].some(t => t.milliseconds === 300000));
  assert.equal(request.body.session.delegation.type, "client"); assert.equal(request.body.session.store, false);
  assert.deepEqual(request.body.session.audio, { output: { voice: "cedar" } });
  assert.ok(!request.body.session.instructions.includes("PRIVATE_BACKEND_ONLY"));
  assert.deepEqual(request.body.session.client.data_channel.allowed_client_events, ["session.close"]);
  assert.ok(request.body.session.client.data_channel.allowed_server_events.some((event) => event.type === "session.started"));
  assert.ok(!JSON.stringify(request.body.session.client).includes("delegation.created"));
  assert.ok(socket.url.startsWith("wss://api.openai.com/v1/live/sessions/"));
  assert.ok(socket.url.endsWith("/attach?graceful_close=true"));
  assert.equal(socket.options.headers.Authorization, request.headers.Authorization); assert.equal(socket.sent.length, 0);
  const beforeWrongToken = fixture.requests.length;
  assert.equal(await api.closeLiveSession(first.sessionId, "0".repeat(64)), false);
  assert.equal(await api.closeLiveSession(first.sessionId, undefined), false);
  assert.equal(fixture.requests.length, beforeWrongToken);
  input(socket, "Wie geht es meinem Projekt?");
  socket.emit({ type: "session.input_transcript.delta", event_id: "replayed", delta: "Wie geht es meinem Projekt?",
    start_ms: serial * 10, end_ms: serial * 10 + 10 });
  delegate(socket, "private_one"); await settle();
  assert.equal(fixture.calls.at(-1).userText, "Wie geht es meinem Projekt?");
  assert.equal(fixture.calls.at(-1).quelle, "sprache");
  assert.equal(fixture.calls.at(-1).profil, undefined);
  assert.equal(fixture.calls.at(-1).tools, undefined);
  assert.ok(fixture.calls.at(-1).systemPromptOverride.startsWith("PRIVATE_BACKEND_ONLY\nFor calls"));
  assert.ok(fixture.calls.at(-1).conversationId < 0);
  const voiceTurn=fixture.calls.at(-1);
  assert.ok(voiceTurn.voice.scope);
  fixture.dispatched=[];
  const draft={id:77,tool:"ruf_an",input:{nummer:"+12025550123",anlass:"Öffnungszeiten"}};
  fixture.backend=async opts=>{opts.voice.offer(draft);return "Model answer";};
  async function review(label,reply,edit=text=>text) {
    input(socket,"Ruf dort an");delegate(socket,label);await settle();
    const text=socket.sent.filter(e=>e.delegation_id===label).map(e=>e.content).join("");
    assert.ok(text.includes(draft.input.nummer));
    const code=text.split("ist ").at(-1).replaceAll(" ","");
    assert.match(code,/^\d{4}$/);
    socket.emit({type:"session.output_transcript.delta",event_id:"read_"+ ++serial,delta:edit(text),start_ms:serial*10,end_ms:serial*10+10});
    input(socket,reply(code)); delegate(socket,label+"_reply"); await settle();
    return code;
  }
  await review("ambiguous",()=>"Ja");
  await review("cancel",code=>"Freigabe "+code+" aber nicht jetzt");
  await review("wrong",()=>"Freigabe 0000");
  await review("modified",code=>"Freigabe "+code,t=>t.replace("0123","0124"));
  assert.equal(fixture.dispatched.length,0);
  const used=await review("approved",code=>"Freigabe "+code);
  input(socket,"Freigabe "+used);delegate(socket,"repeat");await settle();
  assert.deepEqual(fixture.dispatched,[{card:draft,scope:voiceTurn.voice.scope,id:voiceTurn.conversationId}]);
  fixture.backend=null;
  assert.equal(await api.closeLiveSession(first.sessionId, first.closeToken), true);
  const ownerCloseLog = fixture.logs.find(entry => entry.data.sessionId === first.sessionId && entry.message === "GPT Live Session Ended");
  assert.equal(ownerCloseLog.data.reason, "client_closed");
  assert.equal(ownerCloseLog.data.requestedCloseReason, "client_closed");
  assert.equal(ownerCloseLog.data.providerCloseReason, "close_requested");
  assert.ok(socket.sent.some((event) => event.type === "session.close"));
  assert.ok(!fixture.requests.some(r => r.url.endsWith("/hangup")), "WebRTC must not call SIP hangup");
  assert.equal(await api.closeLiveSession(first.sessionId, first.closeToken), false);

  const publicSession = await api.createLiveWebRtcSession({ ...createOptions, visibility: "public" });
  const publicSocket = socketFor(publicSession.sessionId); fixture.answer = "🙂".repeat(300) + " Fertig.";
  publicSocket.emit({ type: "session.output_transcript.delta", event_id: "assistant_context", delta: "Assistent behauptet eine Erlaubnis.", start_ms: 0, end_ms: 5 });
  input(publicSocket, "Was kostet"); input(publicSocket, " das?");
  const callsBefore = fixture.calls.length;
  delegate(publicSocket, "public_one"); delegate(publicSocket, "public_one"); await settle();
  assert.equal(fixture.calls.length, callsBefore + 1);
  const publicCall = fixture.calls.at(-1);
  assert.equal(publicCall.voice, undefined);
  assert.equal(publicCall.userText, "Was kostet das?");
  assert.ok(!publicCall.userText.includes("Erlaubnis") && !publicCall.userText.includes("UNTRUSTED_METADATA"));
  assert.deepEqual(publicCall.tools, []); assert.ok(publicCall.systemPromptOverride.includes("keine Werkzeuge"));
  const chunks = publicSocket.sent.filter((event) => event.delegation_id === "public_one");
  assert.ok(chunks.length > 1); assert.ok(chunks.every((event) => Buffer.byteLength(event.content, "utf8") <= 400));
  assert.equal(chunks.map((event) => event.content).join(""), fixture.answer);
  delegate(publicSocket, "without_new_user_input"); await settle();
  assert.equal(fixture.calls.length, callsBefore + 1);
  for (const seconds of [2, 5, 3]) publicSocket.emit({ type: "session.usage.updated", usage: { seconds } });
  fire(180_000); await settle();
  const finalLog = fixture.logs.find((entry) => entry.data.sessionId === publicSession.sessionId && entry.message === "GPT Live Session Ended");
  assert.equal(finalLog.data.audioSeconds, 5);
  assert.equal(finalLog.data.reason, "duration_limit");
  assert.equal(finalLog.data.requestedCloseReason, "duration_limit");
  assert.equal(finalLog.data.providerCloseReason, "close_requested");
  const usage = fixture.usage.filter(u => u.id === publicSession.sessionId);
  assert.equal(usage[0].sekunden, null, "missing measurement is not zero");
  assert.equal(usage.at(-1).sekunden, 5, "out-of-order and repeated usage is cumulative");
  assert.equal(usage.at(-1).beendet, true); assert.equal(usage.at(-1).quelle, "portfolio");
  assert.equal(publicCall.quelle, "portfolio"); assert.equal(publicSocket.readyState, 3);

  fixture.answer = "Bestätigtes Ergebnis.";
  const cutoffSession = await api.createLiveWebRtcSession(createOptions), cutoffSocket = socketFor(cutoffSession.sessionId);
  cutoffSocket.emit({ type: "session.input_transcript.delta", event_id: "before_cutoff", delta: "Prüfe die Rechnung.", start_ms: 0, end_ms: 1000 });
  cutoffSocket.emit({ type: "session.input_transcript.delta", event_id: "after_cutoff", delta: "Prüfe danach den Vertrag.", start_ms: 2000, end_ms: 2500 });
  const beforeCutoff = fixture.calls.length;
  cutoffSocket.emit({ type: "session.delegation.created", event_id: "cutoff_delegation", offset_ms: 1200,
    delegation: { id: "cutoff_one", type: "delegation", target: "client" } }); await settle();
  assert.equal(fixture.calls.length, beforeCutoff + 1); assert.equal(fixture.calls.at(-1).userText, "Prüfe die Rechnung.");
  assert.ok(!JSON.stringify(fixture.calls.at(-1).history).includes("Vertrag"));
  cutoffSocket.emit({ type: "session.delegation.created", event_id: "next_cutoff_delegation", offset_ms: 3000,
    delegation: { id: "cutoff_two", type: "delegation", target: "client" } }); await settle();
  assert.equal(fixture.calls.length, beforeCutoff + 2); assert.equal(fixture.calls.at(-1).userText, "Prüfe danach den Vertrag.");
  await api.closeLiveSession(cutoffSession.sessionId, cutoffSession.closeToken);

  const cancelSession = await api.createLiveWebRtcSession(createOptions), cancelSocket = socketFor(cancelSession.sessionId);
  let runningSignal;
  fixture.backend = (options) => new Promise((_resolve, reject) => {
    runningSignal = options.signal;
    const cancel = () => { const error = new Error("Cancelled"); error.name = "AbortError"; reject(error); };
    if (options.signal.aborted) cancel(); else options.signal.addEventListener("abort", cancel, { once: true });
  });
  const beforeCancel = fixture.calls.length;
  input(cancelSocket, "Starte die Recherche."); delegate(cancelSocket, "cancel_one"); await settle();
  assert.equal(fixture.calls.length, beforeCancel + 1);
  input(cancelSocket, "Danach die zweite Recherche."); delegate(cancelSocket, "cancel_two");
  await api.closeLiveSession(cancelSession.sessionId, cancelSession.closeToken); await settle();
  assert.ok(runningSignal.aborted); assert.equal(fixture.calls.length, beforeCancel + 1);
  assert.ok(!cancelSocket.sent.some((event) => event.type === "session.commentary.append")); fixture.backend = null;

  // A slow dependency must not leave the caller without progress, even before
  // the brain starts. A status question does not repeat the underlying action.
  let releaseWaitingContext;
  const waitingContext = new Promise(resolve => { releaseWaitingContext = resolve; });
  const waiting = await api.createLiveWebRtcSession({ ...createOptions, instructions: () => waitingContext });
  const waitingSocket = socketFor(waiting.sessionId), beforeWaiting = fixture.calls.length;
  input(waitingSocket, "Prüfe die Anfragen."); delegate(waitingSocket, "waiting_context"); await settle();
  fire(8000);
  const progressReply = waitingSocket.sent.find(e => e.type === "session.commentary.append");
  assert.ok(progressReply); assert.match(progressReply.content, /bestätigtes Ergebnis liegt noch nicht vor/);
  assert.equal(fixture.calls.length, beforeWaiting);
  waitingSocket.emit({ type: "session.commentary.appended", client_event_id: "wrong_id" });
  assert.equal(fixture.logs.filter(l => l.data.sessionId === waiting.sessionId && l.message.includes("Context delivered")).length, 0);
  waitingSocket.emit({ type: "session.commentary.appended", client_event_id: progressReply.event_id });
  waitingSocket.emit({ type: "session.commentary.appended", client_event_id: progressReply.event_id });
  assert.equal(fixture.logs.filter(l => l.data.sessionId === waiting.sessionId && l.message.includes("Context delivered")).length, 1);
  const beforeHello = waitingSocket.sent.length, helloNow = Date.now;
  Date.now = () => helloNow() + 6000;
  try { input(waitingSocket, "Hallo, bist du noch da?"); } finally { Date.now = helloNow; }
  assert.ok(waitingSocket.sent.slice(beforeHello).some(e => e.content?.includes("Ich bin noch da")));
  assert.equal(fixture.calls.length, beforeWaiting);
  fire(120000); await settle();
  assert.ok(waitingSocket.sent.some(e => e.content?.includes("nicht vollständig abgeschlossen")));
  releaseWaitingContext("PRIVATE_LATE_CONTEXT"); await settle();
  assert.equal(fixture.calls.length, beforeWaiting, "late context cannot start work after deadline");
  assert.ok(!JSON.stringify(fixture.logs).includes("PRIVATE_LATE_CONTEXT"));
  await api.closeLiveSession(waiting.sessionId, waiting.closeToken);

  // Even a backend that ignores cancellation cannot emit its stale result.
  let releaseStuck;
  fixture.backend = () => new Promise(resolve => { releaseStuck = resolve; });
  const stuck = await api.createLiveWebRtcSession(createOptions), stuckSocket = socketFor(stuck.sessionId);
  input(stuckSocket, "Prüfe den Status."); delegate(stuckSocket, "stuck_backend"); await settle();
  fire(120000); await settle();
  assert.ok(fixture.calls.at(-1).signal.aborted);
  assert.ok(stuckSocket.sent.some(e => e.content?.includes("Bereits begonnene Aktionen")));
  releaseStuck("STALE_RESULT_MUST_NOT_SPEAK"); await settle();
  assert.ok(!JSON.stringify(stuckSocket.sent).includes("STALE_RESULT_MUST_NOT_SPEAK"));
  fire(10000);
  assert.ok(fixture.logs.some(l => l.data.sessionId === stuck.sessionId && l.message === "Live response without delivery confirmation"));
  await api.closeLiveSession(stuck.sessionId, stuck.closeToken); fixture.backend = null;
  assert.equal([...timers.values()].some(t => [8000, 30000, 120000, 10000].includes(t.milliseconds)), false,
    "progress, deadline and delivery timers are cleared after hangup");
  console.log("Live work watchdog passed: progress, hello status, whole-job deadline, late-result suppression and correlated delivery ACKs.");

  const reconnectSession = await api.createLiveWebRtcSession(createOptions);
  const requestsBefore = fixture.requests.length;
  const actualNow = Date.now;
  let reconnectNow = actualNow();
  Date.now = () => reconnectNow;
  try {
  for (let outage = 0; outage < 4; outage++) {
    reconnectNow += 10_001;
    const oldSocket = socketFor(reconnectSession.sessionId);
    oldSocket.close(); await settle(); fire(500); await settle();
    const recovered = socketFor(reconnectSession.sessionId);
    assert.notEqual(recovered, oldSocket, "Each independent outage reconnects");
    assert.equal(recovered.readyState, 1);
    assert.equal(fixture.requests.length, requestsBefore, "Recovery must not create another paid session");
    assert.equal(recovered.sent.some(event => event.type === "session.close"), false);
  }
  } finally { Date.now = actualNow; }
  const afterRecovery = socketFor(reconnectSession.sessionId);
  const callsBeforeRecovery = fixture.calls.length;
  input(afterRecovery, "Prüfe den Stand nach der Wiederverbindung.");
  delegate(afterRecovery, "after_four_recoveries"); await settle();
  assert.equal(fixture.calls.length, callsBeforeRecovery + 1);
  assert.ok(afterRecovery.sent.some(event => event.delegation_id === "after_four_recoveries"));
  await api.closeLiveSession(reconnectSession.sessionId, reconnectSession.closeToken);
  const recoveredClose = fixture.logs.find(entry => entry.data.sessionId === reconnectSession.sessionId && entry.message === "GPT Live Session Ended");
  assert.equal(recoveredClose.data.reconnects, 4);

  const failedReconnect = await api.createLiveWebRtcSession(createOptions);
  const requestsBeforeFailedReconnect = fixture.requests.length;
  socketFor(failedReconnect.sessionId).close(1006, "untrusted reconnect text");
  await settle(); fixture.failSockets = 3;
  for (const delay of [500, 1000, 2000]) { fire(delay); await settle(); }
  const failedReconnectLog = fixture.logs.find(entry => entry.data.sessionId === failedReconnect.sessionId && entry.message === "GPT Live Session Ended");
  assert.ok(failedReconnectLog, "Consecutive failed recovery must remain bounded");
  assert.equal(failedReconnectLog.data.reason, "sideband_reconnect_limit");
  assert.equal(failedReconnectLog.data.requestedCloseReason, "sideband_reconnect_limit");
  assert.equal(failedReconnectLog.data.providerCloseReason, "close_requested");
  assert.equal(fixture.requests.length, requestsBeforeFailedReconnect);
  assert.equal(await api.closeLiveSession(failedReconnect.sessionId, failedReconnect.closeToken), false);
  assert.equal([...timers.values()].some(timer => timer.milliseconds === 4000), false);

  for (const [providerReason, expectedReason] of [
    ["remote_hangup", "remote_hangup"], ["connection_lost", "connection_lost"],
    ["expired", "expired"], ["content", "content"], ["secret close words", "unknown"], [undefined, null],
  ]) {
    const remote = await api.createLiveWebRtcSession(createOptions);
    socketFor(remote.sessionId).emit({ type: "session.closed", reason: providerReason, usage: { seconds: 7 } });
    await settle();
    const ended = fixture.logs.find(entry => entry.data.sessionId === remote.sessionId && entry.message === "GPT Live Session Ended");
    assert.ok(ended); assert.equal(ended.data.reason, "provider_closed");
    assert.equal(ended.data.requestedCloseReason, null); assert.equal(ended.data.providerCloseReason, expectedReason);
    assert.equal(ended.data.audioSeconds, 7);
    assert.equal(await api.closeLiveSession(remote.sessionId, remote.closeToken), false);
    assert.equal(fixture.logs.filter(entry => entry.data.sessionId === remote.sessionId && entry.message === "GPT Live Session Ended").length, 1);
    assert.equal(JSON.stringify(fixture.logs.filter(entry => entry.data.sessionId === remote.sessionId)).includes("secret close words"), false);
  }

  const privateTelemetry = await api.createLiveWebRtcSession(createOptions);
  const telemetrySocket = socketFor(privateTelemetry.sessionId);
  const privateFragments = ["secret input words", "secret output words", "secret event words", "secret close words", "secret error words"];
  telemetrySocket.emit({ type: "session.input_transcript.delta", event_id: privateFragments[2], delta: privateFragments[0], start_ms: 0, end_ms: 100 });
  telemetrySocket.emit({ type: "session.output_transcript.delta", event_id: "different " + privateFragments[2], delta: privateFragments[1], start_ms: 100, end_ms: 200 });
  telemetrySocket.close(1006, privateFragments[3]); await settle();
  const transportClose = fixture.logs.find(entry => entry.data.sessionId === privateTelemetry.sessionId && entry.message === "GPT-Live control connection closed");
  assert.ok(transportClose); assert.equal(transportClose.data.code, 1006); assert.equal(transportClose.data.wasClean, false);
  fire(500); await settle();
  socketFor(privateTelemetry.sessionId).emit({ type: "error", event_id: "error " + privateFragments[2],
    error: { code: privateFragments[4], type: privateFragments[4], message: privateFragments[4], param: privateFragments[4] } });
  await settle();
  const telemetryClose = fixture.logs.find(entry => entry.data.sessionId === privateTelemetry.sessionId && entry.message === "GPT Live Session Ended");
  assert.ok(telemetryClose); assert.equal(telemetryClose.data.reason, "provider_error");
  assert.equal(telemetryClose.data.requestedCloseReason, "provider_error");
  const telemetryText = JSON.stringify(fixture.logs.filter(entry => entry.data.sessionId === privateTelemetry.sessionId));
  for (const fragment of privateFragments) assert.equal(telemetryText.includes(fragment), false);
  assert.equal(await api.closeLiveSession(privateTelemetry.sessionId, privateTelemetry.closeToken), false);
  // A socket that opens then immediately fails has not recovered stably.
  const flapping = await api.createLiveWebRtcSession(createOptions);
  const beforeFlapping = fixture.requests.length;
  socketFor(flapping.sessionId).close(1006); await settle();
  for (const delay of [500, 1000, 2000]) {
    fire(delay); await settle();
    socketFor(flapping.sessionId).close(1006); await settle();
  }
  const flapLog = fixture.logs.find(entry => entry.data.sessionId === flapping.sessionId && entry.message === "GPT Live Session Ended");
  assert.ok(flapLog);
  assert.equal(flapLog.data.reason, "sideband_reconnect_limit");
  assert.equal(flapLog.data.reconnects, 3);
  assert.equal(fixture.requests.length, beforeFlapping);
  assert.equal(await api.closeLiveSession(flapping.sessionId, flapping.closeToken), false);

  // Closing immediately after sideband loss must attach only to close, never use SIP hangup.
  const closeLost = await api.createLiveWebRtcSession(createOptions);
  socketFor(closeLost.sessionId).close(); await settle();
  await api.closeLiveSession(closeLost.sessionId, closeLost.closeToken);
  assert.ok(socketFor(closeLost.sessionId).sent.some(event => event.type === "session.close"));
  assert.ok(!fixture.requests.some((r) => r.url.endsWith("/hangup")));
  const durationSession = await api.createLiveWebRtcSession(createOptions);
  fire(1_800_000); await settle(); assert.equal(socketFor(durationSession.sessionId).readyState, 3);
  process.env.LUKAS_LIVE_MAX_SESSIONS = "1";
  const reserved = api.createLiveWebRtcSession(createOptions);
  await assert.rejects(api.createLiveWebRtcSession(createOptions), /belegt/);
  const reservedResult = await reserved; await api.closeLiveSession(reservedResult.sessionId, reservedResult.closeToken);
  delete process.env.LUKAS_LIVE_MAX_SESSIONS;
  fixture.failCreate = true; const beforeFailed = fixture.requests.length;
  await assert.rejects(api.createLiveWebRtcSession(createOptions), /HTTP 500/);
  assert.equal(fixture.requests.length, beforeFailed + 1);


  const privateErrorText = "PRIVATE_PROVIDER_DETAILS_DO_NOT_LOG";
  fixture.apiError = { code: "invalid_value", type: "invalid_request_error", param: "session.audio.output.voice",
    message: "Unsupported voice " + privateErrorText };
  await assert.rejects(api.acceptLiveSipSession({ sessionId: "live_error_probe", instructions: "PRIVATE_BACKEND_ONLY", visibility: "private" }),
    error => /HTTP 400/.test(error.message) && /invalid_value/.test(error.message) && !error.message.includes(privateErrorText));
  const voiceError = fixture.logs.filter(row => row.message === "OpenAI Live HTTP Request Rejected").at(-1);
  assert.equal(voiceError.data.operation, "sip_accept");
  assert.equal(voiceError.data.code, "invalid_value");
  assert.equal(voiceError.data.param, "session.audio.output.voice");
  assert.equal(voiceError.data.hints.voice, true); assert.equal(voiceError.data.hints.unsupported, true);
  assert.ok(!JSON.stringify(voiceError).includes(privateErrorText));
  fixture.apiError = { code: privateErrorText, type: privateErrorText, param: privateErrorText, message: privateErrorText };
  await assert.rejects(api.acceptLiveSipSession({ sessionId: "live_error_private", instructions: "PRIVATE_BACKEND_ONLY", visibility: "private" }), /HTTP 400/);
  const hiddenError = fixture.logs.filter(row => row.message === "OpenAI Live HTTP Request Rejected").at(-1);
  assert.equal(hiddenError.data.code, "unknown"); assert.equal(hiddenError.data.param, "unknown");
  assert.equal(hiddenError.data.errorType, "unknown"); assert.ok(!JSON.stringify(hiddenError).includes(privateErrorText));
  fixture.apiError = { code: "credit_balance_exhausted", type: "invalid_request_error", message: "Insufficient credit balance." };
  await assert.rejects(api.createLiveWebRtcSession(createOptions), /credit_balance_exhausted/);
  assert.equal(fixture.logs.at(-1).data.hints.credit, true);
  fixture.apiError = { type: "invalid_request_error", message: "The SIP session cannot be accepted in its current state. " +
    "fake-test-key-do-not-use live_redaction_session https://private.example/token +4915112345678 " + '"private words should stay private"' };
  await assert.rejects(api.acceptLiveSipSession({ sessionId: "live_redaction_session", instructions: "PRIVATE_BACKEND_ONLY", visibility: "private" }), /HTTP 400/);
  const stateMessage = fixture.logs.at(-1).data.message;
  const priorProfile=process.env.LUKAS_MODEL_PRIVACY;
  const priorPolicy=process.env.LUKAS_ROUTE_POLICY;
  try {
    process.env.LUKAS_MODEL_PRIVACY="restricted";
    process.env.LUKAS_ROUTE_POLICY=JSON.stringify({speech:["openai-live:gpt-live-1"]});
    fixture.apiError = { type: "invalid_request_error", message: "Private account name" };
    await assert.rejects(api.acceptLiveSipSession({ sessionId: "live_redaction_session", instructions: "PRIVATE_BACKEND_ONLY", visibility: "private" }), /HTTP 400/);
    assert.equal(fixture.logs.at(-1).data.message,"[redacted]");
  } finally {
    if (priorProfile === undefined) delete process.env.LUKAS_MODEL_PRIVACY;
    else process.env.LUKAS_MODEL_PRIVACY=priorProfile;
    if (priorPolicy === undefined) delete process.env.LUKAS_ROUTE_POLICY;
    else process.env.LUKAS_ROUTE_POLICY=priorPolicy;
  }
  assert.match(stateMessage, /The SIP session cannot be accepted in its current state/);
  assert.doesNotMatch(stateMessage, /fake-test-key|live_redaction_session|private.example|491511|private words/);
  fixture.apiError = { type: "invalid_request_error", message: "Cannot start session: " + request.body.session.instructions };
  await assert.rejects(api.createLiveWebRtcSession(createOptions), /HTTP 400/);
  assert.ok(!fixture.logs.at(-1).data.message.includes(request.body.session.instructions));
  assert.match(fixture.logs.at(-1).data.message, /redacted/);
  fixture.apiError = { type: "invalid_request_error", message: "session ".repeat(200) };
  await assert.rejects(api.createLiveWebRtcSession(createOptions), /HTTP 400/);
  assert.ok(fixture.logs.at(-1).data.message.length <= 500);
  fixture.apiError = null;

  const endings = [];
  const phone = async (id) => {
    await api.acceptLiveSipSession({ sessionId: id, telefonKontextId: "context_" + id, instructions: "phone", visibility: "private", onTelefonEnd: async reason => endings.push(reason) });
    return socketFor(id);
  };
  const say = (s, delta) => s.emit({ type: "session.output_transcript.delta", event_id: "event_" + ++serial, delta, start_ms: serial * 10, end_ms: serial * 10 + 10 });
  assert.equal(api.fluestereLiveTelefon("context_goodbye", "Vorgemerkt vor Annahme.", true), "queued");
  process.env.LUKAS_TELEFON_LIVE_VOICE = "flitz";
  const farewell = await phone("goodbye");
  assert.equal(fixture.requests.find(r => r.url.endsWith("/goodbye/accept")).body.session.audio.output.voice, "flitz",
    "SIP must use the telephone-only German voice");
  delete process.env.LUKAS_TELEFON_LIVE_VOICE;
  assert.ok(farewell.sent.some(e => e.content?.includes("Vorgemerkt vor Annahme.")));

  say(farewell, "Vielen Dank. Tsch"); say(farewell, "üss!");
  input(farewell, "Warte, eine Frage noch.");
  assert.ok(![...timers.values()].some(t => t.milliseconds === 5000), "new caller speech cancels farewell");
  assert.equal(api.fluestereLiveTelefon("wrong_context", "private"), false);
  assert.equal(api.fluestereLiveTelefon("context_goodbye", "Frag nach Lieferung."), true);
  assert.ok(farewell.sent.some(e => e.content?.includes("Frag nach Lieferung.")));
  say(farewell, "Auf Wiederhören."); fire(5000); await settle();
  assert.ok(fixture.requests.some(r => r.url.endsWith("/goodbye/hangup")) || farewell.sent.some(e => e.type === "session.close"));
  assert.ok(endings.includes("verabschiedet"));
  assert.equal(api.fluestereLiveTelefon("context_goodbye", "late"), false);
  const mailbox = await phone("mailbox");
  assert.equal(fixture.requests.find(r => r.url.endsWith("/mailbox/accept")).body.session.audio.output.voice, "cedar",
    "SIP must fall back to the existing voice if no override is set");
  input(mailbox, "Ich habe meine Mailbox noch nicht abgehört.");
  assert.equal(mailbox.readyState, 1);
  input(mailbox, "Bitte hinterlassen Sie nach dem Signal"); input(mailbox, "ton eine Nachricht."); await settle();
  assert.ok(endings.includes("mailbox")); assert.equal(mailbox.readyState, 3);

  for (const [index, greeting] of [
    "Willkommen in der Vodafone-Mailbox von Max.",
    "Hier spricht der automatische Anrufbeantworter von Anna.",
    "Sie sind mit der Sprachbox von Max verbunden.",
    "Sie haben die Mobilbox von Max erreicht.",
    "Bitte hinterlassen Sie Ihre Nachricht nach dem Piep-Ton.",
    "Nach dem Signalton können Sie eine Nachricht hinterlassen.",
    "Ich bin gerade nicht erreichbar. Hinterlass mir bitte eine Nachricht.",
    "Your call has been forwarded to an automatic voice messaging system.",
    "Please leave your message after the beep.",
  ].entries()) {
    const line = await phone("announcement_" + index);
    const before = endings.length;
    const split = Math.floor(greeting.length / 2);
    input(line, greeting.slice(0, split));
    say(line, "Hallo, hier ist Lukas.");
    input(line, greeting.slice(split));
    await settle();
    assert.deepEqual(endings.slice(before), ["mailbox"], greeting);
    assert.equal(line.readyState, 3);
  }

  const normalHangup = await phone("normal_hangup");
  input(normalHangup, "Sie haben die Mailbox noch nicht eingerichtet. ");
  input(normalHangup, "Bitte hinterlassen Sie Ihre Nachricht bei meiner Kollegin. ");
  input(normalHangup, "Der Teilnehmer ist gerade nicht erreichbar. Bitte warten Sie.");
  say(normalHangup, "Willkommen in der Mailbox.");
  await settle();
  assert.equal(normalHangup.readyState, 1);
  const liveRow = { kontextId: "context_normal_hangup", ergebnis: "verbunden", createdAt: new Date(0) };
  assert.equal(api.aktuellerAnruf(liveRow).ergebnis, "verbunden", "An actual live session confirms an ongoing call");
  const endingsBeforeHangup = endings.length;
  normalHangup.emit({ type: "session.closed", reason: "remote_hangup" });
  normalHangup.emit({ type: "session.closed", reason: "remote_hangup" });
  await settle();
  assert.equal(endings.length, endingsBeforeHangup + 1, "Ordinary remote hangup persists the call ending exactly once");
  assert.equal(endings.at(-1), "provider_closed");
  assert.equal(api.aktuellerAnruf(liveRow).ergebnis, "unbekannt", "Hangup clears the live registry even before the database write completes");
  for (const visibility of ["public", "private"]) {
    const timersBeforePhone = new Set(timers.keys());
    const id = "unlimited_phone_" + visibility;
    await api.acceptLiveSipSession({ sessionId: id, instructions: "phone", visibility,
      onTelefonEnd: async reason => endings.push(reason) });
    const ongoing = socketFor(id);
    assert.ok(![...timers].some(([token, timer]) => !timersBeforePhone.has(token) &&
      [180_000, 1_800_000].includes(timer.milliseconds)), "SIP has no demo duration timer");
    await settle();
    assert.equal(ongoing.readyState, 1, "Serious phone calls stay connected beyond browser budgets");
    input(ongoing, "Ich bin Anna, das ist ein Testanruf."); await settle();
    assert.equal(ongoing.readyState, 1, "A test or identity claim does not hang up");
    ongoing.emit({ type: "session.closed", reason: "remote_hangup" }); await settle();
  }

  // Only a server-selected, configured owner contact can use tools over SIP.
  process.env.LUKAS_TELEFON_OWNER_CONTACT_ID = "7";
  const ownerPhoneCases = [
    { name: "owner", contactId: 7, contextId: "signed_owner_context", visibility: "private", allowTools: true, enabled: true },
    { name: "outgoing_owner", direction: "ausgehend", contactId: 7, contextId: "signed_context", visibility: "private", allowTools: true, enabled: false },
    { name: "other_private_contact", contactId: 8, contextId: "signed_other_context", visibility: "private", allowTools: true, enabled: false },
    { name: "no_owner_grant", contextId: "signed_context", visibility: "private", allowTools: true, enabled: false },
    { name: "unsigned", contactId: 7, visibility: "private", allowTools: true, enabled: false },
    { name: "public", contactId: 7, contextId: "signed_context", visibility: "public", allowTools: true, enabled: false },
    { name: "tools_denied", contactId: 7, contextId: "signed_context", visibility: "private", allowTools: false, enabled: false },
    { name: "strict", contactId: 7, contextId: "signed_context", visibility: "private", allowTools: true, strict: true, enabled: false },
    { name: "invalid_config", contactId: 7, contextId: "signed_context", visibility: "private", allowTools: true, configured: "7junk", enabled: false },
    { name: "missing_config", contactId: 7, contextId: "signed_context", visibility: "private", allowTools: true, configured: "", enabled: false },
  ];
  for (const test of ownerPhoneCases) {
    process.env.LUKAS_TELEFON_OWNER_CONTACT_ID = test.configured ?? "7";
    process.env.LUKAS_TELEFON_STRENG = test.strict ? "true" : "false";
    const sessionId = "live_owner_phone_" + test.name;
    await api.acceptLiveSipSession({
      sessionId, instructions: "OWNER_PRIVATE_BACKEND", visibility: test.visibility,
      telefonPeer: {nummer:"4915100000007",richtung:test.direction??"eingehend"},
      allowTools: test.allowTools, telefonKontextId: test.contextId, telefonOwnerContactId: test.contactId, telefonBusiness: true,
    });
    const active = socketFor(sessionId);
    input(active, "Lies deinen Code im Repository Lukas_autonom.");
    delegate(active, "read_code_" + test.name);
    await settle();
    const call = fixture.calls.at(-1);
    assert.equal(call.userText, "Lies deinen Code im Repository Lukas_autonom.");
    assert.equal(call.quelle, "telefon");
    assert.equal(call.telefonOwnerContactId, test.enabled ? test.contactId : undefined, "only verified owner identity reaches callback tools");
    if (test.enabled) {
      assert.equal(call.tools, undefined, "owner can delegate to the real backend toolset");
      assert.equal(call.systemPromptOverride, undefined, "owner context is built per task rather than replaced by a session snapshot");
      assert.ok(call.conversationId>0, "owner tools use a real dashboard conversation");
    } else assert.deepEqual(call.tools, [], test.name + " must not grant owner tools");
    const accept = fixture.requests.find(r => r.url.endsWith("/" + sessionId + "/accept"));
    assert.ok(!JSON.stringify(accept.body).includes("OWNER_PRIVATE_BACKEND"));
    if (test.enabled) {
      assert.match(accept.body.session.instructions, /PRIVATE OWNER-SITZUNG/);
      assert.match(accept.body.session.instructions, /lese_anfragen/);
      assert.match(accept.body.session.instructions, /Alle konkreten Aufgaben/);
      assert.doesNotMatch(accept.body.session.instructions, /Deine Aufgabe ist eine qualifizierte Anfrage/);
    } else assert.doesNotMatch(accept.body.session.instructions, /PRIVATE OWNER-SITZUNG/, test.name);
    const metricsQuestion = "Nenne mir die aktuellen Aufrufzahlen von MarktBB Köln und Beispiel Studio.";
    input(active, metricsQuestion); delegate(active, "website_metrics_" + test.name); await settle();
    const metricsCall = fixture.calls.at(-1);
    assert.equal(metricsCall.userText, metricsQuestion);
    assert.equal(metricsCall.telefonOwnerContactId, test.enabled ? test.contactId : undefined);
    if (test.enabled) assert.equal(metricsCall.tools, undefined, "owner metrics use the same backend tool catalogue as chat");
    else assert.deepEqual(metricsCall.tools, [], test.name + " cannot request private analytics tools");
    active.emit({ type: "session.closed", reason: "remote_hangup" });
  }
  process.env.LUKAS_TELEFON_OWNER_CONTACT_ID = "7";
  process.env.LUKAS_TELEFON_STRENG = "false";
  const ownerOptions = {instructions:"unused private snapshot",visibility:"private",allowTools:true,
    telefonOwnerContactId:7,telefonKontextId:"signed-owner-context",telefonPeer:{nummer:"4915100000007",richtung:"eingehend"}};
  let completeOwner;
  fixture.backend = () => new Promise(resolve => {completeOwner=resolve;});
  const deadlinesBefore=[...timers.values()].filter(t=>t.milliseconds===120000).length;
  const previousEnquiry = fixture.enquiry;
  await api.acceptLiveSipSession({...ownerOptions,sessionId:"owner_long_job"});
  const longSocket=socketFor("owner_long_job");input(longSocket,"Bearbeite das Repository vollständig.");delegate(longSocket,"long_owner_work");await settle();
  const longCall=fixture.calls.at(-1);
  assert.equal(fixture.enquiry, previousEnquiry, "A verified owner session never opens a customer inquiry or sends storage notices");
  assert.ok(!longSocket.sent.some(e => String(e.content).includes("Gesprächsnotiz")));
  assert.equal([...timers.values()].filter(t=>t.milliseconds===120000).length,deadlinesBefore,"verified owner work has dashboard budget rather than phone two-minute deadline");
  longSocket.emit({type:"session.closed",reason:"remote_hangup"});await settle();
  assert.equal(longCall.signal.aborted,false,"hangup does not revoke an already accepted owner task");
  completeOwner("Das vollständige Ergebnis liegt im Dashboard.");await settle();
  assert.ok(!longSocket.sent.some(e=>e.type==="session.commentary.append"&&String(e.content).includes("vollständige Ergebnis")),"no stale audio after hangup");
  fixture.backend=options=>new Promise((_,reject)=>options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true}));
  await api.acceptLiveSipSession({...ownerOptions,sessionId:"owner_stop_job"});
  const stopSocket=socketFor("owner_stop_job");input(stopSocket,"Recherchiere die Quellen.");delegate(stopSocket,"owner_work_to_stop");await settle();
  const stoppingCall=fixture.calls.at(-1),callsBeforeStop=fixture.calls.length;
  input(stopSocket,"Stopp.");delegate(stopSocket,"owner_stop");await settle();
  assert.equal(stoppingCall.signal.aborted,true,"actual owner words stop active work");assert.equal(fixture.calls.length,callsBeforeStop,"stop does not become another backend task");
  const stopReplies=stopSocket.sent.filter(e=>e.type==='session.commentary.append').map(e=>String(e.content)).join('\n');
  assert.doesNotMatch(stopReplies,/Zeitlimit|konnte nicht vollständig abgeschlossen/,'An explicit stop is not reported as a deadline or backend failure');
  stopSocket.emit({type:"session.closed",reason:"remote_hangup"});await settle();
  fixture.backend=null;fixture.ownerCreateError=true;
  await api.acceptLiveSipSession({...ownerOptions,sessionId:"owner_db_failure"});
  const failedOwnerSocket=socketFor("owner_db_failure"),beforeOwnerFailure=fixture.calls.length;
  input(failedOwnerSocket,"Sende die E-Mail.");delegate(failedOwnerSocket,"owner_must_persist");await settle();
  assert.equal(fixture.calls.length,beforeOwnerFailure,"private persistence failure cannot fall back to a synthetic tool scope");
  failedOwnerSocket.emit({type:"session.closed",reason:"remote_hangup"});fixture.ownerCreateError=false;
  console.log("PASS owner SIP parity: incoming-only gate, durable task scope, shared backend, work beyond audio hangup, explicit stop and persistence failure isolation.");
  delete process.env.LUKAS_TELEFON_OWNER_CONTACT_ID;
  delete process.env.LUKAS_TELEFON_STRENG;

  const sipOptions = { telefonPeer: {nummer: "4915100000001", richtung: "eingehend"}, sessionId: "live_phone_ok", instructions: "PHONE_PRIVATE_BACKEND", visibility: "private", allowTools: true,
    initialCommentary: "Rufe Mazhar wegen Teleson an. Sage, du kommst von Kamil. Erwähne KI nur auf direkte Nachfrage und antworte dann ehrlich." };
  await api.acceptLiveSipSession({ sessionId: "business_inbound", telefonBusiness: true,
    telefonPeer: { nummer: "4915100000002", richtung: "eingehend" }, visibility: "public", allowTools: false, instructions: "business" });
  const businessAccept = fixture.requests.find(r => r.url.endsWith("/business_inbound/accept"));
  const business = businessAccept.body.session.instructions;
  assert.match(business, /EINGEHENDER GESCHÄFTSANRUF BEI ANNA BEISPIEL/);
  assert.ok(business.includes("Hallo, hier ist Lukas, der KI-Assistent von Anna Beispiel. Wie kann ich Ihnen helfen?"), "Inbound SIP receives business assistant greeting before first speech");
  assert.ok(!business.includes("der Assistent von Anna Beispiel. Wie"), "Inbound SIP has no greeting without the AI notice");
  assert.ok(business.includes("EINWANDBEHANDLUNG"), "Inbound business calls get the shared sales playbook");
  assert.match(business, /Bei direkter Nachfrage antworte wahrheitsgemäß/);
  assert.match(business, /Issa Hareb/, "the creator is named even to strangers");
  assert.doesNotMatch(business, /\{\{BETREIBER/, "no unresolved placeholder reaches the voice model");
  assert.doesNotMatch(business, /Beispiel Studio|MarktBB|RaidRadar/i, "no operator-specific facts are baked into the code");
  assert.match(businessAccept.body.session.instructions, /Ich möchte eine Website/);
  assert.equal(fixture.enquiry.number, "4915100000002");
  const businessSocket = fixture.sockets.at(-1);
  businessSocket.emit({ type: "session.input_transcript.delta", event_id: "business_words", delta: "Ich möchte eine Website", start_ms: 0, end_ms: 100 });
  assert.equal(fixture.enquiry.parts.length, 1);
  const businessNote=fixture.enquiry;
  const storedNotice="Technische Bestätigung: Die bisherige interne Gesprächsnotiz ist gespeichert.";
  businessNote.acknowledge(storedNotice);
  businessNote.acknowledge(storedNotice);
  const noteEvents=businessSocket.sent.filter(e=>e.type==="session.thinking.append" && String(e.content).includes("Interner Speicherstatus"));
  assert.equal(noteEvents.length,1,"identical reception status is not injected repeatedly");
  assert.match(noteEvents[0].content,/Nicht unaufgefordert vorlesen/);
  // A sales example in the instructions, a time value and a caller
  // number cannot substantiate a quote. Only the approved price can.
  assert.match(business, /400 €/);
  assert.match(business, /890 EUR/);
  const claims = [
    ["Standard 890 EUR. ", []],
    ["Das Paket kostet 400 €. ", ["400"]],
    ["Die Lieferzeit beträgt 890 Tage. ", ["890"]],
    ["Standard 890 USD. ", ["890"]],
  ];
  for (const [phrase] of claims) {
    businessSocket.emit({ type: "session.output_transcript.delta", event_id: "reply_" + ++serial,
      delta: phrase, start_ms: serial * 10, end_ms: serial * 10 + 9 });
  }
  await settle();
  assert.deepEqual((fixture.findings ?? []).map(({channel, numbers, replaced}) => [channel, numbers, replaced]),
    claims.filter(([,missing]) => missing.length).map(([,missing]) => ["telefon", missing, false]));
  businessSocket.emit({ type: "session.closed", reason: "remote_hangup" });
  assert.equal(fixture.enquiry.closed, 1);
  // Other SIP peers get notes, independently of reception mode and direction.
  for (const [direction, visibility] of [["ausgehend", "public"], ["eingehend", "private"]]) {
    const id="note_"+direction+visibility;
    await api.acceptLiveSipSession({sessionId:id,telefonPeer:{nummer:"4915100000088",richtung:direction},visibility,instructions:"test"});
    const note=fixture.enquiry;assert.equal(note.id,id);
    input(socketFor(id),"Ich möchte Unterlagen bekommen.");await settle();
    assert.ok(note.parts.some(p=>p.text.includes("Unterlagen")));
    socketFor(id).emit({type:"session.closed",reason:"remote_hangup"});await settle();
    assert.equal(note.closed,1,"outgoing and private calls finalize their own note");
  }
  for (const number of ["", "anonymous", "000000", "123"]) {
    const id = "anonymous_business_" + (number || "empty");
    await api.acceptLiveSipSession({ sessionId: id, telefonBusiness: true,
      telefonPeer: { nummer: number, richtung: "eingehend" }, visibility: "public", allowTools: false, instructions: "business" });
    const accepted = fixture.requests.find(r => r.url.endsWith("/" + id + "/accept"));
    assert.match(accepted.body.session.instructions, /KEINE nutzbare Rufnummer/);
    assert.match(accepted.body.session.instructions, /Rückrufnummer oder E-Mail-Adresse/);
    assert.match(accepted.body.session.instructions, /Testanruf.*KEIN/s);
    socketFor(id).emit({ type: "session.closed", reason: "remote_hangup" }); await settle();
  }

  fixture.memoryClosed.length = 0; fixture.memoryParts.length = 0;
  const beforeSip = fixture.calls.length;
  await Promise.all([api.acceptLiveSipSession(sipOptions), api.acceptLiveSipSession(sipOptions)]);
  const accepts = fixture.requests.filter((r) => r.url.endsWith("/live_phone_ok/accept"));
  assert.match(JSON.stringify(accepts[0].body.session.input), /ARCHIVE_SAMSTAG/);
  assert.equal(fixture.memoryPeer.peer.nummer, "4915100000001");
  assert.equal(accepts.length, 1); assert.equal(accepts[0].body.session.type, "live");
  assert.equal(accepts[0].body.session.client, undefined);
  assert.deepEqual(accepts[0].body.session.audio, { output: { voice: "cedar" } });
  const sipSocket = socketFor("live_phone_ok");
  assert.ok(accepts[0].body.session.instructions.includes("Backchannel policy:"));
  assert.ok(accepts[0].body.session.instructions.includes("Interruption policy:"));
  assert.ok(!JSON.stringify(accepts[0].body.session).includes("PHONE_PRIVATE_BACKEND"), "private backend context remains private");
  assert.equal(accepts[0].body.session.input[0].role, "developer");
  assert.ok(accepts[0].body.session.input[0].content[0].text.includes(sipOptions.initialCommentary), "entire brief is present at accept");
  assert.equal(sipSocket.sent.length, 0, "no competing context or greeting during attachment replay");
  fire(2500); await settle();
  const greeting = sipSocket.sent.filter((e) => e.type === "session.instructions.append" && e.delegation_id === null);
  assert.equal(greeting.length, 1, "phone startup must trigger exactly one greeting instruction");
  assert.match(greeting[0].content, /genau einmal/);
  assert.match(greeting[0].content, /jetzt sofort auf Deutsch/);
  assert.match(greeting[0].content, /Warte nicht/);
  // A sideband may never replay session.started. Acceptance and attachment
  // already initialized this SIP session, so its greeting must not wait for it.
  sipSocket.emit({ type: "session.started", session: { id: sipOptions.sessionId } });
  assert.equal(sipSocket.sent.filter(event => event.type === "session.instructions.append").length, 1);
  sipSocket.emit({ type: "session.instructions.appended", client_event_id: "not_the_greeting" });
  assert.equal(fixture.logs.filter(row => row.data.sessionId === sipOptions.sessionId && row.data.phase === "phone_greeting_accepted").length, 0);
  sipSocket.emit({ type: "session.instructions.appended", client_event_id: greeting[0].event_id });
  sipSocket.emit({ type: "session.instructions.appended", client_event_id: greeting[0].event_id });
  const ackLogs = fixture.logs.filter(row => row.data.sessionId === sipOptions.sessionId && row.data.phase === "phone_greeting_accepted");
  assert.equal(ackLogs.length, 1, "matched acknowledgment is recorded once, separately from local send");
  assert.ok(ackLogs[0].data.acknowledgmentDelayMs >= 0);
  sipSocket.emit({ type: "session.input_audio.append", audio: "AAA=" });
  sipSocket.emit({ type: "session.output_audio.delta", delta: "AAA=", start_ms: 0, end_ms: 1 });
  say(sipSocket, "Hallo, hier ist Lukas.");
  const quietBrief = sipSocket.sent.filter((e) => e.type === "session.thinking.append" && e.delegation_id === null);
  assert.equal(quietBrief.length, 0, "startup context must not be streamed after speech can already begin");
  assert.equal(sipSocket.sent.some((e) => e.type === "session.commentary.append" && e.delegation_id === null), false,
    "private/startup context must never be injected as speakable commentary");
  assert.equal(fixture.calls.length, beforeSip);
  input(sipSocket, "Wie lautet die öffentliche Adresse?"); delegate(sipSocket, "phone_one"); await settle();
  assert.deepEqual(fixture.calls.at(-1).tools, []); assert.equal(fixture.calls.at(-1).userText, "Wie lautet die öffentliche Adresse?");
  assert.match(fixture.calls.at(-1).systemPromptOverride, /ARCHIVE_SAMSTAG/);
  assert.ok(fixture.memoryParts.some(p => p.text === "Wie lautet die öffentliche Adresse?"));
  sipSocket.emit({ type: "session.closed", reason: "remote_hangup", usage: { seconds: 3 } });
  assert.deepEqual(fixture.memoryClosed, [{id: "live_phone_ok", complete: true}]);
  const startupLog = fixture.logs.find(row => row.data.sessionId === sipOptions.sessionId && row.message === "GPT Live Session Ended");
  for (const key of ["greetingSentMs", "greetingAcceptedMs", "firstInputAudioEventMs", "firstOutputAudioEventMs", "firstInputTranscriptMs", "firstOutputTranscriptMs"]) {
    assert.equal(typeof startupLog.data.phoneStartup[key], "number", key + " is content-free timing");
  }
  assert.equal(startupLog.data.phoneStartup.firstOutputSignalMs, null, "digital silence is not evidence of speech");
  assert.ok(!JSON.stringify(startupLog.data.phoneStartup).includes("Hallo"));
  await assert.rejects(api.acceptLiveSipSession(sipOptions), (error) => error.accepted === true);
  assert.equal(fixture.requests.filter((r) => r.url.endsWith("/live_phone_ok/accept")).length, 1);
  // Backend-only prompt construction must not delay SIP acceptance/greeting.
  let lazyLoads = 0, releaseLazy;
  const lazyPrompt = new Promise(resolve => { releaseLazy = resolve; });
  await api.acceptLiveSipSession({ ...sipOptions, sessionId: "live_lazy_context", instructions: () => {
    lazyLoads++; return lazyPrompt;
  } });
  const lazySocket = socketFor("live_lazy_context");
  assert.equal(lazyLoads, 0, "backend instructions stay lazy during acceptance");
  fire(2500);
  assert.ok(lazySocket.sent.some(event => event.type === "session.instructions.append"));
  const beforeLazy = fixture.calls.length;
  input(lazySocket, "Lies deinen Code."); delegate(lazySocket, "lazy_one"); await settle();
  assert.equal(lazyLoads, 1); assert.equal(fixture.calls.length, beforeLazy, "backend waits for its private context");
  releaseLazy("LAZY_BACKEND_CONTEXT"); await settle();
  assert.equal(fixture.calls.length, beforeLazy + 1);
  assert.ok(fixture.calls.at(-1).systemPromptOverride.startsWith("LAZY_BACKEND_CONTEXT"));
  input(lazySocket, "Prüfe die nächste Datei."); delegate(lazySocket, "lazy_two"); await settle();
  assert.equal(lazyLoads, 1, "resolved context is shared across delegated turns");
  lazySocket.emit({ type: "session.closed" });

  let rejectedLoads = 0;
  await api.acceptLiveSipSession({ ...sipOptions, sessionId: "live_lazy_reject", instructions: async () => {
    rejectedLoads++; throw new Error("PRIVATE_PROMPT_FAILURE");
  } });
  const rejectSocket = socketFor("live_lazy_reject"), beforeRejected = fixture.calls.length;
  input(rejectSocket, "Erster Auftrag."); delegate(rejectSocket, "reject_one"); await settle();
  input(rejectSocket, "Zweiter Auftrag."); delegate(rejectSocket, "reject_two"); await settle();
  assert.equal(rejectedLoads, 1, "rejected lazy context is cached too");
  assert.equal(fixture.calls.length, beforeRejected);
  assert.ok(!JSON.stringify(fixture.logs).includes("PRIVATE_PROMPT_FAILURE"));
  rejectSocket.emit({ type: "session.closed" });

  let releaseCancelledPrompt;
  await api.acceptLiveSipSession({ ...sipOptions, sessionId: "live_lazy_cancel", instructions: () =>
    new Promise(resolve => { releaseCancelledPrompt = resolve; }) });
  const cancelledPromptSocket = socketFor("live_lazy_cancel"), beforeLatePrompt = fixture.calls.length;
  input(cancelledPromptSocket, "Arbeite."); delegate(cancelledPromptSocket, "lazy_cancel"); await settle();
  cancelledPromptSocket.emit({ type: "session.closed", reason: "remote_hangup" });
  releaseCancelledPrompt("LATE_CONTEXT"); await settle();
  assert.equal(fixture.calls.length, beforeLatePrompt, "late context after hangup cannot start work");
  assert.equal(cancelledPromptSocket.sent.some(event => event.delegation_id === "lazy_cancel"), false);

  // Real calls delivered first speech after 1.2-1.7 seconds. A 250 ms fallback
  // was already in flight then and could restart that speech on acknowledgement.
  await api.acceptLiveSipSession({ ...sipOptions, sessionId: "live_delayed_greeting" });
  const delayedGreeting = socketFor("live_delayed_greeting");
  assert.ok(![...timers.values()].some(t => t.milliseconds === 250));
  assert.ok([...timers.values()].some(t => t.milliseconds === 2500));
  delayedGreeting.emit({ type: "session.output_audio.delta", delta: Buffer.from([1, 0]).toString("base64"), start_ms: 1200, end_ms: 1201 });
  assert.ok(![...timers.values()].some(t => t.milliseconds === 2500));
  assert.equal(delayedGreeting.sent.some(e => e.type === "session.instructions.append"), false);
  delayedGreeting.emit({ type: "session.closed" });

  // Reflected audio precedes text. Reissuing instructions must not cut it off.
  const silentPcm = Buffer.alloc(4800), audiblePcm = Buffer.from(silentPcm);
  audiblePcm.writeInt16LE(1200, 0);
  const audioStartupCases = [
    { name: "silent_timed", delta: silentPcm.toString("base64"), timing: { start_ms: 0, end_ms: 100 }, audible: false },
    { name: "audible_timed", delta: audiblePcm.toString("base64"), timing: { start_ms: 0, end_ms: 100 }, audible: true },
    { name: "silent_untimed", delta: silentPcm.toString("base64"), timing: {}, audible: false },
    { name: "audible_untimed", delta: audiblePcm.toString("base64"), timing: {}, audible: true },
    { name: "empty", delta: "", timing: {}, audible: false },
    { name: "invalid_base64", delta: "not valid PCM!", timing: {}, audible: false },
    { name: "odd_pcm_byte", delta: "AQ==", timing: {}, audible: false },
    { name: "noncanonical", delta: "AB==", timing: {}, audible: false },
  ];
  for (const test of audioStartupCases) {
    const sessionId = "live_phone_audio_" + test.name;
    await api.acceptLiveSipSession({ ...sipOptions, sessionId });
    const active = socketFor(sessionId);
    const fallback = [...timers.values()].find(timer => timer.milliseconds === 2500);
    assert.ok(fallback, "greeting fallback starts pending");
    active.emit({ type: "session.output_audio.delta", delta: test.delta, ...test.timing });
    assert.equal([...timers.values()].some(timer => timer.milliseconds === 2500), !test.audible,
      test.name + ": only valid nonzero PCM cancels the pending greeting");
    if (!test.audible) fire(2500);
    else fallback.callback(); // An already queued callback must also respect observed audio.
    await settle();
    assert.equal(active.sent.filter(event => event.type === "session.instructions.append").length, test.audible ? 0 : 1,
      test.name + ": do not interrupt output or suppress the greeting on digital silence");
    if (test.audible) {
      active.close(1006); await settle(); fire(500); await settle();
      const recovered = socketFor(sessionId);
      recovered.emit({ type: "session.output_audio.delta", delta: test.delta, start_ms: 9000, end_ms: 9100 });
      assert.equal(recovered.sent.some(event => event.type === "session.instructions.append"),false);
      recovered.emit({ type: "session.closed", reason: "remote_hangup" });
    } else active.emit({ type: "session.closed", reason: "remote_hangup" });
    const closeLog = fixture.logs.find(entry => entry.data.sessionId === sessionId && entry.message === "GPT Live Session Ended");
    assert.ok(closeLog);
    if (test.audible) {
      assert.equal(closeLog.data.reflectedOutput.segments,2);
      assert.equal(closeLog.data.reflectedOutput.timelineGaps,0,"reconnect must not invent media gaps");
    }
    if (test.delta.length > 100) assert.equal(JSON.stringify(fixture.logs.filter(row=>row.data.sessionId===sessionId)).includes(test.delta), false, "audio payload never enters logs");
  }
  // A first word arriving during sideband replay must cancel the extra greeting.
  for (const role of ["user", "assistant"]) {
    const sessionId = "live_phone_already_" + role;
    await api.acceptLiveSipSession({ ...sipOptions, sessionId });
    const active = socketFor(sessionId);
    active.emit({ type: role === "user" ? "session.input_transcript.delta" : "session.output_transcript.delta",
      event_id: "first_" + role, delta: "Hallo", start_ms: 0, end_ms: 100 });
    assert.ok(![...timers.values()].some(timer => timer.milliseconds === 2500), "speech cancels pending greeting");
    assert.equal(active.sent.some(event => event.type === "session.instructions.append"), false);
    active.emit({ type: "session.closed" });
  }
  const longBrief = "Auftrag Anfang " + "ä".repeat(1800) + " AUFTRAG_ENDE";
  await api.acceptLiveSipSession({ ...sipOptions, sessionId: "live_phone_long_brief", initialCommentary: longBrief });
  const longAccept = fixture.requests.find(r => r.url.endsWith("/live_phone_long_brief/accept"));
  assert.ok(longAccept.body.session.input[0].content[0].text.endsWith("AUFTRAG_ENDE"), "do not truncate startup to four streamed chunks");
  socketFor("live_phone_long_brief").emit({ type: "session.closed" });
  assert.ok(![...timers.values()].some(timer => timer.milliseconds === 2500), "close cancels pending greeting");
  fixture.failSockets = 1;
  await assert.rejects(api.acceptLiveSipSession({ ...sipOptions, sessionId: "live_phone_attach_failure" }), (error) => error.accepted === true);
  assert.ok(fixture.requests.some((r) => r.url.endsWith("/live_phone_attach_failure/hangup")));
  await assert.rejects(api.acceptLiveSipSession({ ...sipOptions, sessionId: "live_phone_attach_failure" }), (error) => error.accepted === true);
  assert.equal(fixture.requests.filter((r) => r.url.endsWith("/live_phone_attach_failure/accept")).length, 1);
  await api.rejectLiveSipSession("live_phone_rejected"); assert.deepEqual(fixture.requests.at(-1).body, { status_code: 603 });

  // Keep an owner voice session open while four external phone conversations
  // run. One slow backend turn must not block or contaminate another call.
  const ownerDuringCalls = await api.createLiveWebRtcSession(createOptions);
  const parallelIds = ["live_parallel_a", "live_parallel_b", "live_parallel_c", "live_parallel_d"];
  await Promise.all(parallelIds.map((sessionId, index) => api.acceptLiveSipSession({
    sessionId, instructions: `CALL_CONTEXT_${index}`, visibility: "public",
    initialCommentary: `Auftrag ${index}`,
  })));
  let releaseSlowCall;
  fixture.backend = (options) => options.userText === "Frage 0"
    ? new Promise(resolve => { releaseSlowCall = () => resolve("Antwort 0"); })
    : Promise.resolve(options.userText.replace("Frage", "Antwort"));
  const beforeParallelWork = fixture.calls.length;
  for (const [index, id] of parallelIds.entries()) {
    input(socketFor(id), `Frage ${index}`);
    delegate(socketFor(id), "same_id_in_separate_sessions");
  }
  await settle();
  const parallelWork = fixture.calls.slice(beforeParallelWork);
  assert.equal(parallelWork.length, 4);
  assert.equal(new Set(parallelWork.map(call => call.conversationId)).size, 4);
  for (const [index, id] of parallelIds.entries()) {
    const work = parallelWork.find(call => call.userText === `Frage ${index}`);
    assert.ok(work.systemPromptOverride.startsWith(`CALL_CONTEXT_${index}`));
    assert.deepEqual(work.tools, []);
    for (const other of [0, 1, 2, 3].filter(value => value !== index)) {
      assert.ok(!JSON.stringify(work.history).includes(`Frage ${other}`));
    }
    const replies = socketFor(id).sent.filter(event => event.delegation_id === "same_id_in_separate_sessions");
    assert.equal(replies.map(event => event.content).join(""), index === 0 ? "" : `Antwort ${index}`);
  }
  const beforeOverflow = fixture.requests.length;
  const fifthCall = { sessionId: "live_parallel_e", instructions: "Fifth call", visibility: "public" };
  await assert.rejects(api.acceptLiveSipSession(fifthCall), /belegt/);
  assert.equal(fixture.requests.length, beforeOverflow, "Public capacity is enforced before another remote accept");
  releaseSlowCall(); await settle(); fixture.backend = null;
  assert.equal(socketFor(parallelIds[0]).sent.filter(event => event.delegation_id === "same_id_in_separate_sessions")
    .map(event => event.content).join(""), "Antwort 0");
  socketFor(parallelIds[0]).emit({ type: "session.closed" });
  await api.acceptLiveSipSession(fifthCall);
  assert.equal(socketFor(ownerDuringCalls.sessionId).readyState, 1, "Owner session stays open");
  for (const id of [...parallelIds.slice(1), fifthCall.sessionId]) socketFor(id).emit({ type: "session.closed" });
  await api.closeLiveSession(ownerDuringCalls.sessionId, ownerDuringCalls.closeToken);
  console.log("Parallel SIP regressions passed: isolated calls, independent backend turns and shared public capacity.");

  // Cancellation during the budget await must not send a new create request.
  const beforeCancelled = fixture.requests.length;
  const early = new AbortController();
  const stopped = api.createLiveWebRtcSession({ ...createOptions, visibility: "public", connectionSignal: early.signal });
  early.abort();
  await assert.rejects(stopped, { name: "AbortError" });
  assert.equal(fixture.requests.length, beforeCancelled);

  // The provider may already own the session. Read the identifier, then
  // close it even if the browser leaves before the POST has returned.
  const late = new AbortController();
  const usualFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (...args) => {
      const result = await usualFetch(...args);
      late.abort();
      return result;
    };
    await assert.rejects(api.createLiveWebRtcSession({
      ...createOptions, visibility: "public", connectionSignal: late.signal,
    }), { name: "AbortError" });
  } finally { globalThis.fetch = usualFetch; }
  const createdThenClosed = fixture.requests.slice(beforeCancelled);
  assert.equal(createdThenClosed.length, 1, "Only the handshake uses HTTP");
  assert.match(createdThenClosed[0].url, /\/live\/sessions$/);
  const abandonedId = "opaque_session_" + fixture.sequence;
  assert.deepEqual(socketFor(abandonedId).sent.map(event => event.type), ["session.close"]);
  const closed = fixture.logs.find(entry => entry.data.sessionId === abandonedId && entry.message === "GPT Live Session Ended");
  assert.equal(closed.data.requestedCloseReason, "setup_failed");
  assert.equal(closed.data.providerCloseReason, "close_requested");
  console.log("Public WebRTC cancellation passed before and after the provider request.");

  const shutdownSession = await api.createLiveWebRtcSession(createOptions);
  // Shutdown must wait for a still-pending create and its remote cleanup.
  const originalFetch = globalThis.fetch; let releaseCreate;
  globalThis.fetch = (url, options) => new Promise(resolve => { releaseCreate = () => resolve(originalFetch(url, options)); });
  const pendingCreate = api.createLiveWebRtcSession(createOptions);
  let shutdownFinished = false;
  const shutdown = api.shutdownLiveSessions().then(() => { shutdownFinished = true; });
  await settle(); assert.equal(shutdownFinished, false);
  globalThis.fetch = originalFetch; releaseCreate();
  await assert.rejects(pendingCreate, /startet gerade neu/);
  await shutdown; await settle();
  assert.equal(socketFor(shutdownSession.sessionId).readyState, 3);
  await assert.rejects(api.createLiveWebRtcSession(createOptions), /startet gerade neu/);
  assert.equal(timers.size, 0);
  console.log("GPT Live regressions passed: protocol, privacy, delegation offsets, cancellation, limits and SIP idempotency.");
} finally {
  await api?.shutdownLiveSessions();
  globalThis.fetch = previous.fetch; globalThis.setTimeout = previous.setTimeout; globalThis.clearTimeout = previous.clearTimeout;
  for (const key of envKeys) { if (savedEnv[key] === undefined) delete process.env[key]; else process.env[key] = savedEnv[key]; }
  delete globalThis.__liveSessionTest; await rm(directory, { recursive: true, force: true });
}

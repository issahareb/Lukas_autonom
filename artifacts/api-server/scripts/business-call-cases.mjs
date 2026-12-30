// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { generateKeyPairSync, sign } from "node:crypto";
import assert from "node:assert/strict";
import { once, EventEmitter } from "node:events";
import { WebSocket } from "ws";

export function signedProvider() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  process.env.TELNYX_PUBLIC_KEY = publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("base64");
  return path => {
    const timestamp = String(Math.floor(Date.now()/1000));
    const signature = sign(null, Buffer.from(timestamp + "|wss://lukas.example.test" + path), privateKey).toString("base64");
    return { "telnyx-timestamp": timestamp, "telnyx-signature-ed25519": signature };
  };
}

export async function checkBusinessCall(m, base, sockets) {
  const saved = { ...process.env };
  const path = base + "/api/lukas/telefon/business-call";
  const request = () => fetch(path, { method: "POST", headers: { Authorization: "Bearer test-owner" }, signal: AbortSignal.timeout(6000) });
  const headersFor = signedProvider();
  const connect = async (url, headers = headersFor(url)) => {
    const ws = new WebSocket(base.replace("http:", "ws:") + url, { headers });
    sockets.push(ws);
    await once(ws, "open");
    return ws;
  };
  const start = { event: "start", stream_id: "stream-1", start: { call_control_id: "v3:private",
    media_format: { encoding: "PCMU", sample_rate: 8000, channels: 1 } } };
  const audio = { event: "media", stream_id: "stream-1", media: { track: "inbound_track", payload: "AAAB", chunk: "1", timestamp: "4000000000" } };
  const extract = xml => xml.match(/url="wss:\/\/lukas.example.test(\/api\/telefon\/business-audio\?ticket=[a-f0-9]{64})"/)[1];
  try {
    delete process.env.LUKAS_BUSINESS_CALL;
    delete process.env.RAILWAY_REPLICA_COUNT;
    assert.equal((await request()).status, 404);
    Object.assign(process.env, { LUKAS_BUSINESS_CALL: "true", TELNYX_NUMMER: "+492010000000", TELNYX_APP_ID: "unit",
      OPENAI_WEBHOOK_SECRET: "unit", LUKAS_TELEFON_ANBIETER: "telnyx", RAILWAY_REPLICA_COUNT: "2" });
    assert.equal(m.businessCallEnabled(), false);
    delete process.env.RAILWAY_REPLICA_COUNT;
    delete process.env.LUKAS_BUSINESS_CALL;
    assert.equal(m.businessCallEnabled(), false);
    process.env.LUKAS_BUSINESS_CALL = "1";
    assert.equal(m.businessCallEnabled(), false);
    process.env.LUKAS_BUSINESS_CALL = "true";
    assert.equal((await fetch(path, { method:"POST" })).status, 401);
    process.env.LUKAS_PUBLIC_URL = "http://insecure.example";
    assert.equal((await request()).status, 503);
    process.env.LUKAS_PUBLIC_URL = "https://lukas.example.test";
    assert.equal(m.claimBusinessCall("unknown"), undefined);
    const res = await request();
    assert.equal(res.status, 200);
    assert.match(res.headers.get("cache-control"), /private, no-store/);
    const reader = res.body.getReader();
    let pending = "";
    async function read() {
      while (!pending.includes("\n")) {
        const { done, value } = await reader.read();
        assert.equal(done, false);
        pending += Buffer.from(value).toString();
      }
      const lines = pending.split("\n");
      pending = lines.slice(1).join("\n");
      return JSON.parse(lines[0]);
    }
    assert.deepEqual(await read(), { type: "ready" });
    assert.equal((await request()).status, 409);
    assert.match(m.claimBusinessCall(""), /Hangup/);
    const xml = m.claimBusinessCall("v3:private");
    assert.equal(xml, m.claimBusinessCall("v3:private"));
    assert.match(xml, /track="inbound_track" codec="PCMU" enableReconnect="false"/);
    assert.doesNotMatch(xml, /v3:private|test-owner|Dial|Record/);
    assert.equal(m.claimBusinessCall("second"), undefined);
    await assert.rejects(connect("/api/telefon/business-audio"));
    await assert.rejects(connect("/api/telefon/business-audio?ticket=wrong"));
    const url = extract(xml);
    await assert.rejects(connect(url, {}));
    await assert.rejects(connect(url, headersFor(url + "changed")));
    const ws = await connect(url);
    await assert.rejects(connect(url));
    ws.send(JSON.stringify({ event: "connected" }));
    ws.send(JSON.stringify(start));
    assert.deepEqual(await read(), { type: "format", codec: "PCMU", streamId: "private" });
    ws.send(JSON.stringify(audio));
    ws.send(JSON.stringify({ ...audio, media: { ...audio.media, chunk: "2", timestamp: "4000000160" } }));
    const first = await read(), second = await read();
    assert.deepEqual(first, { type: "audio", track: "inbound", chunk: 1, payload: "AAAB", timestamp: first.timestamp, streamId: "private" });
    assert.ok(Math.abs(second.timestamp - first.timestamp - 20) < 1e-6, "SSE uses ms, not ticks");
    ws.send('{"event":"stop"}');
    assert.deepEqual(await read(), { type: "end", reason: "done" });
    assert.equal((await reader.read()).done, true);
    assert.match(m.claimBusinessCall("v3:private"), /Hangup/);
    const abort = await request();
    const waiting = await connect(extract(m.claimBusinessCall("abort")));
    const closed = once(waiting, "close");
    await abort.body.cancel();
    await closed;
    assert.match(m.claimBusinessCall("abort"), /Hangup/);
    const key = "a".repeat(64), other = "b".repeat(64);
    const replay = (method, secret = key, auth = "Bearer test-owner") => fetch(path + "/replay", {
      method, headers: { Authorization: auth, "X-Replay-Key": secret }, signal: AbortSignal.timeout(6000),
    });
    for (const verb of ["POST", "GET", "DELETE"]) {
      assert.equal((await replay(verb, key, "Bearer other")).status, 401);
      assert.equal((await replay(verb, "")).status, 400);
      assert.equal((await replay(verb, "x".repeat(64))).status, 400);
    }
    assert.equal((await replay("GET")).status, 404);
    assert.equal((await replay("POST")).status, 202);
    assert.equal((await replay("POST", other)).status, 409);
    assert.equal((await replay("GET", other)).status, 404);
    assert.equal((await replay("DELETE", other)).status, 404);
    assert.deepEqual(await (await replay("GET")).json(), {state:"waiting"});
    const call = await connect(extract(m.claimBusinessCall("saved")));
    assert.deepEqual(await (await replay("GET")).json(), {state:"receiving"});
    call.send(JSON.stringify({...start,start:{...start.start,call_control_id:"saved"}}));
    for (const [chunk,payload] of [[2,"/38="],[1,"AIA="],[1,"/38="]]) {
      call.send(JSON.stringify({...audio,media:{...audio.media,chunk,payload}}));
    }
    const ended = once(call,"close");
    call.send('{"event":"stop"}');
    await ended;
    assert.equal((await replay("GET", other)).status, 404);
    assert.equal((await replay("POST", other)).status, 409);
    const result = await replay("GET");
    assert.equal(result.status, 200);
    assert.match(result.headers.get("cache-control"),/private, no-store/);
    assert.equal(result.headers.get("content-type"),"audio/wav");
    assert.equal(result.headers.get("x-audio-silent"),"false");
    assert.ok(Number(result.headers.get("x-remaining-ms")) > 290000);
    const wav = Buffer.from(await result.arrayBuffer());
    assert.equal(wav.toString("ascii",0,4),"RIFF");
    assert.equal(wav.toString("ascii",8,16),"WAVEfmt ");
    assert.equal(wav.toString("ascii",36,40),"data");
    assert.deepEqual([4,16,24,28,40].map(n=>wav.readUInt32LE(n)),[44,16,8000,16000,8]);
    assert.deepEqual([20,22,32,34].map(n=>wav.readUInt16LE(n)),[1,1,2,16]);
    assert.deepEqual([44,46,48,50].map(n=>wav.readInt16LE(n)),[-32124,32124,0,0]);
    assert.deepEqual(Buffer.from(await (await replay("GET")).arrayBuffer()), wav);
    assert.equal((await replay("DELETE")).status,204);
    assert.equal((await replay("GET")).status,404);
    assert.equal((await replay("POST")).status,202);
    assert.equal((await replay("DELETE")).status,204);
    assert.equal(m.claimBusinessCall("after-cancel"),undefined);
    assert.equal((await replay("POST")).status,202);
    const empty = await connect(extract(m.claimBusinessCall("empty")));
    const closedEmpty = once(empty,"close");
    empty.close();
    await closedEmpty;
    assert.equal((await replay("GET")).status,204);
    assert.equal((await replay("GET")).status,404);
    checkWave(m);
    checkDeadlines(m, start, audio, extract, headersFor);
  } finally {
    m.stopBusinessCall();
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
}

// Virtual timers for the long deadlines, without weakening production timeouts.
function checkDeadlines(m, start, audio, extract, headersFor) {
  const saved = { setTimeout, setInterval };
  const timers = new Map();
  globalThis.setInterval = globalThis.setTimeout = (cb, ms) => {
    timers.set(ms, cb);
    return { unref() {} };
  };
  try {
    let n = 0;
    const access = method => {
      const req = {method,get: name => name === "authorization" ? "Bearer test-owner" : "c".repeat(64)};
      const res = { set() {}, status(code) { this.code = code; return this; }, end() {}, json() {}, sendStatus(code) { this.code = code; } };
      m.handleBusinessReplay(req,res);
      return res.code;
    };
    assert.equal(access("POST"),202);
    timers.get(90000)();
    assert.equal(typeof timers.get(300000), "function");
    timers.get(300000)();
    assert.equal(access("GET"),404);
    const now = Date.now;
    try {
      let time = now();
      Date.now = () => time;
      assert.equal(access("POST"),202);
      timers.get(90000)();
      time += 300000;
      assert.equal(access("GET"),404);
    } finally { Date.now = now; }
    function open(auth = "Bearer test-owner") {
      const events = [];
      const res = Object.assign(new EventEmitter(), { set() {}, write: line => events.push(JSON.parse(line)),
        end: line => events.push(JSON.parse(line)), sendStatus: code => events.push(code) });
      m.handleBusinessCall({ get: () => auth }, res);
      return { res, events };
    }
    assert.deepEqual(open("wrong").events, [403]);
    const expired = open();
    timers.get(10000)();
    timers.get(90000)();
    assert.deepEqual(expired.events, [{ type:"ready" }, { type:"ping" }, { type:"end", reason:"expired" }]);
    const blocked = open();
    blocked.res.writableLength = 65537;
    timers.get(10000)();
    assert.equal(blocked.events.at(-1).reason, "error");
    const disconnected = open();
    disconnected.res.destroyed = true;
    disconnected.res.emit("close");
    assert.equal(disconnected.events.length, 1);
    const deadline = open();
    m.claimBusinessCall("late");
    timers.get(10000)();
    assert.equal(deadline.events.at(-1).reason, "error");
    timers.get(600000)();
    assert.equal(m.claimBusinessCall("late"), undefined);
    for (const scenario of ["binary","json","null","mismatch","no format","wrong track","unexpected","limit","shutdown","bad frame","socket error"]) {
      const { events } = open();
      const sid = "sim-" + n++;
      const path = extract(m.claimBusinessCall(sid));
      const ticket = path.split("=")[1];
      const headers = headersFor(path);
      const socket = Object.assign(new EventEmitter(), { close() { this.closed = true; } });
      m.businessReceiver(ticket, headers["telnyx-timestamp"], headers["telnyx-signature-ed25519"], m.streamFormat, m.streamAudio)(socket);
      const send = msg => socket.emit("message", JSON.stringify(msg), false);
      if (scenario === "binary") socket.emit("message", "{}", true);
      else if (scenario === "json") socket.emit("message", "{", false);
      else if (scenario === "null") send(null);
      else if (scenario === "mismatch") send(start);
      else if (scenario === "no format") send({ event: "start", start: { callSid: sid } });
      else {
        send({ ...start, start: { callSid: sid, media_format: start.start.media_format } });
        assert.equal(events.at(-1).type, "format");
        if (scenario === "wrong track") send({ ...audio, media: { ...audio.media, track: "outbound" } });
        if (scenario === "bad frame") send({ event:"media" });
        if (scenario === "unexpected") send(null);
        if (scenario === "socket error") socket.emit("error", Error("closed"));
        if (scenario === "limit") timers.get(60000)();
        if (scenario === "shutdown") m.stopBusinessCall();
      }
      assert.equal(socket.closed, true, scenario);
      assert.equal(events.at(-1).reason, scenario === "limit" ? "limit" : scenario === "shutdown" ? "closed" : "error");
      send(audio);
      assert.ok(!events.some(evt => evt.type === "audio"));
    }
  } finally { Object.assign(globalThis, saved); }
}

function checkWave({BusinessWave}) {
  const wave = new BusinessWave();
  const add = (...bytes) => wave.add(1,Buffer.from(bytes).toString("base64"));
  assert.equal(wave.render("PCMU"),undefined);
  add(0xd5,0x55);
  assert.equal(wave.render("PCMA").silent,true);
  add(0xd5,0x55,0xaa,0x2a);
  const a = wave.render("PCMA");
  assert.equal(a.silent,false);
  assert.deepEqual([44,46,48,50].map(i=>a.wav.readInt16LE(i)),[8,-8,32256,-32256]);
  add(255,127);
  assert.equal(wave.render("PCMU").silent,true);
  wave.add(0,Buffer.alloc(480000,128).toString("base64"));
  add(0);
  assert.equal(wave.render("PCMU").wav.length,960044);
  for (let i=0;i<12001;i++) wave.add(i,"AA==");
  assert.equal(wave.render("PCMU").wav.length,24044);
}

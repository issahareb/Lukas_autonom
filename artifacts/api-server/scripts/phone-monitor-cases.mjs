// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { once, EventEmitter } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import { WebSocket, WebSocketServer } from "ws";

// Exercise real upgrades against the authenticated, loopback-only monitor fixture.
export async function checkMonitorRecovery({m, base, sockets, connect, ticket, start, audio, liveCall, liveContact, server, stop}) {
  const request = id => ({params:{id}});
  function response() {
    return Object.assign(new EventEmitter(), {
      statusCode:200, headersSent:false, destroyed:false, writableLength:0, events:[],
      status(code){this.statusCode=code;return this;},
      set(){return this;}, flushHeaders(){this.headersSent=true;},
      json(body){this.body=body;}, write(data){this.events.push(JSON.parse(data.slice(6)));},
      destroy(){this.destroyed=true;this.emit("close");}, end(){this.emit("close");},
    });
  }
  async function issue(id=1, expected=200) {
    const res=response();
    await m.handleMonitorTicket(request(id),res);
    assert.equal(res.statusCode,expected);
    return res.body.ticket;
  }
  async function monitor(id=1,expected=200,res=response()) {
    await m.handleCallMonitoring(request(id),res);
    assert.equal(res.statusCode,expected);
    return res;
  }
  const open=path=>{
    const socket=new WebSocket(base.replace("http","ws")+path);
    sockets.push(socket);
    return socket;
  };
  const path="/api/telefon/live-player?ticket=";
  await issue(-1,400);
  await monitor("invalid",400);
  await monitor(1,200,Object.assign(response(),{destroyed:true}));
  const writeError=response();
  writeError.write=()=>{throw Error("transport closed after headers");};
  let ended=false;
  writeError.end=()=>{ended=true;writeError.emit("close");};
  await monitor(1,200,writeError);
  assert.equal(ended,true);
  const closedBeforeFlush=response();
  closedBeforeFlush.flushHeaders=()=>{closedBeforeFlush.destroyed=true;};
  await monitor(1,200,closedBeforeFlush);
  assert.equal(closedBeforeFlush.events.length,0);
  closedBeforeFlush.emit("close");
  const originalContext=liveCall.kontextId, listeners=[];
  try {
    for(let i=0;i<32;i++) {
      liveCall.kontextId="test-context-"+i;
      listeners.push(await monitor());
    }
    liveCall.kontextId="overflow";
    await monitor(1,503);
  } finally {
    liveCall.kontextId=originalContext;
    for(const listener of listeners) listener.destroy();
  }
  let rejected=false;
  server.emit("upgrade",{url:"http://["},{destroy(){rejected=true;}},Buffer.alloc(0));
  assert.equal(rejected,true);
  const firstTicket=await issue();
  liveContact.mithoerenZustimmung=false;
  await issue(1,409);
  await assert.rejects(once(open(path+firstTicket),"open"));
  await assert.rejects(connect(ticket));
  liveContact.mithoerenZustimmung=true;
  await assert.rejects(once(open(path+firstTicket),"open"));
  for (const url of ["/api/telefon/live-player","/api/telefon/other","/api/telefon/telnyx/live"]) {
    await assert.rejects(once(open(url),"open"));
  }
  globalThis.monitorDatabaseFailure=true;
  try {
    await issue(1,503); await monitor(1,503);
    await assert.rejects(connect(ticket));
  } finally { globalThis.monitorDatabaseFailure=false; }
  const format=m.streamFormat({start:{streamSid:"legacy",mediaFormat:{encoding:"audio/x-alaw",sampleRate:8000,channels:1}}});
  assert.equal(format.codec,"PCMA");
  assert.equal(m.streamFormat({streamSid:"legacy",start:{mediaFormat:{encoding:"audio/x-mulaw",sampleRate:8000,channels:1}}}).codec,"PCMU");
  assert.equal(m.streamAudio({streamSid:"legacy",media:audio("inbound").media},format).track,"inbound");
  const tooSlow=Object.assign(response(),{writableLength:65537});
  await monitor(1,200,tooSlow);
  assert.equal(tooSlow.destroyed,true);
  const clients=[await monitor(),await monitor(),await monitor()];
  await monitor(1,429);
  await assert.rejects(once(open(path+await issue()),"open"));
  for(const client of clients) client.destroy();
  const idle=open(path+await issue());
  assert.equal(JSON.parse((await once(idle,"message"))[0]).type,"waiting");
  idle.close(); await once(idle,"close");
  const failed=await monitor();
  globalThis.monitorDatabaseFailure=true;
  try {
    for(let i=0;i<60 && failed.events.at(-1)?.type!=="end";i++) await wait(50);
    assert.equal(failed.events.at(-1)?.type,"end");
  } finally { globalThis.monitorDatabaseFailure=false; }
  for(const [packet,expected] of [[Buffer.from("invalid"),1008],["null",1008],["{",1008],[JSON.stringify({event:"start",start:{}}),1003]]) {
    const sender=await connect(ticket);
    const closed=once(sender,"close");
    sender.send(packet);
    assert.equal((await closed)[0],expected);
  }
  // A slow consent lookup must never cause overlapping database checks.
  const slowConsent=await monitor();
  let release, blocked=0;
  const barrier=new Promise(resolve=>{ release=resolve; });
  globalThis.monitorDelay=async()=>{blocked++; await barrier;};
  try {
    for(let i=0;i<60 && !blocked;i++) await wait(50);
    await wait(1150);
    assert.equal(blocked,1);
  } finally { delete globalThis.monitorDelay; release(); }
  await wait(50);
  slowConsent.destroy();
  const burst=await connect(ticket);
  await wait(1100);
  const limited=once(burst,"close");
  for(let i=0;i<6;i++) burst.send(JSON.stringify({event:"connected",padding:"x".repeat(14000)}));
  assert.equal((await limited)[0],1008);
  const revoked=await connect(ticket);
  const revokedClose=once(revoked,"close");
  liveContact.mithoerenZustimmung=false;
  revoked.send(JSON.stringify(start));
  assert.equal((await revokedClose)[0],1008);
  liveContact.mithoerenZustimmung=true;
  const listener=await monitor();
  const initial=await connect(ticket);
  const original=liveCall.providerSid;
  liveCall.providerSid=null;
  initial.send(JSON.stringify({event:"connected"}));
  initial.send(JSON.stringify(audio("inbound")));
  initial.send(JSON.stringify({...start,start:{callSid:original,media_format:start.start.media_format}}));
  await wait(150);
  assert.equal(listener.events.some(e=>e.type==="audio"),false);
  liveCall.providerSid=original;
  for(let i=0;i<60 && !listener.events.some(e=>e.type==="format");i++) await wait(50);
  assert.equal(listener.events.some(e=>e.type==="format"),true);
  const waitCount=listener.events.length;
  for(let i=0;i<60 && listener.events.length===waitCount;i++) await wait(50);
  assert.equal(listener.events.at(-1)?.type,"waiting");
  const injected=WebSocketServer.prototype.handleUpgrade;
  try {
    for (const slow of [false,true]) {
      WebSocketServer.prototype.handleUpgrade=function(req,socket,head,cb) {
        return injected.call(this,req,socket,head,ws=>{
          if(slow) Object.defineProperty(ws,"bufferedAmount",{value:65537});
          else ws.close(1000);
          cb(ws);
        });
      };
      const paused=open(path+await issue());
      assert.equal((await once(paused,"close"))[0],slow?1008:1000);
    }
  } finally { WebSocketServer.prototype.handleUpgrade=injected; }
  const replacement=await connect(ticket);
  const previousClosed=once(initial,"close");
  replacement.send(JSON.stringify(start));
  assert.equal((await previousClosed)[0],1000);
  const player=open(path+await issue());
  assert.equal(JSON.parse((await once(player,"message"))[0]).type,"format");
  const end=once(player,"message");
  const closed=once(player,"close");
  replacement.send(JSON.stringify({event:"stop"}));
  assert.equal(JSON.parse((await end)[0]).type,"end");
  assert.equal((await closed)[0],1000);
  const now=Date.now;
  try {
    const old=await issue();
    Date.now=()=>now()+31000;
    await assert.rejects(once(open(path+old),"open"));
    for(let i=0;i<128;i++) await issue();
    await issue(1,429);
    Date.now=()=>now()+62000;
    await issue();
  } finally { Date.now=now; }
  const lastPlayer=open(path+await issue());
  assert.equal(JSON.parse((await once(lastPlayer,"message"))[0]).type,"waiting");
  const lastProvider=await connect(ticket);
  const finalListener=await monitor();
  const providerClosed=once(lastProvider,"close"), playerClosed=once(lastPlayer,"close");
  stop();
  await Promise.all([providerClosed,playerClosed]);
  assert.equal(finalListener.events.at(-1)?.type,"end");
}

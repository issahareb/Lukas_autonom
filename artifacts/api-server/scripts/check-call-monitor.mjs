// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { checkBusinessCall } from "./business-call-cases.mjs";
import { checkMonitorRecovery } from "./phone-monitor-cases.mjs";
import { checkPhoneTiming } from "./phone-rtp-cases.mjs";
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { once } from 'node:events';
import express from 'express';
import { WebSocket } from 'ws';
const dir = mkdtempSync(resolve('.mithoeren-check-'));
let server, stop;
const sockets = [], aborts = [];
globalThis.monitorLogs = [];
try {
  const stub = join(dir, 'db.mjs');
  writeFileSync(stub, `
export const phoneCalls = {id:'id',kontextId:'kontextId'}, phoneNumbers = {nummer:'nummer'};
export const eq = (field,value) => ({field,value});
export const db = { select:()=>({from:table=>({where:condition=>({limit:async()=>{
 if(globalThis.monitorDelay) await globalThis.monitorDelay();
 if(globalThis.monitorDatabaseFailure)throw Error("offline database");
 const rows=table===phoneCalls?[globalThis.liveCall]:[globalThis.liveContact];
 return rows.filter(row=>row && row[condition.field]===condition.value);
}})})}) };
export const logger={
 warn(data,message){globalThis.monitorLogs.push({level:'warn',data:structuredClone(data),message});},
 error(data,message){globalThis.monitorLogs.push({level:'error',data:structuredClone(data),message});},
 info(data,message){globalThis.monitorLogs.push({level:'info',data:structuredClone(data),message});}
};
`);
  const out = join(dir, 'live.mjs');
  await build({ stdin:{contents:'export * from "./src/lib/business-call.ts"; export * from "./src/lib/business-wave.ts"; export * from "./src/lib/phone-rtp.ts"; export * from "./src/lib/ai/phone-conversation.ts"; export * from "./src/lib/call-monitor.ts"; export * from "./src/lib/telnyx.ts"; export {lukasAuth} from "./src/middlewares/auth.ts";',resolveDir:process.cwd(),loader:'ts'},
    outfile:out,bundle:true,platform:'node',format:'esm',external:['ws'],
    plugins:[{name:'db',setup(b){b.onResolve({filter:/^(@workspace\/db|drizzle-orm|.*\/logger)$/},()=>({path:stub}));}}] });
  const m=await import(out);
  checkPhoneTiming(m);
  Object.assign(process.env,{TELNYX_API_KEY:'test-provider',LUKAS_API_TOKEN:'test-owner',LUKAS_PUBLIC_URL:'https://lukas.example.test',OPENAI_PROJECT_ID:'proj_test'});
  const date=new Date('2026-10-04T10:00:00Z');
  globalThis.liveCall={id:1,kontextId:'11111111-1111-4111-8111-111111111111',nummer:'4915112345678',richtung:'ausgehend',providerSid:'v3:root',zielStatus:'in-progress',sipStatus:'in-progress',mithoerenZustimmung:true,mithoerenBestaetigtAm:date};
  globalThis.liveContact={nummer:liveCall.nummer,stufe:'oeffentlich',mithoerenZustimmung:true,mithoerenBestaetigtAm:date};
  const ticket=m.mithoerTicket(liveCall.kontextId);
  assert.equal(m.pruefeMithoerTicket(ticket),liveCall.kontextId);
  assert.equal(m.pruefeMithoerTicket(ticket+'x'),null);
  assert.equal(m.pruefeMithoerTicket(m.telefonKontext('+4915112345678','ausgehend')),null);
  assert.equal(m.pruefeTelefonKontext(ticket),null);
  const now=Date.now; Date.now=()=>now()-13*3600000;
  const expired=m.mithoerTicket(liveCall.kontextId); Date.now=now;
  assert.equal(m.pruefeMithoerTicket(expired),null);
  assert.ok(!m.telnyxXml('+4915112345678','ausgehend','test',liveCall.kontextId,true).includes('<Stream'));
  const xml=m.telnyxXml('+4915112345678','ausgehend','test',liveCall.kontextId,false,true);
  assert.match(xml,/<Start><Stream.*track="both_tracks".*codec="PCMU"/);
  assert.match(xml,/record="do-not-record"/);
  assert.ok(xml.indexOf('<Start>')<xml.indexOf('<Dial'));
  assert.throws(()=>m.telnyxXml('','eingehend','',undefined,false,true));
  const app=express(); app.use(m.lukasAuth); app.get('/api/lukas/telefon/anrufe/:id/live',m.mithoerenAntwort); app.post('/api/lukas/telefon/anrufe/:id/live-ticket',m.mithoerenTicketAntwort);
  app.post("/api/lukas/telefon/business-call", m.handleBusinessCall);
  app.post("/api/lukas/telefon/business-call/replay", m.handleBusinessReplay);
  app.get("/api/lukas/telefon/business-call/replay", m.handleBusinessReplay);
  app.delete("/api/lukas/telefon/business-call/replay", m.handleBusinessReplay);
  server=app.listen(0,'127.0.0.1'); await once(server,'listening'); stop=m.starteTelefonMithoeren(server);
  const base='http://127.0.0.1:'+server.address().port, path='/api/lukas/telefon/anrufe/1/live';
  await checkBusinessCall(m, base, sockets);
  if (process.argv.includes("--browser")) {
    const { checkPrivatePlayback } = await import("./business-call-browser.mjs");
    await checkPrivatePlayback(m, base);
  }
  assert.equal((await fetch(base+path)).status,401);
  assert.equal((await fetch(base+path+'?token=test-owner')).status,401);
  liveCall.mithoerenZustimmung=false;
  assert.equal((await fetch(base+path,{headers:{Authorization:'Bearer test-owner'}})).status,409);
  liveCall.mithoerenZustimmung=true;
  const connect=async value=>{const ws=new WebSocket(base.replace('http','ws')+'/api/telefon/telnyx/live?ticket='+encodeURIComponent(value));sockets.push(ws);await once(ws,'open');return ws;};
  await assert.rejects(connect('forged'));
  const listen=async()=>{
    const controller=new AbortController();aborts.push(controller);
    const r=await fetch(base+path,{headers:{Authorization:'Bearer test-owner'},signal:controller.signal});
    assert.equal(r.status,200);assert.match(r.headers.get('cache-control'),/no-store/);
    const reader=r.body.getReader();let pending='';
    return {controller, async next(type){
      let timer;
      try {return await Promise.race([(async()=>{for(;;){
        const index=pending.indexOf('\n\n');
        if(index>=0){const data=JSON.parse(pending.slice(6,index));pending=pending.slice(index+2);if(data.type===type)return data;continue;}
        const chunk=await reader.read();assert.equal(chunk.done,false);pending+=new TextDecoder().decode(chunk.value);
      }})(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('missing '+type)),3000);})]);}
      finally {clearTimeout(timer);}
    }};
  };
  let listener=await listen();assert.equal((await listener.next('waiting')).type,'waiting');
  const ws=await connect(ticket);let reverseAudio=0;ws.on('message',()=>reverseAudio++);
  const start={event:'start',stream_id:'stream-one',start:{call_control_id:'v3:root',media_format:{encoding:'PCMU',sample_rate:8000,channels:1}}};
  ws.send(JSON.stringify(start));assert.equal((await listener.next('format')).codec,'PCMU');
  const audio=track=>({event:'media',stream_id:'stream-one',media:{track,chunk:'1',timestamp:'0',payload:Buffer.alloc(160,255).toString('base64')}});
  const format = m.streamFormat(start), reasons = [];
  const reject = reason => reasons.push(reason), seed = audio('inbound');
  for (const timestamp of [0xffffffff,"4294967295",2_500_000_000]) {
    assert.equal(m.streamAudio({...seed,media:{...seed.media,timestamp}},format,reject)?.timestamp,Number(timestamp));
  }
  const invalidCases = [
    ...[null,"",false,-1,"1e2",4294967296].map(timestamp=>["timestamp",{...seed,media:{...seed.media,timestamp}}]),
    ...[null,"",false,-1,"1e2",Number.MAX_SAFE_INTEGER+1].map(chunk=>["chunk",{...seed,media:{...seed.media,chunk}}]),
    ['stream_id', { ...seed, stream_id: 'private-stream-id-sentinel' }],
    ['track', { ...seed, media: { ...seed.media, track: 'private-track-sentinel' } }],
    ['timestamp', { ...seed, media: { ...seed.media, timestamp: undefined } }],
    ['timestamp', { ...seed, media: { ...seed.media, timestamp: '1.5' } }],
    ['chunk', { ...seed, media: { ...seed.media, chunk: undefined } }],
    ['payload_envelope', { ...seed, media: { ...seed.media, payload: 'PRIVATE_PAYLOAD_SENTINEL!' } }],
    ['payload_size', { ...seed, media: { ...seed.media, payload: Buffer.alloc(8193).toString('base64') } }],
    ['payload_base64', { ...seed, media: { ...seed.media, payload: 'AB==' } }],
  ];
  for (const [expected, event] of invalidCases) {
    reasons.length = 0;
    assert.equal(m.streamAudio(event, format, reject), null);
    assert.deepEqual(reasons, [expected], 'one precise reason per rejected frame');
  }
  reasons.length = 0;
  for (const track of ['inbound', 'outbound', 'inbound_track', 'outbound_track']) {
    assert.ok(m.streamAudio({ ...seed, media: { ...seed.media, track } }, format, reject));
    assert.ok(m.streamAudio({ ...seed, media: { ...seed.media, track, timestamp: 0, chunk: 1 } }, format, reject));
  }
  assert.deepEqual(reasons, [], 'valid documented variants never count as rejected');
  for(const track of ['inbound','outbound']){ws.send(JSON.stringify(audio(track)));assert.equal((await listener.next('audio')).track,track);}
  // Telnyx may deliver larger packets and out of order; neither may tear down monitoring.
  const media = (track,chunk,timestamp) => {
    const packet=audio(track);
    Object.assign(packet.media,{chunk:String(chunk),timestamp:String(timestamp)});
    ws.send(JSON.stringify(packet));
  };
  for (const track of ['inbound','outbound']) {
    const offset=track==='inbound'?0xefffff60:2500000000;
    media(track,2,offset);
    const first=await listener.next('audio');
    media(track,3,offset+160);
    const second=await listener.next('audio');
    assert.equal(first.track,track);
    assert.ok(Math.abs(second.timestamp-first.timestamp-20)<1e-6,'SSE uses ms, not ticks');
  }
  const large={event:'media',stream_id:'stream-one',media:{track:'inbound_track',chunk:'9',timestamp:'180',payload:Buffer.alloc(4096,127).toString('base64')}};
  ws.send(JSON.stringify(large));const largeFrame=await listener.next('audio');assert.equal(largeFrame.track,'inbound');assert.equal(largeFrame.chunk,9);
  ws.send(JSON.stringify({...audio('outbound'),media:{...audio('outbound').media,chunk:'8',timestamp:'160'}}));
  assert.equal((await listener.next('audio')).chunk,8);
  const warningsBefore = monitorLogs.filter(x=>x.data?.phase==='invalid_media_dropped').length;
  for (let i=0;i<50;i++) ws.send(JSON.stringify({...audio('inbound'),media:{...audio('inbound').media,chunk:'10',payload:'PRIVATE_PAYLOAD_SENTINEL!'}}));
  ws.send(JSON.stringify(invalidCases.find(([reason])=>reason==='stream_id')[1]));
  ws.send(JSON.stringify(invalidCases.find(([reason])=>reason==='track')[1]));
  ws.send(JSON.stringify({...audio('outbound'),media:{...audio('outbound').media,chunk:'11'}}));
  assert.equal((await listener.next('audio')).chunk,11,'valid audio continues after rejected frames');
  assert.equal(ws.readyState,WebSocket.OPEN,'malformed frames must not kill monitoring');
  const rejectionWarnings = monitorLogs.filter(x=>x.data?.phase==='invalid_media_dropped').slice(warningsBefore);
  assert.deepEqual(rejectionWarnings.map(x=>x.data.reason),['payload_envelope','stream_id','track']);
  assert.equal(rejectionWarnings.filter(x=>x.data.reason==='payload_envelope').length,1,'50 rejected packets produce one warning');
  assert.equal((await fetch(base+path+'-ticket',{method:'POST'})).status,401);
  const ticketResponse=await fetch(base+path+'-ticket',{method:'POST',headers:{Authorization:'Bearer test-owner'}});
  assert.equal(ticketResponse.status,200);
  const browserTicket=(await ticketResponse.json()).ticket;
  const browserUrl=base.replace('http','ws')+'/api/telefon/live-player?ticket='+browserTicket;
  const browser=new WebSocket(browserUrl);sockets.push(browser);
  const formatEvent=once(browser,'message'); await once(browser,'open');
  assert.equal(JSON.parse((await formatEvent)[0]).type,'format');
  const browserAudio=once(browser,'message');ws.send(JSON.stringify(audio('inbound')));
  assert.equal(JSON.parse((await browserAudio)[0]).type,'audio');
  media('inbound',12,0xffffff60);
  const beforeWrap=JSON.parse((await once(browser,'message'))[0]);
  media('inbound',13,0);
  const afterWrap=JSON.parse((await once(browser,'message'))[0]);
  assert.equal(afterWrap.timestamp-beforeWrap.timestamp,20,'browser clock crosses uint32 wrap');
  const replay=new WebSocket(browserUrl);sockets.push(replay);
  await assert.rejects(once(replay,'open'),'one-use ticket rejects replay');
  browser.close(); await once(browser,'close');
  assert.equal(ws.readyState,WebSocket.OPEN,'browser close never hangs up call');
  listener.controller.abort();
  listener=await listen();assert.equal((await listener.next('format')).streamId,'stream-one');
  assert.equal(ws.readyState,WebSocket.OPEN,'Stopping playback leaves the provider stream and call running');
  assert.equal(reverseAudio,0,'Never send browser audio to the provider');
  const wrong=await connect(ticket);wrong.send(JSON.stringify({...start,start:{...start.start,call_control_id:'v3:other'}}));
  assert.equal((await once(wrong,'close'))[0],1008);
  assert.equal(ws.readyState,WebSocket.OPEN);
  assert.equal(m.streamAudio({...audio('inbound'),stream_id:'other'},m.streamFormat(start)),null);
  assert.equal(m.streamFormat({...start,start:{media_format:{encoding:'OPUS',sample_rate:48000,channels:1}}}),null);
  liveContact.mithoerenZustimmung=false;
  const closed=once(ws,'close');
  assert.match((await listener.next('end')).message,/Zustimmung/);await closed;
  let closeSummary;
  for (let attempt=0;attempt<100;attempt++) {
    closeSummary = monitorLogs.find(x=>x.data?.phase==='provider_closed' && x.data.formatAccepted===true);
    if (closeSummary) break;
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.ok(closeSummary,'provider close emits rejection totals');
  assert.deepEqual(closeSummary.data.rejectedFrames,{payload_envelope:50,stream_id:1,track:1});
  for (const row of rejectionWarnings) assert.deepEqual(Object.keys(row.data).sort(),['callId','phase','reason']);
  for (const secret of ['PRIVATE_PAYLOAD_SENTINEL!','private-stream-id-sentinel','private-track-sentinel','v3:root','stream-one',seed.media.payload])
    assert.ok(!JSON.stringify(monitorLogs).includes(secret),'never log provider fields or audio');
  liveContact.mithoerenZustimmung=true;liveContact.mithoerenBestaetigtAm=new Date(date.getTime()+1000);
  assert.equal(await m.erlaubterMithoerAnruf(1),null,'Re-enabled consent cannot authorize an old call');
  liveContact.mithoerenBestaetigtAm=date;liveCall.zielStatus='completed';
  assert.equal(await m.erlaubterMithoerAnruf(1),null);
  liveCall.zielStatus='in-progress';
  await checkMonitorRecovery({m,base,sockets,connect,ticket,start,audio,liveCall,liveContact,server,stop});
  stop=undefined;
  console.log("OK — Live listening: real WebSocket/SSE audio, both tracks, bearer protection, separate consent, call binding, revocation, no retransmission.");
} finally {
  rmSync(dir,{recursive:true,force:true});
  for(const controller of aborts)controller.abort();
  stop?.();for(const ws of sockets)ws.terminate();
  if(server){server.closeAllConnections();await new Promise(r=>server.close(r));}
  delete globalThis.liveCall;delete globalThis.liveContact;delete globalThis.monitorLogs;delete globalThis.monitorDatabaseFailure;delete globalThis.monitorDelay;
}

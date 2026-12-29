// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { config, bridge, ledger, answer, transcript } from './telegram.mjs';

const env = { TELEGRAM_TOKEN:'555:'+'Z'.repeat(32), TELEGRAM_OWNER:'77',
  LUKAS_API_TOKEN:'private-test', LUKAS_CONVERSATION:'12', TELEGRAM_MEDIA:'1' };
const msg = { date: Math.floor(Date.now()/1000), from:{id:77,is_bot:false}, chat:{type:'private',id:77}, text:'hello' };
const event = (overrides={}, id=42) => ({update_id:id,message:{...msg,...overrides}});
const stream = text => ': ping\n\ndata: {"denken":"private","delta":"draft"}\n\ndata: '+JSON.stringify({content:text})+'\n\ndata: {"done":true}\n\n';
const ok = result => Response.json({ok:true,result});
function mock(t, overrides={}, options={}) {
  const calls = [];
  const db = ledger(':memory:');
  t.after(() => db.close());
  const request = async (url, opts) => {
    assert.equal(opts.redirect,'error');
    const op = url.split('/').pop();
    const body = typeof opts.body === 'string' ? JSON.parse(opts.body) : opts.body;
    calls.push({url,op,body,headers:opts.headers});
    if (op in overrides) return overrides[op](body);
    switch(op) {
      case 'messages': return new Response(stream('final'));
      case 'sendMessage': return ok(true);
      case 'getFile': return ok({file_path:'photos/file_1.jpg'});
      case 'file_1.jpg': return new Response('123');
      case '12': return Response.json([{id:88}]);
      default: throw Error('unexpected request');
    }
  };
  return {calls,...bridge(config({...env,...options}),db,request,async ()=>'draft')};
}
for (const [k,v] of Object.entries({TELEGRAM_TOKEN:'',TELEGRAM_OWNER:'77,78',LUKAS_API_TOKEN:' ',LUKAS_CONVERSATION:'../',LUKAS_PORT:'65536'}))
  test('invalid '+k,()=>assert.throws(()=>config({...env,[k]:v})));

test('reject groups, bots, forwards, strangers, stale messages and edits before downloading',async t=>{
  const b=mock(t);
  for (const change of [{chat:{type:'group',id:77}},{chat:{type:'private',id:78}},
    {from:{id:78,is_bot:false}},{from:{id:77,is_bot:true}},{via_bot:{}},{forward_origin:{}},{date:1},{date:msg.date+3600}])
    await b.handle(event({photo:[{file_size:3}],...change}));
  await b.handle({update_id:3,edited_message:msg});
  assert.equal(b.calls.length,0);
});
test('deduplicate across restarts without sharing IDs across bots',t=>{
  const dir=mkdtempSync(join(tmpdir(),'test-ledger-'));
  t.after(()=>rmSync(dir,{recursive:true}));
  const open=()=>ledger(join(dir,'db'));
  const a=open(); assert.ok(a.claim('1',42)); a.close();
  const b=open(); assert.ok(!b.claim('1',42)); assert.ok(b.claim('2',42)); b.close();
});
test('poll advances offset, no tool traces, no approval field, no secret forwarded to Telegram',async t=>{
  const b=mock(t,{getUpdates:()=>ok([event(),event(),event({date:1},43)])});
  assert.equal(await b.poll(1),44);
  assert.deepEqual(b.calls.map(x=>x.op),['getUpdates','messages','sendMessage']);
  const [,local,out]=b.calls;
  assert.equal(local.url,'http://127.0.0.1:8080/api/anthropic/conversations/12/messages');
  assert.equal(local.headers.authorization,'Bearer private-test');
  assert.deepEqual(local.body,{content:'hello',attachmentIds:[]});
  assert.equal(out.headers.authorization,undefined);
  assert.equal(out.body.text,'final');
  assert.equal(out.body.chat_id,77);
});
test('fail closed on stream errors and missing commit',()=>{
  for (const s of ['data: {"content":"partial"}','data: {"done":true}',stream('x')+'data: {"error":"bad"}','data: {'])
    assert.throws(()=>answer(s));
});
test('split without corrupting emoji',async t=>{
  const text='a'.repeat(3999)+'🚀'.repeat(10);
  const b=mock(t,{messages:()=>new Response(stream(text))});
  await b.handle(event());
  assert.deepEqual(b.calls.slice(1).map(x=>x.body.text),[text.slice(0,3999),text.slice(3999)]);
});
const file={file_id:'x',file_size:3,mime_type:'video/mp4',duration:10};
for(const [kind,value] of [['photo',[file]],['video',file]])
  test('upload only selected '+kind,async t=>{
    const b=mock(t);
    await b.handle(event({text:undefined,caption:'describe',[kind]:value}));
    assert.deepEqual(b.calls.map(x=>x.op),['getFile','file_1.jpg','12','messages','sendMessage']);
    assert.equal(b.calls[2].body.get('files').size,3);
    assert.deepEqual(b.calls[3].body,{content:'describe',attachmentIds:[88]});
  });
test('media off by default, oversized, album and unsupported files blocked',async t=>{
  for(const [change,opts] of [[{photo:[file]},{TELEGRAM_MEDIA:''}],[{video:{...file,file_size:20000001}}],
    [{media_group_id:'a',video:file}],[{voice:file}],[{video:{...file,mime_type:'video/avi'}}]]){
    const b=mock(t,{},opts);
    await b.handle(event(change));
    assert.deepEqual(b.calls.map(x=>x.op),['sendMessage']);
  }
});
test('do not follow invalid paths or accept truncated files',async t=>{
  for(const override of [{getFile:()=>ok({file_path:'../foo'})},{'file_1.jpg':()=>new Response('12')}]){
    const b=mock(t,override);
    await b.handle(event({video:file}));
    assert.ok(!b.calls.some(x=>x.op==='12'||x.op==='messages'));
    assert.match(b.calls.at(-1).body.text,/interrupted/);
  }
});
test('voice returns a draft only',async t=>{
  const b=mock(t,{}, {WHISPER_MODEL:'/model'});
  await b.handle(event({voice:file,text:undefined}));
  assert.deepEqual(b.calls.map(x=>x.op),['getFile','file_1.jpg','sendMessage']);
  assert.match(b.calls.at(-1).body.text,/draft/);
});
test('temporary audio removed on success and failure',async()=>{
  for(const fail of [true,false]){
    let dir;
    const job=transcript(Buffer.from('OggS'),'/model',async (cmd,args,opts)=>{
      dir=opts.cwd;
      if(fail) throw Error('failed');
      if(cmd==='whisper-cli') writeFileSync(join(dir,'out.txt'),'test');
    });
    if(fail) await assert.rejects(job); else assert.equal(await job,'test');
    assert.ok(!existsSync(dir));
  }
});
test('delivery failure never repeats an owner task',async t=>{
  const b=mock(t,{sendMessage:()=>Response.json({ok:false})});
  await assert.rejects(b.handle(event()));
  await b.handle(event());
  assert.equal(b.calls.length,2);
});
test('server error never leaks details',async t=>{
  const b=mock(t,{messages:()=>new Response('private-test',{status:500})});
  await b.handle(event());
  assert.match(b.calls.at(-1).body.text,/interrupted/);
  assert.ok(!JSON.stringify(b.calls.at(-1).body).includes('private-test'));
});
test('init creates a dedicated chat without contacting Telegram',async t=>{
  const b=mock(t,{conversations:()=>Response.json({id:93})});
  assert.equal(await b.createChat(),93);
  assert.deepEqual(b.calls.map(x=>x.url),['http://127.0.0.1:8080/api/anthropic/conversations']);
});

test('never run queued owner commands from before startup', async () => {
  const b = bridge({...config(env), started:msg.date+1}, { claim:()=>assert.fail('stale') });
  await b.handle(event());
});

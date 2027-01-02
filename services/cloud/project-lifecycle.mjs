// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Standalone offline fixture. Run in its own Node process with --experimental-transform-types.
import {registerHooks} from 'node:module';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setImmediate as flush} from 'node:timers/promises';
const mock={
  './computer':'export const quote=JSON.stringify,meter=()=>({cpu:1,up:2,gb:1})',
  './db':'export const inTransaction=async(db,fn)=>fn(db)',
  './permission':'export const allowed=async()=>true',
  './plans':'export const hold=(...a)=>globalThis.held(...a),planOf=async()=>({plan:{computer:true}})',
  './pool-meter':'export const computerReservation=x=>x,recordMeter=(...a)=>globalThis.record(...a)',
  './workbench':'export class WorkspaceError extends Error{}',
  './projects':'export const projectRun=async()=>{globalThis.calls++}',
};
registerHooks({resolve(s,ctx,next){if(mock[s])return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(mock[s])};return next(s.startsWith('./')&&!s.endsWith('.ts')?s+'.ts':s,ctx)}});
const {follow}=await import('./src/project-session.ts');
const {ProjectWorker}=await import('./src/project-worker.ts');
const {githubLink}=await import('./src/project-github.ts');
let beats=new Map();
globalThis.setInterval=(callback,interval)=>{beats.set(interval,callback);return interval};
globalThis.clearInterval=interval=>beats.delete(interval);
const account=randomUUID(),id=randomUUID(),holder=randomUUID(),lease=randomUUID();
let saves=0,renewals=0,exhausted=false,measured=new Set(),refreshes=0;
const pool={async query(sql,v){assert.equal(v[0],account);if(sql.includes('shell='))saves++;if(sql.includes("exhausted=true"))exhausted=true;return {rowCount:1}}};
let stop=false;
globalThis.record=async(...args)=>{if(!args[4])return 0;assert.ok(!measured.has(args[5]));measured.add(args[5]);return 1};
globalThis.held=async(...args)=>{assert.equal(args[4].requiresComputer,true);assert.equal(args[4].background,true);if(stop)return;return {id:String(++renewals),settle:async()=>{}}};
let resolve;
const machine={id:"vm",async run(cmd,o){
  if(o.continuous){
    if(!o.continuous.attach)await o.continuous.onSession("shell");
    return new Promise((ok,fail)=>{resolve=ok;o.signal.addEventListener("abort",()=>fail(Error("aborted")))});
  }
  if(cmd.includes("touch -c"))refreshes++;
  return {code:0,late:false,err:""};
}};
const start=(attach,bill)=>follow(pool,new Map(),account,machine,{seconds:120},{id,holder,freeDailyUsd:0,background:true,attach},bill,lease,"sleep","readMeter");
const hours=start(undefined,"0");await flush();
for(let i=0;i<320;i++){beats.get(45000)();await flush()}
resolve({code:0,late:false});
assert.equal((await hours).micros,321);
assert.equal(refreshes,320);assert.equal(saves,1);
const recovery=start("shell","recovered");await flush();assert.equal(refreshes,321);assert.equal(saves,1);
stop=true;const denied=assert.rejects(recovery,/aborted/);beats.get(45000)();await denied;
assert.equal(refreshes,321);assert.ok(exhausted);assert.equal(beats.size,0);
console.log("4 simulated hours, 320 funded renewals, unique meter receipts, reconnect without spawning, budget stop passed");
globalThis.calls=0;
for(const [receipt,expect] of [[undefined,"blocked"],[{phase:"active"},"executing"],[{phase:"done",code:0,output:"ok"},"queued"],[{phase:"unknown",exhausted:true,output:"partial"},"budget"],[{phase:"unknown"},"blocked"]]){
 let state;
 const db={async query(sql,v){
   if(sql.includes('SET holder=$1'))return {rows:[]};
   if(sql.includes('SET worker=$1'))return {rows:[{account_id:account,id,worker:holder,step:2,last_id:lease,pending:{kind:"terminal",source:"pwd",checkpoint:"one"}}]};
   if(sql.includes("SELECT phase,code,output"))return {rows:[receipt]};
   if(sql.includes('SET state=$4'))state=v[3];
   return {rowCount:1};
 }};
 await new ProjectWorker({pool:db,config:{}},{},{tellAccount:async()=>{}}).tick();
 assert.equal(state,expect);assert.equal(globalThis.calls,0);
}
console.log("Worker restart with absent, running, complete, exhausted and unknown receipts, no redispatch");
let record;
const db={async query(sql,v){if(sql.includes('SELECT'))return {rows:record?[record]:[]};if(sql.includes('INSERT'))record={pending:v[1],due:true,until_at:new Date(Date.now()+60000)};else if(sql.includes('UPDATE'))record={sealed:v[1]};else record=undefined;}};
const link=githubLink(db,account,Buffer.alloc(32,1),"client",async u=>Response.json(u.endsWith("device/code")?{device_code:"privateCode",user_code:"example",expires_in:300}:{access_token:"privateToken"}));
await link("connect");assert.ok(!record.pending.includes("privateCode"));
await link("finish");assert.ok(!record.sealed.includes("privateToken"));assert.equal(await link("token"),"privateToken");
await assert.rejects(githubLink(db,randomUUID(),Buffer.alloc(32,1),"client")("token"));
await link("disconnect");assert.equal(await link("token"),"");
console.log("Simulated GitHub App enrollment, encryption, tenant binding and disconnect passed");

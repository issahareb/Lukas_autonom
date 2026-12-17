// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtempSync, rmSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
const dir=mkdtempSync(resolve('.tool-batch-check-'));
try{
  const outfile=join(dir,'batch.mjs');
  await build({entryPoints:['src/lib/tool-batch.ts'],outfile,bundle:true,format:'esm',platform:'node',logLevel:'silent'});
  const {runToolBatch,isParallelRead,FailedAttempts,validateToolCall}=await import(pathToFileURL(outfile));
  const validate = args => validateToolCall({name:"search",arguments:args},[{type:"function",function:{name:"search"}}]);
  for (const raw of ['{"key":1,"key":2}', '{"items":[{"x":0,"\\u0078":1}]}',
      '{"private":1e9999}', '[]', 'null', '{"private":']) {
    assert.ok(validate(raw).error);
    assert.ok(!validate(raw).error.includes("private"));
  }
  const valid = {items:[{x:1},{x:2}], note:'"}: { "key": "key":', nested:{note:"ok"}};
  assert.deepEqual(validate(JSON.stringify(valid)).input,valid);
  // Reproducible control characters, escaped quotes and Unicode in both keys and values.
  let seed = 123;
  function sample() {
    return Array.from({length: 32}, (_, i) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return String.fromCharCode(seed >>> (i % 2 ? 25 : 16));
    }).join("");
  }
  for (let i = 0; i < 5000; i++) {
    const key = sample(), value = sample();
    const data = {items: [{[key]: value}, {[key]: [value, {[key]: true}, i / 13]}]};
    assert.deepEqual(validate(JSON.stringify(data)).input, data);
    const quoted = JSON.stringify(key);
    assert.ok(validate("{" + quoted + ":1," + quoted + ":2}").error);
  }
  const attempts = new FailedAttempts();
  const first = {name:"search",arguments:'{"q":"example"}'};
  const other = {name:"search",arguments:'{"q":"changed"}'};
  assert.deepEqual(attempts.record([first,first],[true,true]),[]);
  assert.equal(attempts.blocked(first),false);
  assert.equal(attempts.record([first,other],[true,false]).length,1);
  assert.equal(attempts.blocked(first),true);
  assert.equal(attempts.blocked(other),false);
  assert.equal(new FailedAttempts().blocked(first),false);
  attempts.record([other],[false]);
  assert.equal(attempts.blocked(first),false);
  attempts.record([first,first],[true,false]);
  assert.deepEqual(attempts.record([first],[true]),[]);
  const calls=['web_search','github_read_path','email_send','query_memory','fetch_url','browser_do','execute_command','email_read','mcp_call','mcp__third__read'].map((name,id)=>({name,id}));
  let running=0,peak=0; const events=[];
  const result=await runToolBatch(calls,async call=>{
    const read=isParallelRead(call.name);if(!read) assert.equal(running,0,'writes/provenance/browser/unknown tools are barriers');
    events.push('start:'+call.id);running++;peak=Math.max(peak,running);
    await new Promise(resolve=>setImmediate(resolve));
    running--;events.push('end:'+call.id);return call.id;
  });
  assert.deepEqual(result,calls.map(c=>c.id),'model result correlation follows call order');assert.equal(peak,2);
  assert.ok(events.indexOf('end:1')<events.indexOf('start:2'));assert.ok(events.indexOf('end:2')<events.indexOf('start:3'));
  let active=0;peak=0;
  await runToolBatch(Array.from({length:13},(_,id)=>({name:'fetch_url',id})),async()=>{active++;peak=Math.max(peak,active);await new Promise(resolve=>setImmediate(resolve));active--;},{concurrency:3});
  assert.equal(peak,3,'read concurrency bounded');
  let completed=false;
  await assert.rejects(runToolBatch([{name:'web_search'},{name:'fetch_url'}],async c=>{if(c.name==='web_search')throw new Error('test failure');await new Promise(resolve=>setImmediate(resolve));completed=true;}),/test failure/);
  assert.equal(completed,true,'siblings drained before error propagation');
  let stopped=false;const started=[];
  await runToolBatch([{name:'email_send'},{name:'web_search'}],async c=>{started.push(c.name);stopped=true;},{stopped:()=>stopped});
  assert.deepEqual(started,['email_send']);
  const controller=new AbortController();controller.abort();
  await assert.rejects(runToolBatch(calls,async()=>assert.fail('must not start'),{signal:controller.signal}),{name:'AbortError'});

  // Schema wird erzwungen (Kennungen, Statuswerte, keine ungefragten Felder).
  const formular = [{type:"function",function:{name:"update_employee",parameters:{type:"object",
    properties:{employee_ref:{type:"string"},status:{type:"string",enum:["active","inactive"]},address:{type:"object",properties:{street:{type:"string"},city:{type:"string"}}},count:{type:"integer"},notify:{type:"boolean"}},
    required:["employee_ref"]}}}];
  const schema = args => validateToolCall({name:"update_employee",arguments:JSON.stringify(args)},formular);
  const sauber = schema({employee_ref:"EMP020",address:{street:"Hauptstr. 1",city:"Bonn"}});
  assert.deepEqual(sauber.input,{employee_ref:"EMP020",address:{street:"Hauptstr. 1",city:"Bonn"}});
  assert.equal(sauber.hinweis,undefined);
  const extra = schema({employee_ref:"EMP020",manager_ref:"EMP001",address:{city:"Bonn",country:"DE"}});
  assert.deepEqual(extra.input,{employee_ref:"EMP020",address:{city:"Bonn"}},"unbekannte Felder erreichen das Werkzeug nicht");
  assert.match(extra.hinweis,/manager_ref/); assert.match(extra.hinweis,/address\.country/);
  assert.ok(!extra.hinweis.includes("EMP001"),"Hinweis nennt keine Werte");
  assert.match(schema({employee_ref:"Max Muster"}).error,/Kennung/,"Name im Kennungsfeld wird abgelehnt");
  assert.ok(!schema({employee_ref:"Max Muster"}).error.includes("Muster"),"Fehler nennt keine Werte");
  assert.match(schema({employee_ref:"EMP020",status:"on_leave"}).error,/erlaubte Werte/);
  assert.match(schema({status:"active"}).error,/employee_ref: Pflichtfeld fehlt/);
  assert.match(schema({employee_ref:"EMP020",count:"viele"}).error,/count: erwartet integer/);
  assert.deepEqual(schema({employee_ref:"EMP020",count:"5",notify:"true"}).input,{employee_ref:"EMP020",count:5,notify:true},"eindeutige Texte werden umgewandelt");
  const offen=[{type:"function",function:{name:"mcp",parameters:{type:"object",properties:{q:{type:"string"}},additionalProperties:true}}}];
  assert.deepEqual(validateToolCall({name:"mcp",arguments:'{"q":"a","x":1}'},offen).input,{q:"a",x:1},"additionalProperties:true laesst weitere Felder zu");
  console.log('PASS tool batches: concurrent reads, ordered results, write/provenance/unknown barriers, bounded fan-out, sibling drain, stop and abort, schema-enforced arguments.');
}finally{rmSync(dir,{recursive:true,force:true});}

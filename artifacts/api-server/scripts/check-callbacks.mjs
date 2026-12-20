// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { pathToFileURL } from "node:url";
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import pg from 'pg';
import express from 'express';
const dir=mkdtempSync(resolve('.rueckruf-test-'));
let pool;
try {
  const stub=join(dir,'adapters.mjs');
  writeFileSync(stub,`export const pool=globalThis.__callbackPool;
export const logger={error(){},info(){}};
export const normalisiere=n=>n.replace(/[^0-9]/g,'').replace(/^00/,'');
export async function findeTelefonKontakte(n){return (await pool.query('SELECT * FROM lukas_telefon_nummern WHERE name=$1',[n])).rows;}
export async function starteAnrufMitStatus(){throw new Error('Real calls forbidden in tests');}`);
  const out=join(dir,'queue.mjs');
  await build({entryPoints:['src/lib/callbacks.ts'],outfile:out,bundle:true,platform:'node',format:'esm',packages:'external',logLevel:'silent',plugins:[{name:'test-adapters',setup(b){b.onResolve({filter:/^(?:@workspace\/db|\.\/logger|\.\/phone-contacts|\.\/phone)$/},()=>({path:stub}));}}]});
  const pure=join(dir,'pure.mjs');
  await build({stdin:{contents:'export * from "./src/lib/tool-selection.ts"; export * from "./src/lib/tool-result.ts"; export * from "./src/lib/lukas-prompt-selection.ts";',resolveDir:process.cwd(),loader:'ts'},outfile:pure,bundle:true,format:'esm',platform:'node',logLevel:'silent'});
  const {waehleWerkzeuge: chooseTools,istMisserfolg: isFailure,waehleLukasPrompt: chooseLukasPrompt}=await import(pathToFileURL(pure).href);
  const tools=['plane_rueckruf','ruf_an','storniere_rueckruf','rueckruf_status'].map(name=>({type:'function',function:{name}}));
  for(const [text,expected] of [
    ['Ruf mich in fünf Minuten zurück',['plane_rueckruf','rueckruf_status']],
    ['Rückruf absagen',['storniere_rueckruf','rueckruf_status']],
    ['Bitte in 5 min zurückrufen',['plane_rueckruf','rueckruf_status']],
    ['Wie ist der Status meiner geplanten Rückrufe?',['rueckruf_status']],
    ['Rufe einen Kontakt an',['ruf_an']],
  ]) assert.deepEqual(chooseTools(tools,text).map(t=>t.function.name).sort(),expected.sort(),text);
  for(const text of ['Diese Nummer ist nicht zum Anrufen freigegeben.','Zum Anrufen fehlen noch Zugangsdaten.','{"status":"uncertain"}','{"status":"blockiert"}']) assert.equal(isFailure(text),true);
  assert.equal(isFailure('{"status":"geplant","id":"abc"}'),false);
  assert.equal(isFailure('Datei erfolgreich gespeichert.'),false);
  const routeOut=join(dir,'routes.mjs');
  await build({stdin:{contents:'export {default as router} from "./src/routes/callbacks.ts"; export {lukasAuth} from "./src/middlewares/auth.ts";',resolveDir:process.cwd(),loader:'ts'},outfile:routeOut,bundle:true,platform:'node',format:'esm',packages:'external',logLevel:'silent',plugins:[{name:'route-adapters',setup(b){
    b.onResolve({filter:/^\.\.\/lib\/(callbacks|logger)$/},args=>({path:args.path,namespace:'route-test'}));
    b.onLoad({filter:/.*/,namespace:'route-test'},args=>({loader:'js',contents:args.path.endsWith('/logger')?'export const logger={error(){}}':'export const rueckrufStatus=async()=>[]; export async function storniereRueckruf(id){if(id!=="planned")throw Error("already started");return {status:"storniert"};}'}));
  }}]});
  const oldToken=process.env.LUKAS_API_TOKEN;process.env.LUKAS_API_TOKEN='callback-test-owner';
  const {router,lukasAuth}=await import(pathToFileURL(routeOut).href);const app=express();app.use('/api',lukasAuth,router);
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  try {
    const base='http://127.0.0.1:'+server.address().port+'/api/lukas/telefon/rueckrufe';
    assert.equal((await fetch(base)).status,401);
    assert.equal((await fetch(base+'/planned/stornieren',{method:'POST'})).status,401);
    const headers={Authorization:'Bearer callback-test-owner'};
    const statusResponse=await fetch(base,{headers});
    assert.equal(statusResponse.status,200);assert.equal(statusResponse.headers.get('cache-control'),'no-store');
    assert.equal((await fetch(base+'/planned/stornieren',{method:'POST',headers})).status,200);
    assert.equal((await fetch(base+'/started/stornieren',{method:'POST',headers})).status,409);
    console.log('OK — Private HTTP status/cancellation require owner authentication; started jobs cannot be falsely cancelled.');
  } finally {await new Promise(r=>server.close(r));if(oldToken===undefined)delete process.env.LUKAS_API_TOKEN;else process.env.LUKAS_API_TOKEN=oldToken;}
  if(process.env.BENCH_DATABASE_URL) pool=new pg.Pool({connectionString:process.env.BENCH_DATABASE_URL});
  globalThis.__callbackPool=pool;
  const q=await import(pathToFileURL(out).href);
  assert.ok(chooseLukasPrompt('Ruf mich in fünf Minuten zurück').module.includes('telefon'));
  assert.match(chooseLukasPrompt('Ruf mich in fünf Minuten zurück').dynamisch,/plane_rueckruf/);
  const before=Date.parse("2027-03-26T10:00:00Z");
  const zone="Europe/Berlin";
  assert.equal(q.rueckrufZeit({zeitpunkt:"2027-03-28T03:30:00+02:00",timeZone:zone},before).toISOString(),"2027-03-28T01:30:00.000Z");
  assert.throws(()=>q.rueckrufZeit({zeitpunkt:"2027-03-28T02:30:00+01:00",timeZone:zone},before));
  assert.throws(()=>q.rueckrufZeit({zeitpunkt:"2027-02-29T10:00:00Z"},Date.parse("2027-02-26T12:00Z")));
  assert.throws(()=>q.rueckrufZeit({zeitpunkt:"2027-03-28T01:30:00+18:00"},before));
  const now=Date.now();assert.equal(q.rueckrufZeit({in_minuten:5},now).getTime(),now+300000);
  for(const input of [{},{in_minuten:NaN},{in_minuten:-1},{in_minuten:50000},{zeitpunkt:'2027-01-01T10:00:00'},{in_minuten:5,zeitpunkt:'2027-01-01T10:00:00Z'}]) assert.throws(()=>q.rueckrufZeit(input,now));
  console.log("OK — Selection for callback language, real due date, time zones/validation, and error returns.");
  if(!pool) { console.log("SKIP — PostgreSQL integration requires BENCH_DATABASE_URL."); }
  else {
    const suffix=Date.now().toString();
    const {rows:[contact]}=await pool.query("INSERT INTO lukas_telefon_nummern (nummer,name,stufe,darf_angerufen_werden) VALUES ($1,$2,'privat',true) RETURNING id",['490000'+suffix.slice(-7),'synthetic-'+suffix]);
    const ctx={telefonOwnerContactId:contact.id};
    const plan=async()=>JSON.parse(await q.planeRueckruf({in_minuten:5},ctx));
    const due=async()=>pool.query("UPDATE lukas_rueckrufe SET faellig_am=now()-interval '1 second' WHERE kontakt_id=$1 AND status='geplant'",[contact.id]);
    const state=async id=>(await pool.query('SELECT * FROM lukas_rueckrufe WHERE id=$1',[id])).rows[0];
    try {
      await assert.rejects(()=>q.planeRueckruf({in_minuten:5},{}),/Rückrufziel/);
      const abort=new AbortController();abort.abort();await assert.rejects(()=>q.planeRueckruf({in_minuten:5},{...ctx,signal:abort.signal}));
      const [a,b]=await Promise.all([plan(),plan()]); assert.equal(a.id,b.id);
      let calls=0;const dial=async()=>{calls++;return {status:'started',message:'Provider accepted; not answered',callId:'test-call'};};
      await q.fuehreRueckrufeAus(dial);assert.equal(calls,0);
      await due(); await Promise.all([q.fuehreRueckrufeAus(dial),q.fuehreRueckrufeAus(dial)]);
      assert.equal(calls,1);assert.equal((await state(a.id)).status,'gestartet');
      await q.fuehreRueckrufeAus(dial);assert.equal(calls,1);
      await assert.rejects(()=>q.storniereRueckruf(a.id));
      const c=await plan();await q.storniereRueckruf(c.id);await due();await q.fuehreRueckrufeAus(dial);assert.equal(calls,1);
      const d=await plan();await due();await pool.query('UPDATE lukas_telefon_nummern SET darf_angerufen_werden=false WHERE id=$1',[contact.id]);
      await q.fuehreRueckrufeAus(dial);assert.equal((await state(d.id)).status,'blockiert');assert.equal(calls,1);
      await assert.rejects(plan,/freigegeben/);await pool.query('UPDATE lukas_telefon_nummern SET darf_angerufen_werden=true WHERE id=$1',[contact.id]);
      const e=await plan();await due();await q.fuehreRueckrufeAus(async()=>{calls++;throw new TypeError('lost response');});
      await q.fuehreRueckrufeAus(dial);assert.equal((await state(e.id)).status,'unklar');assert.equal(calls,2);
      const f=await plan();await pool.query("UPDATE lukas_rueckrufe SET faellig_am=now()-interval '20 minutes' WHERE id=$1",[f.id]);
      await q.fuehreRueckrufeAus(dial);assert.equal((await state(f.id)).status,'verpasst');assert.equal(calls,2);
      const g=await plan();await pool.query("UPDATE lukas_rueckrufe SET status='startet',updated_at=now()-interval '3 minutes' WHERE id=$1",[g.id]);
      await q.fuehreRueckrufeAus(dial);assert.equal((await state(g.id)).status,'unklar');assert.equal(calls,2);
      // Simulate hangup after the durable commit; execution must outlive its signal and process.
      const session=new AbortController();
      const h=JSON.parse(await q.planeRueckruf({in_minuten:5},{...ctx,signal:session.signal}));
      session.abort(new Error("Synthetic voice session ended"));await due();
      const child=join(dir,'restart.mjs');writeFileSync(child,`import pg from 'pg';
import express from 'express';globalThis.__callbackPool=new pg.Pool({connectionString:process.env.BENCH_DATABASE_URL});const q=await import(${JSON.stringify(pathToFileURL(out).href)});await q.fuehreRueckrufeAus(async()=>({status:'started',message:'Restart worker accepted',callId:'restart'}));await globalThis.__callbackPool.end();`);
      execFileSync(process.execPath,[child],{env:process.env,timeout:15000});assert.equal((await state(h.id)).anruf_id,'restart');
      const changed=await plan();await due();
      const originalNumber=(await pool.query('SELECT nummer FROM lukas_telefon_nummern WHERE id=$1',[contact.id])).rows[0].nummer;
      await pool.query('UPDATE lukas_telefon_nummern SET nummer=$2 WHERE id=$1',[contact.id,originalNumber+'1']);
      await q.fuehreRueckrufeAus(dial);assert.equal((await state(changed.id)).status,'blockiert');assert.equal(calls,2);
      await pool.query('UPDATE lukas_telefon_nummern SET nummer=$2 WHERE id=$1',[contact.id,originalNumber]);
      const uncertain=await plan();await due();
      await q.fuehreRueckrufeAus(async()=>{calls++;return {status:'uncertain',message:'Provider acceptance unknown'};});
      await Promise.all([q.fuehreRueckrufeAus(dial),q.fuehreRueckrufeAus(dial)]);
      assert.equal((await state(uncertain.id)).status,'unklar');assert.equal(calls,3);
      const racing=await plan();await due();
      let releaseDial,announceClaim;
      const held=new Promise(r=>{releaseDial=r;});const claimed=new Promise(r=>{announceClaim=r;});
      const dispatch=q.fuehreRueckrufeAus(async()=>{calls++;announceClaim();await held;return {status:'started',message:'Synthetic accepted'};});
      await claimed;
      try {
        assert.equal((await state(racing.id)).status,'startet','Claim is committed before dialing');
        await assert.rejects(()=>q.storniereRueckruf(racing.id));
        await q.fuehreRueckrufeAus(dial);assert.equal(calls,4,'Second worker cannot dial claimed job');
      } finally {releaseDial();await dispatch;}
      assert.equal((await state(racing.id)).status,'gestartet');
      console.log('OK — Hangup signal + new process preserves committed job; changed number blocked; uncertain provider result never retried; cancellation after claim rejected without duplicate call.');
      const {rows:[notifications]}=await pool.query("SELECT count(*)::int AS n FROM lukas_meldungen WHERE betreff LIKE 'Rückrufauftrag %'");assert.ok(notifications.n>=6);
      console.log('OK — PostgreSQL: persistent plan, parallel deduplication/claim, not early, cancellation, revocation, unknown/no retry, expiry, crashed dispatch, separate-process recovery, visible outcomes. No real telephone call.');
    } finally {
      await pool.query("DELETE FROM lukas_meldungen WHERE betreff IN (SELECT 'Rückrufauftrag '||id FROM lukas_rueckrufe WHERE kontakt_id=$1)",[contact.id]);
      await pool.query('DELETE FROM lukas_rueckrufe WHERE kontakt_id=$1',[contact.id]);
      await pool.query('DELETE FROM lukas_telefon_nummern WHERE id=$1',[contact.id]);
    }
  }
} finally {await pool?.end();delete globalThis.__callbackPool;rmSync(dir,{recursive:true,force:true});}

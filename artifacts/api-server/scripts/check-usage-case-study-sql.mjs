// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {build} from 'esbuild';
import pg from 'pg';
const adminUrl=process.env.ADMIN_DATABASE_URL;
if(!adminUrl)throw new Error('ADMIN_DATABASE_URL for disposable PostgreSQL required');
const name='usage_case_'+process.pid;
const admin=new pg.Client({connectionString:adminUrl});await admin.connect();
const dir=await mkdtemp(join(tmpdir(),'usage-sql-'));let client;
try{
 await admin.query(`CREATE DATABASE "${name}"`);
 const url=new URL(adminUrl);url.pathname='/'+name;process.env.DATABASE_URL=url.toString();process.env.NODE_ENV='production';
 const deploy=spawnSync('npm',['run','db:deploy'],{cwd:process.cwd(),env:process.env,encoding:'utf8'});assert.equal(deploy.status,0,deploy.stdout+deploy.stderr);
 client=new pg.Client({connectionString:url.toString()});await client.connect();
 const out=join(dir,'audit.mjs');await build({stdin:{contents:`export * from './artifacts/api-server/src/lib/usage-case-study';export * from './artifacts/api-server/src/lib/usage-archive';export * from './artifacts/api-server/src/lib/usage-analysis';export * from './artifacts/api-server/src/lib/usage-job';export * from './artifacts/api-server/src/lib/usage-source';export * from './artifacts/api-server/src/lib/action-ledger';export * from './artifacts/api-server/src/lib/emergency-stop';export * from './artifacts/api-server/src/lib/schedule';export * from './artifacts/api-server/src/lib/skills';export {pruefeAlarme} from './artifacts/api-server/src/lib/alarm';export {notiereSchritt,abgerisseneLaeufeAbschliessen,unterbrechungsHinweis} from './artifacts/api-server/src/lib/run-recovery-compat';export {volltextKandidaten} from './artifacts/api-server/src/lib/memory-retrieval';export {pool} from '@workspace/db';`,resolveDir:process.cwd()},outfile:out,bundle:true,platform:'node',format:'esm',packages:'external',logLevel:'silent',plugins:[{name:'workspace',setup(b){b.onResolve({filter:/^@workspace\/db$/},()=>({path:join(process.cwd(),'lib/db/src/index.ts')}));b.onResolve({filter:/^@workspace\/integrations-openai-ai/},()=>({path:'openai-attrappe',namespace:'attrappe'}));b.onLoad({filter:/.*/,namespace:'attrappe'},()=>({contents:'export const openai={};export default {};',loader:'js'}));}}]});
 // External runtime modules resolve from the repository, not /tmp.
 const output=join(process.cwd(),'node_modules','.usage-case-sql-'+process.pid+'.mjs');
 const fs=await import('node:fs/promises');await fs.copyFile(out,output);
 let m;try{m=await import(output)}finally{await fs.rm(output,{force:true})}
 // pg-pool closes connections to end() in the background. If DROP ... WITH (FORCE) falls into this
 // window, the pool reports the termination as 'error'; without listener, the process is checked
 // after passing the test (in the server, the ending begins.ts.
 m.pool.on('error',()=>{});
 await m.mitVerbrauchsAuftrag('chat',42,async()=>{
  m.markiereAuftrag('Schreibe Code',{serie:'sql-v1',fall:'sample',abnahme:'assertions pass'});
  await m.messeModellAufruf({route:{model:'test',provider:'openai',profile:'code'},messages:[{role:'user',content:'private prompt must not persist'}]},'start',async()=>{
   m.merkeAufrufUsage({eingabe:100,ausgabe:20,cacheLesen:30,cacheSchreiben:null});m.merkeProviderBeleg({responseId:'resp_test',usage:{input_tokens:130,output_tokens:20}});
  });
 });await m.verbrauchLeeren();
 const rows=await client.query('SELECT * FROM lukas_verbrauch_auftraege');assert.equal(rows.rows.length,1);assert.equal(rows.rows[0].status,'antwort');assert.equal(rows.rows[0].messung.aufgabenart,'coding');
 const id=rows.rows[0].id;
 await assert.rejects(m.nehmeAuftragAb(id,{ergebnis:'erfolgreich',pruefer:'tester',beleg:''}),/Beleg/);
 await m.nehmeAuftragAb(id,{ergebnis:'erfolgreich',pruefer:'assertions',beleg:'SQL test passed'});
 const day=new Date().toISOString().slice(0,10);
 await client.query("INSERT INTO lukas_tageskosten(tag,provider,model,quelle,aufrufe,rein,raus,aus_cache,in_cache) VALUES($1,'openai','test','chat',1,100,20,30,0)",[day]);
 const b=await m.fallstudienBericht({von:day,bis:day});assert.equal(b.aktuell.auftraege.length,1);assert.equal(b.aktuell.auftraege[0].gesamt,150);assert.equal(b.abgleich.aktuell.passt,true);assert.equal(b.aktuell.abdeckung.abgenommen,1);assert.equal(b.vergleich[0].bewertung,'nicht_belastbar');
 assert.equal(JSON.stringify(b).includes('private prompt must not persist'),false);
 const {nachweis: evidence,...payload}=JSON.parse(JSON.stringify(b));const crypto=await import('node:crypto');assert.equal(m.belegHash(payload),evidence.sha256);
 const logLine=m.archivLogZeile({art:'vergleich',tokens:150,hinweis:'first\nsecond'});assert.equal(logLine.split('\n').length,1);assert.equal(JSON.parse(logLine.slice('LUKAS_EFFIZIENZ '.length)).tokens,150,'filtered log line contains numeric evidence');
 const a=await m.archiviereVerbrauch();const a2=await m.archiviereVerbrauch();assert.equal(a.sha256,a2.sha256);const {nachweis:archiveProof,...archivePayload}=a2.daten;assert.equal(m.belegHash(archivePayload),archiveProof.sha256,'JSONB field reordering must preserve the canonical evidence hash');assert.equal((await client.query('SELECT count(*)::int AS n FROM lukas_verbrauch_berichte')).rows[0].n,1);
 // Chat rating counts as acceptance, once per order.
 const chatFrom=await m.abnahmeAusChatBewertung(42,7,new Date(Date.now()+1000),true,'passt');assert.equal(chatFrom.ergebnis,'erfolgreich');assert.equal(chatFrom.rootId,id);
 assert.equal(await m.abnahmeAusChatBewertung(42,8,new Date(Date.now()+1000),false,''),null,"Second chat rating does not book a second acceptance");
 assert.equal(await m.abnahmeAusChatBewertung(999,1,new Date(),true,''),null);
 // Not-Stop and Action Book against real scheme.
 assert.equal((await m.ladeNotstopp()).aktiv,false);await m.setzeNotstopp(true,'sql');assert.equal((await m.ladeNotstopp()).grund,'sql');await m.setzeNotstopp(false);assert.equal((await m.ladeNotstopp()).aktiv,false);
 assert.equal(await m.mitAktionsbuch('ruf_an',{nummer:'1'},42,async()=>'ok'),'ok');
 await client.query("INSERT INTO lukas_aktionen(werkzeug,fingerabdruck,status,prozess) VALUES('ruf_an','alt','reserviert','frueherer-prozess')");
 assert.equal(await m.markiereVerwaisteAktionen(),0,"Do not flag a recent legacy reservation during rolling upgrades");
 await client.query("UPDATE lukas_aktionen SET updated_at=now()-interval '2 hours' WHERE prozess='frueherer-prozess'");
 assert.equal(await m.markiereVerwaisteAktionen(),1);assert.equal((await m.listeAktionen('unklar')).length,1);
 const uncertainId=(await m.listeAktionen('unklar'))[0].id;assert.equal(await m.klaereAktion(uncertainId),true);assert.equal(await m.klaereAktion(uncertainId),false);
 assert.equal((await client.query("SELECT count(*)::int n FROM lukas_aktionen WHERE status='erfolgreich'")).rows[0].n,1);
 // Parallel requests must not dispatch the same outstanding action.
 let started=0, release;
 const gate=new Promise(resolve=>{release=resolve});
 const work=async()=>{started++;await gate;return JSON.stringify({status:'uncertain'})};
 const pending=m.mitAktionsbuch('ruf_an',{fixture:'concurrent'},42,work);
 for(let i=0;i<100 && !started;i++) await new Promise(resolve=>setTimeout(resolve,10));
 assert.equal(started,1);
 const duplicate=async()=>{started++;return 'duplicate'};
 const blocked=await Promise.all(Array.from({length:12},()=>m.mitAktionsbuch('ruf_an',{fixture:'concurrent'},42,duplicate)));
 release();
 await pending;
 assert.equal(started,1,'duplicate execution while reserved');
 assert.ok(blocked.every(text=>text.startsWith('NICHT AUSGEFUEHRT')));
 assert.equal((await m.listeAktionen('unklar')).length,1);
 assert.match(await m.mitAktionsbuch('ruf_an',{fixture:'concurrent'},42,duplicate),/^NICHT AUSGEFUEHRT/);
 await m.mitAktionsbuch('ruf_an',{fixture:'denied'},42,async()=>JSON.stringify({status:'blocked'}));
 assert.equal((await m.listeAktionen('fehlgeschlagen')).length,1);
 // Continuous contracts: create, take (once exactly), plan ahead, write message.
 const present=await m.legeDauerauftragAn({titel:'Postfach',auftrag:'Posteingang sichten',plan:{art:'werktags',zeit:'08:30'}});assert.ok(present.id>0);assert.match(present.text,/werktags 08:30/);
 await assert.rejects(m.legeDauerauftragAn({titel:'x',auftrag:'y',plan:{art:'intervall',minuten:1}}),/mindestens 15/);
 await client.query("UPDATE lukas_dauerauftraege SET naechster_lauf=now()-interval '1 minute' WHERE id=$1",[present.id]);
 const [n1,n2]=await Promise.all([m.fuehreDauerauftraegeAus(async a=>'erledigt: '+a.titel),m.fuehreDauerauftraegeAus(async a=>'doppelt: '+a.titel)]);
 assert.equal(n1+n2,1,"a job runs exactly once, even with two simultaneous ticks");
 const afterRun=(await client.query('SELECT * FROM lukas_dauerauftraege WHERE id=$1',[present.id])).rows[0];
 assert.ok(afterRun.naechster_lauf>new Date(),'weitergeplant');assert.match(afterRun.letzter_status,/erledigt: Postfach|doppelt: Postfach/);
 assert.equal((await client.query("SELECT count(*)::int n FROM lukas_meldungen WHERE betreff='Dauerauftrag: Postfach'")).rows[0].n,1);
 assert.equal(await m.setzeDauerauftragAktiv(present.id,false),true);assert.equal(await m.setzeDauerauftragAktiv(99999,true),false);
 assert.equal((await m.listeDauerauftraege())[0].aktiv,false);
 // Skills: Draft is invisible, approval makes it readable, new version archives the old one.
 assert.match(await m.skillEntwerfen({name:'Relaunch Check',beschreibung:'Website vor Relaunch pruefen',anleitung:'1. Lighthouse 2. Formulare 3. Weiterleitungen'}),/Entwurf #\d+ "relaunch-check" v1/);
 assert.match(await m.skillLesen('relaunch-check'),/Kein aktiver Skill/);
 const s1=(await m.listeSkills())[0];assert.equal(await m.setzeSkillStatus(s1.id,'aktiv'),true);
 assert.match(await m.skillLesen('relaunch-check'),/SKILL relaunch-check \(v1\)[\s\S]*Lighthouse/);
 assert.match(await m.skillPromptText(),/relaunch-check: Website vor Relaunch/);assert.doesNotMatch(await m.skillPromptText(),/Lighthouse/,"Instructions never in the prompt");
 await m.skillEntwerfen({name:'relaunch-check',beschreibung:'v2',anleitung:'1. Lighthouse 2. Formulare 3. SEO-Weiterleitungen'});
 const v2=(await m.listeSkills()).find(s=>s.version===2);await m.setzeSkillStatus(v2.id,'aktiv');
 assert.deepEqual((await m.listeSkills()).map(s=>[s.version,s.status]),[[2,'aktiv'],[1,'archiviert']]);
 assert.equal((await m.listeSkills()).find(s=>s.version===2).nutzungen,0);await m.skillLesen('relaunch-check');assert.equal((await m.listeSkills()).find(s=>s.version===2).nutzungen,1);
 // Alarm: urgent message is emailed and marked once.
 process.env.LUKAS_ALARM_EMAIL='alarm@example.invalid';
 await client.query("INSERT INTO lukas_meldungen(betreff,text,dringend) VALUES('Server down','503',true)");
 const pendingUrgent=(await client.query("SELECT count(*)::int n FROM lukas_meldungen WHERE dringend AND status='offen'")).rows[0].n;
 const mails=[];assert.equal(await m.pruefeAlarme(async(...a)=>mails.push(a),Date.now()+3600_000),pendingUrgent);assert.equal(mails.length,1,": a mail: a row");assert.match(mails[0][2],/Server down/);
 assert.equal((await client.query('SELECT count(*)::int n FROM lukas_meldungen WHERE alarmiert_at IS NOT NULL')).rows[0].n,pendingUrgent);
 assert.equal(await m.pruefeAlarme(async(...a)=>mails.push(a),Date.now()+7200_000),0,'nichts doppelt');
 delete process.env.LUKAS_ALARM_EMAIL;
 // Checkpoints of a torn run end up in the note.
 const ep=(await client.query("INSERT INTO lukas_episodes(kind,started_at) VALUES('autonomer_lauf',now()-interval '2 hours') RETURNING id")).rows[0].id;
 await m.notiereSchritt(ep,1,'github_read_path',true,'README gelesen');await m.notiereSchritt(ep,2,'email_send',false,'SMTP weg');
 const sourceValue=await m.abgerisseneLaeufeAbschliessen();assert.equal(sourceValue[0].schritte.length,2);assert.match(m.unterbrechungsHinweis(sourceValue),/Schritt 2: email_send FEHLER/);
 // Full text with word stem finds other word forms, but no replaced memory.
 const mem=(await client.query("INSERT INTO lukas_memories(content,category,importance) VALUES('Anna mag Hunde und lange Spaziergaenge','personal',5),('Alte Adresse: Musterweg 1','personal',5) RETURNING id")).rows;
 const vt=await m.volltextKandidaten('Hund');assert.ok(vt.memories.includes(mem[0].id),'Wortstamm: Hund findet Hunde');
 await client.query('UPDATE lukas_memories SET gueltig_bis=now(), ersetzt_durch=$1 WHERE id=$2',[mem[0].id,mem[1].id]);
 assert.equal((await m.volltextKandidaten('Adresse Musterweg')).memories.includes(mem[1].id),false,"Replaced memory is history");
 const idx=(await client.query("SELECT indexname FROM pg_indexes WHERE indexname IN ('lukas_memories_volltext_idx','lukas_claims_volltext_idx')")).rows.length;assert.equal(idx,2,"GIN full text indices are available");
 await m.pool.end();console.log('PASS PostgreSQL usage (+ Chat-Abnahme, Not-Stopp, Aktionsbuch, Dauerauftraege, Skills, Alarm, Checkpoints, Volltext): migrations, async receipts, review persistence, historical API, reconciliation, export hash, immutable daily archive');
}catch(e){console.error('TESTFEHLER:',e?.message);console.error(String(e?.stack).split('\n').filter(l=>l.includes(' at ')).slice(0,2).join('\n'));process.exitCode=1;}finally{
 if(client)await client.end();
 // Only delete when all connections of the test database are real.
 for(let i=0;i<50;i++){const n=(await admin.query('SELECT count(*)::int n FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid()',[name])).rows[0].n;if(!n)break;await new Promise(r=>setTimeout(r,100));}
 await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);await admin.end();await rm(dir,{recursive:true,force:true});
}

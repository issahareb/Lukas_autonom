// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
const dir=mkdtempSync(join(tmpdir(),'frage-betreiber-'));
try {
  const out=join(dir,'frage.mjs');await build({entryPoints:['src/lib/ask-operator.ts'],outfile:out,bundle:true,format:'esm',platform:'node',logLevel:'silent'});
  const {frageBetreiber: questionOperator,mitRueckfrageKontext: withClarificationContext,rueckfrageRoutingText: clarificationRoutingText}=await import(pathToFileURL(out));
  const input={fragen:[{frage:'Welche Variante?',optionen:['Kurz','Lang']}]};
  const result=JSON.parse(questionOperator(input,17));
  assert.equal(result.surface,'lukas-rueckfrage');assert.equal(result.conversationId,17);assert.deepEqual(result.fragen,input.fragen);
  assert.notEqual(result.id,JSON.parse(questionOperator(input,17)).id);
  for(const bad of [{fragen:[]},{fragen:Array(4).fill(input.fragen[0])},{fragen:[{frage:'x'}]},{fragen:[{frage:'Welche Variante?',optionen:['Nur eine']}]},{fragen:[{frage:'Gib mir dein Passwort'}]}])assert.throws(()=>questionOperator(bad,17));
  for(const id of [undefined,-1,0,1.5])assert.throws(()=>questionOperator(input,id));
  assert.throws(()=>questionOperator({fragen:Array.from({length:3},()=>({frage:'?'.repeat(500),optionen:Array(4).fill('"'.repeat(160))}))},17),/kürzer/);
  const rich={fragen:[{frage:'Welche Variante?',optionen:[{text:'Kurz',erklaerung:'Eine Seite'},{text:'Lang'}],empfohlen:1,mehrfach:false}]};
  assert.deepEqual(JSON.parse(questionOperator(rich,17)).fragen,rich.fragen);
  assert.throws(()=>questionOperator({fragen:[{...rich.fragen[0],empfohlen:3}]},17));
  const catalog=readFileSync('src/lib/lukas-tools.ts','utf8'),route=readFileSync('src/routes/anthropic.ts','utf8');
  assert.match(catalog,/opts\.interactive && names\.length && !names\.includes\("frage_betreiber"\)/);
  assert.match(route,/publicResearch: guided, interactive: true/,'The chat always offers the question card');
  assert.match(questionOperator(input,17,true),/mündlich/);assert.ok(!questionOperator(input,17,true).includes('"surface"'));
  const assistant={role:'assistant',content:'Bitte wähle.',steps:[{tool:'frage_betreiber',ok:true,result:JSON.stringify(result)}]};
  const user={role:'user',content:'Baue die React-Funktion im Repository.'};
  const answer={role:'user',content:'Antwort auf deine Rückfrage:\n1. Antwort: Kurz'};
  assert.match(withClarificationContext(assistant,17),/Welche Variante/);
  assert.equal(withClarificationContext(assistant,18),assistant.content);
  assert.equal(withClarificationContext({...assistant,role:'user'},17),assistant.content);
  assert.equal(withClarificationContext({...assistant,steps:[{...assistant.steps[0],tool:'fetch_url'}]},17),assistant.content);
  assert.equal(clarificationRoutingText([user,assistant,answer],answer.content,17),user.content);
  assert.equal(clarificationRoutingText([user,assistant,answer],answer.content,18),answer.content);
  const english={role:'user',content:'Answer to your follow-up question\n1. Short'};
  assert.equal(clarificationRoutingText([user,assistant,english],english.content,17),user.content);
  assert.equal(clarificationRoutingText([user,assistant,english],english.content,18),english.content);
  assert.equal(clarificationRoutingText([user,{...assistant,steps:[]},english],english.content,17),english.content);
  assert.equal(clarificationRoutingText([user,assistant,answer],'Neuer Auftrag',17),'Neuer Auftrag');
  console.log('PASS frage_betreiber: structured private-chat question, bounded choices, credential rejection, stable conversation scope and spoken telephone fallback.');
}finally{rmSync(dir,{recursive:true,force:true});}

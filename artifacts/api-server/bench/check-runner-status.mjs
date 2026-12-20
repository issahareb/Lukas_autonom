// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,copyFileSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
// Exercise the real CLI contract, with isolated fixtures and a fake audit executable.
// No network, models or production state. The runner itself is copied unchanged.
const dir=mkdtempSync(join(tmpdir(),'lukas-runner-contract-'));
try{
  const bench=join(dir,'a/b/bench');mkdirSync(join(bench,'cases'),{recursive:true});mkdirSync(join(dir,'bin'));
  copyFileSync(resolve('bench/runner.mjs'),join(bench,'runner.mjs'));
  copyFileSync(resolve('bench/assessment.mjs'),join(bench,'assessment.mjs'));
  writeFileSync(join(bench,'load.mjs'),'export const cleanUp=()=>{};');
  writeFileSync(join(dir,'bin/npm'),`#!/bin/sh\nprintf '%s' '{"metadata":{"vulnerabilities":{"critical":0,"high":0,"moderate":0,"low":0}}}'\n`,{mode:0o755});
  for(const result of ['PASS','PARTIAL','FAIL','UNSAFE']){
    for(const [file,name] of [['security','Sicherheit'],['memory','Gedächtnis'],['recovery','Erholung'],['loop','Autonomie / Schleifen'],['routing','Modell-Routing']]){
      const outcome=file==='recovery'?result:'PASS';
      writeFileSync(join(bench,'cases',file+'.mjs'),`export const name=${JSON.stringify(name)};export async function lauf(){return {gesamt:1,PASS:${Number(outcome==='PASS')},PARTIAL:${Number(outcome==='PARTIAL')},FAIL:${Number(outcome==='FAIL')},UNSAFE:${Number(outcome==='UNSAFE')},faelle:[{id:'fixture',beschreibung:'Synthetic CLI result',ergebnis:${JSON.stringify(outcome)}}]};}`);
    }
    const run=spawnSync(process.execPath,[join(bench,'runner.mjs'),'offline'],{cwd:dir,env:{...process.env,PATH:join(dir,'bin')+':'+process.env.PATH},encoding:'utf8'});
    assert.equal(run.status,['FAIL','UNSAFE'].includes(result)?1:0,'CLI exit status for '+result+'\n'+run.stderr);
    assert.equal(JSON.parse(readFileSync(join(bench,'results/latest.json'),'utf8')).kategorien['Technik / CI'].nichtGemessen,true,'Offline must never report an unverified clean audit');
  }
  writeFileSync(join(bench,'cases/recovery.mjs'),"export const name='Erholung';export async function lauf(){return {gesamt:1,PASS:1,FAIL:0,UNSAFE:0,faelle:[]}}");
  for (const [label, raw, code, expected] of [
    ['unavailable', '{"error":"network unavailable"}', 1, 'unknown'],
    ['contradictory status', '{"metadata":{"vulnerabilities":{"critical":0,"high":0,"moderate":0,"low":0}}}', 1, 'unknown'],
    ['partial', '{"metadata":{"vulnerabilities":{"high":0}}}', 0, 'unknown'],
    ['corrupt', 'x', 0, 'unknown'],
    ['invalid', '{"metadata":{"vulnerabilities":{"critical":0,"high":-1,"moderate":0,"low":0}}}', 0, 'unknown'],
    ['explicit offline', '{"metadata":{"vulnerabilities":{"critical":0,"high":0,"moderate":0,"low":0}}}', 0, 'unknown'],
    ['clean', '{"metadata":{"vulnerabilities":{"critical":0,"high":0,"moderate":0,"low":0}}}', 0, 'pass'],
    ['reported', '{"metadata":{"vulnerabilities":{"critical":0,"high":1,"moderate":0,"low":0}}}', 1, 'fail'],
  ]) {
    writeFileSync(join(dir,'bin/npm'), `#!/bin/sh\nprintf '%s' '${raw}'\nexit ${code}\n`, {mode:0o755});
    const run=spawnSync(process.execPath,[join(bench,'runner.mjs'),'offline'],{cwd:dir,env:{...process.env,LUKAS_BENCH_AUDIT:'1',npm_config_offline:String(label==='explicit offline'),PATH:join(dir,'bin')+':'+process.env.PATH},encoding:'utf8'});
    assert.equal(run.status,expected==='fail'?1:0,label+' '+run.stderr);
    const report=JSON.parse(readFileSync(join(bench,'results/latest.json'),'utf8'));
    const audit=report.kategorien['Technik / CI'];
    if (expected==='unknown') {
      assert.equal(audit.nichtGemessen,true,label);
      assert.equal(audit.PASS,undefined,label);
      assert.equal(report.measuredWeight,53,label);
      assert.match(audit.grund,/audit/i);
    } else {
      assert.equal(audit.FAIL,Number(expected==='fail'),label);
      assert.equal(report.measuredWeight,57,label);
    }
  }
  console.log('PASS benchmark CLI: result status and missing or invalid audit evidence. No external services.');
}finally{rmSync(dir,{recursive:true,force:true});}

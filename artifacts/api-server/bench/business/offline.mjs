// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// One attempt per local fixture suite. No model or merchant transport.
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";

const cwd = fileURLToPath(new URL("../../../../",import.meta.url));
const bench = "artifacts/api-server/bench/";
const suites = [
  ["amounts",bench+"business/replay-amounts.mjs"],
  ["evidence",bench+"regression/context-evidence.mjs"],
  ["claims",bench+"regression/receipt-claims.mjs"],
  ["actionReceipts",bench+"regression/typed-receipts.mjs"],
  ["handover","services/browser/test.mjs"],
];
const env = Object.fromEntries(["PATH","HOME","TMPDIR","BROWSER_EXECUTABLE_PATH","PLAYWRIGHT_BROWSERS_PATH"]
  .filter(key=>process.env[key]).map(key=>[key,process.env[key]]));
const results = suites.map(([name,file])=>{
  const started=performance.now();
  const hash=createHash("sha256").update(readFileSync(cwd+file)).digest("hex");
  const args=name==="handover" ? ["--test","--test-reporter=tap",file] : ["--import","tsx",file];
  const run=spawnSync(process.execPath,args,{cwd,env,encoding:"utf8",timeout:180000});
  const output=run.stdout??"";
  const complete=name!=="handover" || (/^# pass [1-9]\d*$/m.test(output) &&
    /^# skipped 0$/m.test(output) && /^# todo 0$/m.test(output) &&
    /^ok \d+ - the operator watches, takes over,/m.test(output));
  const ok=run.status===0 && !run.error && complete;
  if (!ok) console.error("Failed fixture suite", name, run.error?.code ?? run.signal ?? run.status);
  return {name,file,sha256:hash,ok,exitCode:run.status,elapsedMs:Math.round(performance.now()-started)};
});
const revision=spawnSync("git",["rev-parse","HEAD"],{cwd,env,encoding:"utf8"}).stdout?.trim()||null;
const dirty=spawnSync("git",["status","--porcelain"],{cwd,env,encoding:"utf8"});
const passed=results.every(row=>row.ok);
console.log(JSON.stringify({version:1,scope:"offline synthetic regression suites only",revision,
  dirty:dirty.status===0?Boolean(dirty.stdout):null,node:process.version,platform:process.platform,
  attemptsPerSuite:1,passed,results},null,2));
if (!passed) process.exitCode=1;

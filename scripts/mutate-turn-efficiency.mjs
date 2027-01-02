// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Manual offline runner. Mutants are isolated under the OS temp directory.
import {mkdtempSync,readFileSync,writeFileSync,mkdirSync,rmSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {tmpdir} from "node:os";
import {join,dirname} from "node:path";
import {fileURLToPath} from "node:url";
const root=fileURLToPath(new URL("../",import.meta.url));
const model="lib/lukas-core/src/model/", cloud="services/cloud/src/";
const suite="scripts/turn-efficiency.test.mjs";
const mutations=[
  [model+"reusable-analysis.ts","[scope,content]","[content]"],
  [model+"reusable-analysis.ts","previous.until > now","previous.until >= now"],
  [model+"read-strategy.ts","this.repeats >= 2","this.repeats >= 3"],
  [model+"reviewed-routing.ts","r.samples<30","r.samples<29"],
  [model+"reviewed-routing.ts","r.regressions!==0","false"],
  [model+"reviewed-routing.ts","!sameTier(first.model,other.model)","false"],
  [cloud+"pool-policy.ts","0.75","0.50"],
  [cloud+"pool-policy.ts","row.debt || row.risk","row.debt"],
  [cloud+"pool-policy.ts","c.remaining-kept);\n  if (!row.member","c.remaining);\n  if (!row.member"],
  [cloud+"cost-ledger.ts","count-1n","0n"],
  [cloud+"cost-ledger.ts","total+=bound;","total+=2n*bound;"],
  ["scripts/reviewed-routes.mjs","r.synthetic!==false","false"]
];
const dir=mkdtempSync(join(tmpdir(),"lukas-mutants-"));
const run=()=>spawnSync(process.execPath,["--experimental-strip-types","--test","--test-reporter=tap",suite],
  {cwd:dir,encoding:"utf8",timeout:30000,env:{PATH:process.env.PATH}});
try {
  for(const path of new Set([suite,...mutations.map(r=>r[0])])){
    mkdirSync(dirname(join(dir,path)),{recursive:true});
    writeFileSync(join(dir,path),readFileSync(join(root,path)));
  }
  writeFileSync(join(dir,"package.json"),'{"type":"module"}');
  const baseline=run();
  if (baseline.status!==0) throw Error(baseline.stdout+baseline.stderr);
  for (const [file,original,mutant] of mutations) {
    const path=join(dir,file), source=readFileSync(path,"utf8");
    if (source.split(original).length!==2) throw Error("Ambiguous mutation "+original);
    writeFileSync(path,source.replace(original,mutant));
    const r=run();
    writeFileSync(path,source);
    const killed=r.status===1 && /ERR_ASSERTION|AssertionError/.test(r.stdout);
    console.log(file,original,killed?"killed":r.status===0?"survived":"runner error");
    if(!killed) process.exitCode=1;
  }
} finally { rmSync(dir,{recursive:true,force:true}); }

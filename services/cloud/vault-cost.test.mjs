// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// In-memory tariff and mutation cases. No S3, credentials or live database.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
const dir=new URL("./src/",import.meta.url);
const src=await readFile(new URL("vault-cost.ts",dir),"utf8");
const fixture={standard:2**30,archive:0,backup:0,railway:0,edge:0,copied:0,retrieved:0,
  minimumHoursBytes:0,gateways:false,worker:false,hours:720};
async function exercise(contents) {
  const b=await build({stdin:{contents,loader:"ts",resolveDir:fileURLToPath(dir)},
    bundle:true,write:false,platform:"node",format:"esm"});
  const {vaultQuote}=await import("data:text/javascript;base64,"+Buffer.from(b.outputFiles[0].contents).toString("base64"));
  const cost=(changes,fx=1)=>vaultQuote({...fixture,...changes},fx);
  for(const field of ["standard","archive","backup","railway","retrieved","edge","copied","minimumHoursBytes"])
    for(const invalid of [-1,NaN,Infinity]) assert.throws(()=>cost({[field]:invalid}));
  for(const bad of [0,.09,NaN,Infinity,11]) assert.throws(()=>cost({},bad));
  assert.equal(cost({}).lines.standard,13803);
  assert.equal(cost({standard:0,archive:2**30}).lines.activeArchive,4443);
  assert.equal(cost({standard:0,archive:0,minimumHoursBytes:2190*2**30}).lines.activeArchive,13513);
  assert.equal(cost({standard:0,railway:1e9}).lines.railwayUSD,50000);
  assert.equal(cost({standard:0,railway:1e9},.8).lines.railwayUSD,50000);
  assert.equal(cost({standard:0,retrieved:2**30}).lines.archiveReads,18000);
  assert.equal(cost({standard:0,backup:1e9}).lines.glacier,2460);
  assert.equal(cost({standard:0,gateways:true,worker:true}).micros,30000000);
  assert.equal(cost({standard:0,edge:41e12,gateways:true,worker:true,copied:21e12}).micros,32000000);
  assert.equal(cost({standard:0,gateways:true,railway:1e9}).lines.railwayUSD,50000);
  assert.equal(cost({standard:0,backup:0}).micros,0);
  for(const users of [100,1000,10000]) {
    const standard=users*(.8*100*2**20+.18*5*2**30+.02*20*2**30);
    const quote=cost({standard,gateways:users>=1000,worker:users>=10000});
    assert.ok(6.311+quote.micros/1e6/(users*.2)<7.20);
    assert.ok(cost({standard:standard*5}).micros>quote.micros);
    assert.equal(quote.micros,Object.values(quote.lines).reduce((a,b)=>a+b,0));
  }
}
await exercise(src);
for (const [needle,change] of [[".00001917",".000001917"],[".00000617","0"],[".000082","0"],
    ["*.018","*0"],["/gb*.05","/gb*0"],["u.gateways?20","u.gateways?0"],["u.worker?10","u.worker?0"],
    ["+u.minimumHoursBytes","+0"],["u.edge/tb-40","u.edge/tb-41"]]) {
  assert.ok(src.includes(needle));
  await assert.rejects(exercise(src.replace(needle,change)),{name:"AssertionError"});
}

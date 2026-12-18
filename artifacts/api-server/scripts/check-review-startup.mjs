// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Only synthetic evidence. Neither an actual database nor a provider is used.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const startup = readFileSync(new URL("../src/index.ts", import.meta.url), "utf8");
assert.match(startup, /await requireReviewReceipt\(\);\s*await initReviews\(\);/);
assert.match(startup, /catch\([^)]*\)\s*\{[^}]*[\s\S]{0,300}?sperreSelbststart\(grund\)/);
assert.doesNotMatch(startup, /review-probe|reviewProbe\(|manual-review/);

// The coverage preloader saves each bundle before cleanup. c8 requires
// file URLs to map its inline source maps back to the TypeScript modules.
async function load(options) {
  const dir = mkdtempSync(join(process.cwd(), ".review-startup-check-"));
  try {
    const outfile = join(dir, "check.mjs");
    await build({ ...options, outfile });
    return await import(pathToFileURL(outfile).href);
  } finally {
    rmSync(dir, {recursive:true, force:true});
  }
}
const deps=[];
const {requireReviewReceipt} = await load({
  entryPoints:["src/lib/review-receipt.ts"],  bundle:true,
  platform:"node", format:"esm",
  plugins:[{name:"only-receipt",setup(b){
    b.onResolve({filter:/.*/}, args=>{
      if(args.kind==="entry-point")return;
      deps.push(args.path);
      if(args.path!=="@workspace/db")throw Error("unexpected dependency");
      return {path:"fake-db",namespace:"local"};
    });
    b.onLoad({filter:/.*/,namespace:"local"},()=>({
      contents:'export const pool={query:(...args)=>globalThis.__fakeReceiptQuery(...args)}'
    }));
  }}],
});
assert.deepEqual(deps,["@workspace/db"]);
const queries=[];
try {
  for (const result of [1,0,null,2,"42P01","timeout"]) {
    globalThis.__fakeReceiptQuery = async (sql, params) => {
      queries.push([sql,params]);
      if (typeof result === "string") throw Object.assign(Error(result),{code:result});
      return {rowCount:result};
    };
    if (result===1) await requireReviewReceipt();
    else await assert.rejects(requireReviewReceipt(),result==="timeout" ? {message:result} : {name:"ReviewReceiptMissing"});
  }
} finally { delete globalThis.__fakeReceiptQuery; }
assert.equal(queries.length,6);
for (const [sql,params] of queries) {
  assert.match(sql,/^SELECT 1 FROM lukas_review_checks WHERE marker=\$1 AND passed_at IS NOT NULL$/);
  assert.deepEqual(params,["intelligence-2-qa-1"]);
}
const {reviewProbe} = await load({
  entryPoints:["src/lib/review-probe.ts"],bundle:true,platform:"node",format:"esm",
  plugins:[{name:"no-live-dependencies",setup(b){
    b.onResolve({filter:/^(@workspace\/db|\.\/supervision|\.\/ai\/model-client)$/},()=>({path:"stub",namespace:"local"}));
    b.onLoad({filter:/.*/,namespace:"local"},()=>({contents:
      'function stop(){throw Error("called a dependency")} export const pool={connect:stop},checkDraft=stop,grade=stop,learned=stop,pickReviewer=stop,remember=stop,callLukasModel=stop;'
    }));
  }}],
});
for(const options of [undefined,{}, {allowPaid:false}, {allowPaid:"true"}]){
  await assert.rejects(reviewProbe(options),/explicit consent/);
}
console.log("PASS startup reads exactly one review receipt. Missing, invalid and unavailable receipts block automatic work. No live probes.");

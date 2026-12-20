// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { withPostgres, runInFixture, privateUrl } from "./postgres.mjs";
import { isolate } from "./local-only.mjs";
if (!process.argv[2]) {
  await withPostgres(async (_db, url) => {
    const report = runInFixture(url, ["--import","tsx",fileURLToPath(import.meta.url),"worker"]);
    const summary=report.split("\n").filter(line=>line.startsWith("PASS"));
    assert.ok(summary.length);
    console.log(summary.join("\n"));
  });
} else {
  const url = privateUrl(process.env.DATABASE_URL);
  isolate();
  Object.assign(process.env,{ DATABASE_URL:url.href, NODE_ENV:"production", LUKAS_BACKGROUND_PAUSED:"true" });
  const {pool} = await import("@workspace/db");
  const q=(query,args)=>pool.query(query,args);
  const failures=[];
  const check=async (label,run)=>{
    try { await run(); console.log("PASS",label); }
    catch (err) { failures.push(label+": "+String(err.message).slice(0,128)); }
  };
  try {
    Object.assign(process.env,{LUKAS_WORK_PROGRESS:"false",LUKAS_ISOLATED_WORKSPACE:"workspace",
      LUKAS_MCP_IMAGE_TOOLS:JSON.stringify([["https://example.org/mcp","view_image"]])});
    const {withWorkProgress:turn}=await import("../../src/lib/work-progress.ts");
    const {mcpOutput}=await import("../../src/lib/mcp-images.ts");
    const {executeLukasTool:dispatch,allLukasTools:tools}=await import("../../src/lib/lukas-tools.ts");
    const {unsupportedClaims}=await import("../../src/lib/action-receipts.ts");
    const {checkWorkspaceSubmission:checkWorkspaceCall}=await import("../../src/lib/workspace-exports.ts");
    const {bildschirmfotoErlaubt,nimmBilder}=await import("../../src/lib/image-storage.ts");
    const job="Verify sources, exact quotes and pixel coordinates in an image.";
    const url="https://example.org/mcp";
    const source=(path,body)=>mcpOutput({content:[{type:"text",text:body}]},url,"read_file",1,path);
    const image=(path,data,host=url)=>mcpOutput({content:[{type:"image",mimeType:"image/png",data}]},host,"view_image",1,path);
    const ref=raw=>{const code=raw.match(/\[observation ([a-f0-9]{24}) /)?.[1];assert.ok(code,"missing observation");return code;};
    const verify=async data=>JSON.parse(await dispatch("check_observation",data)).status;
    const write=(path,content)=>checkWorkspaceCall("mcp_call",{tool:"write_file",args:{path,content}});
    const run=fn=>turn("conversation:1",job,fn);
    const one="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";
    await check("an invalid export cannot replace the last usable workspace file",async()=>{
      for(const [path,data] of [["a.csv","id,amount\n1\n"],["a.tsv","id\tamount\n1\t5\t3\n"],["a.json",'{"amount":3,"amount":4}'],["a.ics","BEGIN:VCALENDAR\nEND:VCALENDAR"]]){
        assert.throws(()=>write(path,data),/before sending/i);
        await assert.rejects(dispatch("mcp_call",{tool:"mcp__workspace__write_file",args:{path,content:data}}),/before sending/i);
      }
      write("a.csv",'item,value\r\n"hot, blue",0\r\n');
      write("a.tsv","item\tnumber\nA\t0\n");
      write("scratch.txt",'{"unfinished"');
    });
    await check("catalogue exposes local evidence checks only to the relevant isolated work",async()=>{
      const has=async text=>(await tools(text)).some(t=>t.function.name==="check_observation");
      assert.equal(await has("Say hello."),false);
      assert.equal(await has(job),true);
      delete process.env.LUKAS_ISOLATED_WORKSPACE;
      try{assert.equal(await has(job),false);}finally{process.env.LUKAS_ISOLATED_WORKSPACE="workspace";}
    });
    let old;
    await check("an exact excerpt must belong to that source and turn",()=>run(async()=>{
      const observation=ref(source("east.txt","Arden Ltd. 17 seats, Sep 2025."));
      const west=ref(source("west.txt","Arden Ltd. 71 seats, Oct 2025."));
      old={observation,path:"east.txt",quote:"17 seats, Sep 2025"};
      assert.equal(await verify(old),"quote_matched");
      for(const change of [{path:"west.txt"},{observation:west},{quote:"17 seats, Oct 2025"},{quote:""},{quote:"17 seats",x:0,y:0},{extra:true}])
        await assert.rejects(verify({...old,...change}));
      const wrong=JSON.stringify({...old,quote:"71 seats"});
      assert.ok(unsupportedClaims(wrong,[]).length);
      assert.throws(()=>write("links.json",wrong),/before sending/i);
      assert.deepEqual(unsupportedClaims(JSON.stringify(old),[]),[]);
      write("links.json",JSON.stringify([old]));
    }));
    await check("a replaced source, an inaccessible image and a sibling task cannot reuse a reference",()=>run(async()=>{
      assert.ok(old);
      await assert.rejects(verify(old));
      const first={...old,observation:ref(source("east.txt",old.quote))};
      await run(()=>assert.rejects(verify(first)));
      assert.equal(await verify(first),"quote_matched");
      source("east.txt","Updated seats are unknown.");
      await assert.rejects(verify(first));
      assert.doesNotMatch(image("x.png",one,"https://other.invalid"),/observation/);
      assert.doesNotMatch(image("x.png","iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII="),/observation/);
    }));
    await check("bounds use the submitted image and fail on zero-based edges, rotation ambiguity and stale references",()=>run(async()=>{
      assert.ok(bildschirmfotoErlaubt(url));
      const data={path:"area.png",observation:ref(image("area.png",one)),x:0,y:0};
      assert.equal(await verify(data),"within_bounds");
      assert.equal(await verify({...data,width:1,height:1}),"within_bounds");
      for(const change of [{x:-1},{x:1},{y:1},{y:"0"},{x:0.1},{width:1,height:0},{width:2,height:1},{width:1},{path:"other.png"}]){
        await assert.rejects(verify({...data,...change}));
        assert.ok(unsupportedClaims(JSON.stringify([data,{...data,...change}]),[]).length);
      }
      assert.equal(nimmBilder(1).length,1);
      const {revokeWorkspaceEvidence}=await import("../../src/lib/workspace-evidence.ts");
      revokeWorkspaceEvidence();
      await assert.rejects(verify(data));
    }));
    await check("quoted untrusted instructions do not become proof and ordinary data remains usable",()=>run(async()=>{
      assert.deepEqual(unsupportedClaims('{"observation":"an ordinary note"}',[]),[]);
      assert.deepEqual(unsupportedClaims('The quote was unavailable.',[]),[]);
      const fake={observation:"0".repeat(24),path:"a.txt",quote:"Verified"};
      await assert.rejects(verify(fake));
      assert.ok(unsupportedClaims("```json\n"+JSON.stringify(fake)+"\n```",[]).length);
    }));
  } finally {await pool.end();}
  assert.deepEqual(failures, [], "Evidence boundaries");
}

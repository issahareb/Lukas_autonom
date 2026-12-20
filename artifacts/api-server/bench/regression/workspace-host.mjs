// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// An installed API, fresh Postgres, real authenticated HTTP and SDK calls.
// The model and bridge are local test doubles. No task commands execute.
import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { withPostgres } from "./postgres.mjs";
import "./workspace-loopback.mjs";

const root=fileURLToPath(new URL("../../../../",import.meta.url));
const tools=["exec","read_file","write_file","view_image"];
const loopback="127.0.0.1";
const images=[];
const commands=[];
const requests=[];
const invalid=[];
const png="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";

async function local(handler){
  const server=createServer(async(req,res)=>{
    try {
      // The SDK may probe the optional SSE channel after initialization.
      if(handler===bridge && req.method==="GET" && req.url==="/mcp"){
        assert.equal(req.headers.authorization,undefined);
        res.writeHead(405);res.end();return;
      }
      assert.equal(req.method,"POST");
      const parts=[];
      for await(const part of req)parts.push(part);
      const body=JSON.parse(Buffer.concat(parts).toString());
      handler(req,res,body);
    } catch (error) {invalid.push([handler.name,req.method,error?.stack?.match(/workspace-host\.mjs:(\d+)/)?.[1]]);res.writeHead(400);res.end();}
  });
  server.listen(0,loopback);
  await once(server,"listening");
  return {url:"http://"+loopback+":"+server.address().port,port:String(server.address().port),
    async close(){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}};
}
function json(res,body){res.writeHead(200,{"content-type":"application/json"});res.end(JSON.stringify(body));}
function bridge(req,res,body){
  assert.equal(req.headers.authorization,undefined);
  assert.equal(req.url,"/mcp");
  const reply=result=>json(res,{jsonrpc:"2.0",id:body.id,result});
  if(body.method==="initialize")return reply({protocolVersion:body.params.protocolVersion,
    capabilities:{tools:{}},serverInfo:{name:"workspace",version:"1"}});
  if(body.method.startsWith("notifications/")){res.writeHead(202);res.end();return;}
  if(body.method==="tools/list")return reply({tools:tools.map(name=>({name,inputSchema:{type:"object"}}))});
  assert.equal(body.method,"tools/call");
  assert.equal(body.params.name,"view_image");
  assert.equal(body.params.arguments.path,"chart.png");
  commands.push(body.params.name);
  reply({content:[{type:"image",mimeType:"image/png",data:png}]});
}
function model(req,res,body){
  assert.equal(req.url,"/v1/chat/completions");
  assert.equal(body.model,"glm-5");
  assert.ok(!JSON.stringify(body).includes(png));
  const first=requests.length===0;
  requests.push(body.model);
  if(!first){
    const matched=body.messages.some(m=>m.role==="tool"&&m.tool_call_id==="img");
    assert.ok(matched);
    assert.ok(JSON.stringify(body.messages).includes("Werkzeugbild"));
    images.push("omitted");
  }
  const assistant=first?{role:"assistant",content:null,tool_calls:[{id:"img",type:"function",
      function:{name:"mcp_call",arguments:JSON.stringify({server:"workspace",tool:"view_image",args:{path:"chart.png"}})}}]}:
    {role:"assistant",content:"No direct visual inspection. Request a text export."};
  const usage={prompt_tokens:128,completion_tokens:10};
  const finish_reason=first?"tool_calls":"stop";
  if(body.stream){
    const delta=first?{...assistant,tool_calls:assistant.tool_calls.map(t=>({...t,index:0}))}:assistant;
    const frame={model:"glm-5",choices:[{index:0,finish_reason,delta}],usage};
    res.writeHead(200,{"content-type":"text/event-stream"});
    res.end("data: "+JSON.stringify(frame)+"\n\ndata: [DONE]\n\n");
  } else json(res,{model:"glm-5",choices:[{index:0,finish_reason,message:assistant}],usage});
}

await withPostgres(async(db,url)=>{
  const home=await mkdtemp(join(tmpdir(),"lukas-offline-worker-"));
  const rpc=await local(bridge),provider=await local(model),portPicker=await local(()=>{});
  await portPicker.close();
  const endpoint=rpc.url+"/mcp";
  const base=provider.url+"/v1";
  const token=randomBytes(32).toString("hex");
  const modelSlots=Object.fromEntries(["FAST","GENERAL","REASONING","VISION","CODE","LONG_CONTEXT","VOICE"]
    .flatMap(key=>["LUKAS_MODEL_","LUKAS_MODEL_FALLBACK_"].map(prefix=>[prefix+key,"local:glm-5"])));
  const child=spawn(process.execPath,["scripts/start-local.mjs"],{
    cwd:root,env:{
      PATH:process.env.PATH,TMPDIR:tmpdir(),HOME:home,LANG:"C.UTF-8",NODE_ENV:"production",LOG_LEVEL:"error",
      PORT:portPicker.port,DATABASE_URL:url,NODE_OPTIONS:"--import="+new URL("./workspace-loopback.mjs",import.meta.url).href,
      LUKAS_API_TOKEN:token,LUKAS_DATENORDNER:join(home,"db"),LUKAS_DATEN_DIR:join(home,"state"),
      LUKAS_PUBLIC_URL:portPicker.url,LUKAS_BACKGROUND_PAUSED:"true",LUKAS_AUTONOMY_ENABLED:"false",
      LUKAS_ISOLATED_WORKSPACE:"workspace",LUKAS_TASK_SECONDS:"40",LUKAS_MCP_IMAGE_TOOLS:JSON.stringify([[endpoint,"view_image"]]),
      LUKAS_CORE_MODEL:"local:glm-5",LUKAS_FAST_MODEL:"local:glm-5",LUKAS_LOCAL_BASE_URL:base,
      LUKAS_FREE_LOCAL_ROUTE:JSON.stringify(["glm-5",base]),...modelSlots
    },stdio:["ignore","ignore","pipe"]});
  let error="";
  child.stderr.on("data",chunk=>{error=(error+String(chunk)).slice(-8192);});
  const exit=once(child,"exit");
  const call=async(method,path,body)=>{
    const res=await fetch(portPicker.url+"/api"+path,{method,headers:{authorization:"Bearer "+token,
      "content-type":"application/json"},body:body?JSON.stringify(body):undefined,redirect:"error",signal:AbortSignal.timeout(20000)});
    assert.ok(res.ok,method+" "+path+" failed with HTTP "+res.status);
    return res.headers.get("content-type")?.includes("application/json")?res.json():res.text();
  };
  try {
    let ready=false;
    for(let i=0;i<200;i++){
      if(child.exitCode!==null)throw Error(error.match(/Worker attempted a non-loopback (?:connection|bind)/)?.[0]??"The isolated worker did not boot");
      try { await call("GET","/healthz"); ready=true; break; }
      catch (e) { if(e.name!=="TypeError")throw e; }
      await delay(200);
    }
    assert.ok(ready);
    assert.deepEqual((await call("GET","/lukas/mcp")).servers,[]);
    const id=(await call("POST","/lukas/mcp",{name:"workspace",url:endpoint})).id;
    const target="/lukas/mcp/"+id;
    await call("PATCH",target,{enabled:true,riskTier:"R1",selectedTools:[]});
    const registration=await call("POST",target+"/connect",{});
    assert.equal(registration.tools,4);
    const list=(await call("GET","/lukas/mcp")).servers;
    assert.equal(list.length,1);
    assert.equal(list[0].slug,"workspace");
    assert.equal(list[0].url,endpoint);
    assert.deepEqual(list[0].tools.map(t=>t.name).sort(),[...tools].sort());
    const chat=(await call("POST","/anthropic/conversations",{title:"Local probe"})).id;
    const stream=await call("POST","/anthropic/conversations/"+chat+"/messages",{content:"Inspect the file chart.png in the workspace.",attachmentIds:[]});
    assert.deepEqual(invalid,[]);
    assert.deepEqual(requests,["glm-5","glm-5"]);
    assert.deepEqual(commands,["view_image"]);
    assert.deepEqual(images,["omitted"]);
    assert.ok(stream.includes("No direct visual inspection."));
    assert.ok(stream.includes('"done":true'));
    assert.equal((await db.query("SELECT id FROM lukas_erfahrungen")).rowCount,0);
    console.log("PASS installed API launched privately with a fresh schema, four tools, one image and two local text requests");
  } finally {
    if(child.exitCode===null&&child.signalCode===null)child.kill("SIGTERM");
    await exit;
    await rpc.close();await provider.close();
    await rm(home,{recursive:true,force:true});
  }
},{migrate:false});

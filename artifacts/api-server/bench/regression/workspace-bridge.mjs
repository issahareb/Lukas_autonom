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
    process.env.LUKAS_ISOLATED_WORKSPACE="workspace";
    const {createServer}=await import("node:http");
    const {once}=await import("node:events");
    const {withWorkspaceEvidence:turn}=await import("../../src/lib/workspace-evidence.ts");
    const {mcpOutput}=await import("../../src/lib/mcp-images.ts");
    const {executeLukasTool:dispatch,allLukasTools}=await import("../../src/lib/lukas-tools.ts");
    const {nimmBilder:takeImages}=await import("../../src/lib/image-storage.ts");
    const {connectAndListTools}=await import("../../src/lib/mcp.ts");
    const {WorkspaceExitError}=await import("../../src/lib/workspace-tools.ts");
    const png={type:"image",mimeType:"image/png",data:"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII="};
    let status="ok";
    const calls=[];
    const registered=["exec","read_file","write_file","view_image"];
    const server=createServer(async(req,res)=>{
      if(req.method!=="POST"){res.writeHead(405);res.end();return;}
      assert.equal(req.url,"/mcp");
      assert.equal(req.headers.authorization,undefined);
      const parts=[];
      for await(const data of req) parts.push(data);
      const message=JSON.parse(Buffer.concat(parts).toString());
      const reply=result=>{res.writeHead(200,{"content-type":"application/json"});res.end(JSON.stringify({jsonrpc:"2.0",id:message.id,result}));};
      if(message.method==="initialize")
        return reply({protocolVersion:message.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:"workspace",version:"1"}});
      if(message.method.startsWith("notifications/")){res.writeHead(202);res.end();return;}
      if(message.method==="tools/list")
        return reply({tools:registered.map(name=>({name,inputSchema:{type:"object"}}))});
      assert.equal(message.method,"tools/call");
      const {name}=message.params;
      calls.push(name);
      if(status==="delayed"){
        const timer=setTimeout(()=>reply({content:[png]}),8000);
        res.on("close",()=>clearTimeout(timer));
        return;
      }
      const replies={exec:"[exit 0]\nOK",read_file:"[bytes 0..15, exclusive]\nInvoice paid A.\n[end]",write_file:"2 bytes written: draft.txt"};
      const text=status==="ok"?replies[name]:status;
      reply({content:name==="view_image"&&status==="ok"?[png]:[{type:"text",text}]});
    });
    server.listen(0,"127.0.0.1");
    await once(server,"listening");
    const endpoint="http://127.0.0.1:"+server.address().port+"/mcp";
    const job="Verify source quotes and pixel coordinates in an image.";
    const ref=raw=>raw.match(/\[observation ([a-f0-9]{24}) /)?.[1];
    const args={exec:{command:"placeholder"},read_file:{path:"invoice.txt"},write_file:{path:"draft.txt",content:"OK"},view_image:{path:"grid.png"}};
    const run=tool=>dispatch("mcp_call",{server:"workspace",tool,args:args[tool]},{conversationId:1});
    try{
      await q("INSERT INTO lukas_conversations(id,title) VALUES(1,'offline fixture')");
      const {id}=(await q("INSERT INTO lukas_mcp_servers(slug,name,url,risk_tier) VALUES('workspace','workspace',$1,'R1') RETURNING id",[endpoint])).rows[0];
      assert.deepEqual((await connectAndListTools(id)).map(t=>t.name),registered);
      await allLukasTools(job);
      const images=()=>{process.env.LUKAS_MCP_IMAGE_TOOLS=JSON.stringify([[endpoint,"view_image"]]);};
      await check("a host-pinned loopback image and read receipt survive the actual MCP client",()=>turn(job,async()=>{
        images();
        status="ok";
        assert.match(await run("exec"),/exit 0/);
        assert.ok(ref(await run("read_file")));
        assert.match(await run("write_file"),/bytes written/);
        const observation=ref(await run("view_image"));
        assert.ok(observation);
        assert.equal(takeImages(2).length,0);
        assert.equal(takeImages(1)[0].datenUrl,"data:image/png;base64,"+png.data);
        assert.deepEqual(calls,registered);
        assert.match(await dispatch("check_observation",{path:"grid.png",observation,x:0,y:0}),/within_bounds/);
      }));
      await check("host, tool, isolation, content and operator restrictions are independent",async()=>{
        const receive=(part=png,host=endpoint,tool="view_image")=>mcpOutput({content:[part]},host,tool,1,"grid.png");
        for (const [host,tool] of [[endpoint,"exec"],[endpoint+"/other","view_image"],
          ["http://localhost:9000/mcp","view_image"],["http://example.invalid/mcp","view_image"],
          [endpoint+"?secret=denied","view_image"]]) {
          process.env.LUKAS_MCP_IMAGE_TOOLS=JSON.stringify([[host,tool]]);
          assert.equal(receive(png,host,tool),"[image]");
        }
        images();
        delete process.env.LUKAS_ISOLATED_WORKSPACE;
        try {assert.equal(receive(),"[image]");}
        finally {process.env.LUKAS_ISOLATED_WORKSPACE="workspace";}
        assert.equal(receive({...png,data:"broken"}),"[image]");
        assert.equal(receive(png,"http://127.0.0.1:2/mcp"),"[image]");
        process.env.LUKAS_BROWSER_BILDER_SPERRE="127.0.0.1";
        try{assert.equal(receive(),"[image]");}
        finally{delete process.env.LUKAS_BROWSER_BILDER_SPERRE;}
        for(const flag of ["aus","off","false","0"]){
          process.env.LUKAS_BROWSER_BILDER=flag;
          try{assert.equal(receive(),"[image]");}
          finally{delete process.env.LUKAS_BROWSER_BILDER;}
        }
        delete process.env.LUKAS_MCP_IMAGE_TOOLS;
        assert.equal(receive(),"[image]");
        assert.equal(takeImages(1).length,0);
      });
      await check("international screenshot opt-outs apply to explicitly permitted HTTPS inputs",async()=>{
        const https="https://images.example.invalid/mcp";
        process.env.LUKAS_MCP_IMAGE_TOOLS=JSON.stringify([[https,"view_image"]]);
        for(const flag of ["aus","off","false","0"]) {
          process.env.LUKAS_BROWSER_BILDER=flag;
          try {
            assert.equal(mcpOutput({content:[png]},https,"view_image",3,"grid.png"),"[image]");
            assert.equal(takeImages(3).length,0);
          } finally {delete process.env.LUKAS_BROWSER_BILDER;}
        }
        delete process.env.LUKAS_MCP_IMAGE_TOOLS;
      });
      await check("a partial transfer, wrong target or invalid response cannot count as completed work",()=>turn(job,async()=>{
        for (const [tool,reply] of [
          ["write_file","OK"], ["write_file","3 bytes written: draft.txt"],
          ["write_file","2 bytes written: subdir/wrong.txt"],
          ["write_file","2 bytes written: mydraft.txt"],
          ["view_image","The image was too large."],["exec","No receipt"],["exec","[exit None]\nnot executed"],
          ["exec","[exit 0] arbitrary"],["read_file",""],
          ["read_file","[bytes 0..5, exclusive]\nabc\n[end]"],
          ["read_file","[bytes 1..4, exclusive]\nabc\n[end]"],
          ["read_file","[bytes 0..3, exclusive]\n€\n[next_offset=4]"],
        ]) {
          status=reply;
          await assert.rejects(run(tool),/unconfirmed|receipt|image|file/i);
        }
        status="ok";
        delete process.env.LUKAS_MCP_IMAGE_TOOLS;
        await assert.rejects(run("view_image"),/image/i);
        assert.deepEqual(takeImages(1),[]);
        images();
        status="[bytes 0..3, exclusive]\n€\n[next_offset=3]";
        assert.ok(ref(await run("read_file")));
        status="3 bytes written: /work/sub/draft.txt";
        assert.match(await dispatch("mcp_call",{server:"workspace",tool:"write_file",
          args:{path:"sub/draft.txt",content:"€"}},{conversationId:1}),/bytes written/);
        status="0 bytes written: /work/draft.txt";
        assert.match(await dispatch("mcp_call",{server:"workspace",tool:"write_file",
          args:{path:"draft.txt",content:""}},{conversationId:1}),/bytes written/);
      }));
      await check("a verified transfer error is never a successful file write",async()=>{
        status="[error] Upload verification failed. Prior file preserved.";
        await assert.rejects(run("write_file"),/Upload verification failed/);
      });
      await check("a failed read cannot become quote evidence and a valid page can describe a failure",()=>turn(job,async()=>{
        status="[error] File was not read.";
        await assert.rejects(run("read_file"),/File was not read/);
        status="[bytes 0..14, exclusive]\n[error] Sample\n[end]";
        assert.ok(ref(await run("read_file")));
      }));
      await check("nonzero exits remain diagnostic and carry their output",async()=>{
        status="[exit 2]\nModuleNotFoundError: example";
        await assert.rejects(run("exec"),e=>e instanceof WorkspaceExitError && /ModuleNotFoundError/.test(e.message));
        status="[exit 0]\n[error] Sample text";
        assert.match(await run("exec"),/Sample text/);
      });
      await check("ordinary text from a remote service stays text",async()=>{
        delete process.env.LUKAS_ISOLATED_WORKSPACE;
        try{
          const text="[error] Data in a non-workspace tool";
          assert.equal(mcpOutput({content:[{type:"text",text}]},"https://other.invalid/mcp","read_file",1),text);
        } finally {process.env.LUKAS_ISOLATED_WORKSPACE="workspace";}
      });
      await check("a contaminated host profile cannot enter the isolated task prompt",async()=>{
        const {buildSystemPrompt}=await import("../../src/lib/system-prompt.ts");
        const {setzeProfilStand:setProfile}=await import("../../src/lib/operator.ts");
        const {setLukasStatus}=await import("../../src/lib/lukas-status.ts");
        setProfile({name:"Canaryowner",firma:"Canaryindustry",art:"selbststaendig",eingerichtet:true});
        process.env.LUKAS_OWNER_NAME="Canaryalternative";
        await setLukasStatus({obsession:"Canaryinterest"});
        try {
          const prompt=await buildSystemPrompt("Review the plan for this week and verify file contents");
          assert.match(prompt,/Only the isolated workspace/);
          assert.doesNotMatch(prompt,/Canary(owner|industry|interest|alternative)/);
          assert.match(prompt,/Verify deliverables/);
          delete process.env.LUKAS_ISOLATED_WORKSPACE;
          assert.match(await buildSystemPrompt("Review my profile"),/Canaryowner/);
        } finally {
          process.env.LUKAS_ISOLATED_WORKSPACE="workspace";
          delete process.env.LUKAS_OWNER_NAME;
          setProfile(null);
        }
      });
      await check("an isolated task cannot teach an error, a preference or a mood to its owner",async()=>{
        const {merkeErfahrung:record,merkeBewertung:rate}=await import("../../src/lib/learning.ts");
        const {fuehleWerkzeug:feel}=await import("../../src/lib/emotion-engine.ts");
        const event={werkzeug:"mcp_call",eingabe:{tool:"exec"},conversationId:1,ergebnis:"test",gelungen:false};
        await record(event);
        await rate({conversationId:1,messageId:1,gut:false,notiz:"diagnostic"});
        await feel({...event,grund:"test"});
        const counts=async()=>[(await q("SELECT id FROM lukas_erfahrungen WHERE conversation_id=1")).rowCount,
          (await q("SELECT id FROM lukas_emotions")).rowCount];
        assert.deepEqual(await counts(),[0,0]);
        delete process.env.LUKAS_ISOLATED_WORKSPACE;
        try {
          const {withoutPersonalKnowledge}=await import("@workspace/lukas-core/agent/knowledge-privacy");
          await withoutPersonalKnowledge(async()=>{await record(event);await feel({...event,grund:"test"});});
          assert.deepEqual(await counts(),[0,0]);
          await record(event);
          await feel({...event,grund:"test"});
          assert.deepEqual(await counts(),[1,1]);
        } finally {process.env.LUKAS_ISOLATED_WORKSPACE="workspace";}
      });
      await check("an isolated chat routes a real tool image exactly once and leaves no learning rows",async()=>{
        status="ok";
        images();
        const base="http://127.0.0.1:39518/v1";
        Object.assign(process.env,{LUKAS_LOCAL_BASE_URL:base,LUKAS_FREE_LOCAL_ROUTE:JSON.stringify(["offline",base]),
          LUKAS_MODEL_GENERAL:"local:offline",LUKAS_MODEL_FAST:"local:offline",LUKAS_MODEL_REASONING:"local:offline",
          LUKAS_MODEL_CODE:"local:offline",LUKAS_MODEL_VISION:"local:offline",LUKAS_MODEL_LONG_CONTEXT:"local:offline",
          LUKAS_CORE_MODEL:"local:offline",LUKAS_FAST_MODEL:"local:offline",LUKAS_TASK_SECONDS:"40"});
        const {default:express}=await import("express");
        const app=express();
        const original=globalThis.fetch;
        const payloads=[];
        globalThis.fetch=async (target,init)=>{
          if (String(target)===endpoint) return original(target,init);
          assert.equal(String(target),base+"/chat/completions");
          payloads.push(JSON.parse(init.body));
          const tool=payloads.length===1;
          const message=tool?{role:"assistant",content:null,tool_calls:[{type:"function",id:"fixture_image",function:{
            name:"mcp_call",arguments:JSON.stringify({server:"workspace",tool:"view_image",args:{path:"grid.png"}})}}]}:
            {role:"assistant",content:process.env.LUKAS_TEXT_ONLY_MODELS?"I inspected the pixels in grid.png.":"Synthetic image received."};
          if(payloads.at(-1).stream) {
            const delta=tool ? {role:"assistant",tool_calls:message.tool_calls.map(t=>({...t,index:0}))} : message;
            const chunk={model:"offline",choices:[{index:0,finish_reason:tool?"tool_calls":"stop",delta}],
              usage:{prompt_tokens:120,completion_tokens:10}};
            return new Response("data: "+JSON.stringify(chunk)+"\n\ndata: [DONE]\n\n",{headers:{"content-type":"text/event-stream"}});
          }
          return Response.json({model:"offline",choices:[{finish_reason:tool?"tool_calls":"stop",message}],
            usage:{prompt_tokens:120,completion_tokens:10}});
        };
        app.use(express.json(),(await import("../../src/routes/anthropic.ts")).default);
        const api=app.listen(0,"127.0.0.1");
        await once(api,"listening");
        await q("INSERT INTO lukas_conversations(id,title) VALUES(12,'isolated chat')");
        try {
          const chat=await original("http://127.0.0.1:"+api.address().port+"/anthropic/conversations/12/messages",{
            method:"POST",body:JSON.stringify({content:"Check the image grid.png in the workspace.",attachmentIds:[]}),
            headers:{"content-type":"application/json"},signal:AbortSignal.timeout(15000)});
          assert.equal(chat.status,200);
          const stream=await chat.text();
          assert.match(stream,/Synthetic image received/);
          assert.equal(payloads.length,2);
          assert.ok(payloads.every(body=>body.model==="offline"));
          assert.equal((JSON.stringify(payloads[0]).match(/data:image\//g)??[]).length,0);
          const last=payloads[1].messages;
          const output=last.findIndex(m=>m.role==="tool"&&m.tool_call_id==="fixture_image");
          const picture=last.findIndex(m=>Array.isArray(m.content)&&m.content.some(p=>p.image_url?.url?.endsWith(png.data)));
          assert.ok(output>=0&&picture>output,"The image must follow the matching tool message");
          assert.equal((JSON.stringify(last).split(png.data).length-1),1);
          assert.deepEqual(takeImages(12),[]);
          assert.equal((await q("SELECT id FROM lukas_erfahrungen WHERE conversation_id=12")).rowCount,0);
          payloads.length=0;
          const {BILD_HINWEIS:hint}=await import("@workspace/lukas-core/model/media");
          process.env.LUKAS_TEXT_ONLY_MODELS="local:offline";
          await q("INSERT INTO lukas_conversations(id,title) VALUES(13,'isolated text')");
          const textChat=await original("http://127.0.0.1:"+api.address().port+"/anthropic/conversations/13/messages",{
            method:"POST",body:JSON.stringify({content:"Check the image grid.png in the workspace.",attachmentIds:[]}),
            headers:{"content-type":"application/json"},signal:AbortSignal.timeout(15000)});
          assert.equal(textChat.status,200);
          const textStream=await textChat.text();
          assert.equal(payloads.length,2);
          assert.ok(payloads.every(body=>body.model==="offline"));
          assert.ok(JSON.stringify(payloads[1].messages).includes(hint));
          assert.ok(!JSON.stringify(payloads).includes(png.data));
          assert.ok(!JSON.stringify(payloads).includes("data:image/"));
          assert.ok(textStream.includes(hint));
          assert.ok(!textStream.includes("I inspected the pixels"));
          assert.deepEqual(takeImages(13),[]);
          assert.equal((await q("SELECT id FROM lukas_erfahrungen WHERE conversation_id=13")).rowCount,0);
          console.log("PASS text-only chat omits media, signals the gap and rejects an invented inspection");
          delete process.env.LUKAS_TEXT_ONLY_MODELS;
          payloads.length=0;
          status="delayed";
          process.env.LUKAS_TASK_SECONDS="1.5";
          await q("INSERT INTO lukas_conversations(id,title) VALUES(14,'isolated deadline')");
          const received=calls.length;
          const start=performance.now();
          const timed=await original("http://127.0.0.1:"+api.address().port+"/anthropic/conversations/14/messages",{
            method:"POST",body:JSON.stringify({content:"Check the image grid.png in the workspace.",attachmentIds:[]}),
            headers:{"content-type":"application/json"},signal:AbortSignal.timeout(15000)});
          assert.equal(timed.status,200);
          const timedStream=await timed.text();
          assert.ok(performance.now()-start<5500,"The task window must end the in-flight request");
          assert.equal(calls.length,received+1);
          assert.equal(payloads.length,1);
          assert.ok(!timedStream.includes("Synthetic image received"));
          assert.ok(!timedStream.includes(png.data));
          assert.ok(timedStream.includes('"done":true'));
          assert.ok(timedStream.includes("Aufgabenfrist"));
          assert.deepEqual(takeImages(14),[]);
          console.log("PASS chat task limit cancels the bridge before a late success or replay");
        } finally {
          delete process.env.LUKAS_TEXT_ONLY_MODELS;
          globalThis.fetch=original;
          api.closeAllConnections();
          await new Promise(resolve=>api.close(resolve));
        }
      });
    } finally {
      server.closeAllConnections();
      await new Promise(resolve=>server.close(resolve));
    }
  } finally {await pool.end();}
  assert.deepEqual(failures, [], "Loopback workspace API");
}

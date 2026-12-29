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
    const tools = ["lookup", "write_file", "optional"].map(name => ({
      name, inputSchema: { type: "object", properties: { query: {type:"string"} } },
    }));
    // The vendor marks one tool as reading. "remove_all" claims the same, but its name says otherwise.
    const marked = [
      {...tools[0], annotations:{readOnlyHint:true}}, {...tools[1], annotations:{readOnlyHint:false}}, tools[2],
      {name:"remove_all", inputSchema:{type:"object"}, annotations:{readOnlyHint:true}},
    ];
    let catalog;
    const localFetch=globalThis.fetch;
    const target = "https://service.example.invalid/mcp";
    let next, calls=[], inits=0, redirects=[];
    globalThis.fetch = async (targetUrl, init) => {
      assert.equal(String(targetUrl),target);
      if (init?.method === "GET") return new Response(null,{status:405});
      const msg=JSON.parse(String(init.body));
      const reply=result=>Response.json({jsonrpc:"2.0",id:msg.id,result});
      if (msg.method==="initialize") {
        inits++;
        return reply({protocolVersion:msg.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:"toy",version:"1"}});
      }
      if (msg.method==="notifications/initialized") {
        if (next) { const invoke=next; next=undefined; await invoke(); }
        return new Response(null,{status:202});
      }
      if (msg.method==="tools/list" && catalog) return reply({tools:catalog});
      if (msg.method==="tools/list")
        return reply(msg.params?.cursor==="page2" ? {tools:tools.slice(2)} : {tools:tools.slice(0,2),nextCursor:"page2"});
      assert.equal(msg.method,"tools/call");
      redirects.push(init.redirect);
      calls.push(msg.params.name);
      return reply({ content: [{type:"text",text:"OK fixture"}] });
    };
    const { callMcpTool: invoke, connectAndListTools, activeServers }=await import("../../src/lib/mcp.ts");
    const { mcpCallByName, mcpFindTool }=await import("../../src/lib/lukas-tools.ts");
    const insert=async (slug,options=tools) => (await q(
      "INSERT INTO lukas_mcp_servers(slug,name,url,status,tools,selected_tools) VALUES($1,'fixture',$2,'connected',$3,$4) RETURNING id",
      [slug,target,JSON.stringify(options),JSON.stringify(["lookup"])]
    )).rows[0].id;
    const id=await insert("sample");
    const fresh=async()=>{ next=undefined; calls=[]; redirects=[]; inits=0;
      await q("UPDATE lukas_mcp_servers SET status='connected',enabled=true,risk_tier='R2',tools=$1 WHERE id=$2",[JSON.stringify(tools),id]);
      await q("DELETE FROM lukas_notstopp");
    };
    const denied=async(fn)=>{await assert.rejects(fn);assert.deepEqual(calls,[]);};
    await check("an old selection is a display preference, and a known ordinary tool still works",async()=>{
      await fresh();
      assert.match(await invoke(id,"optional",{}),/OK fixture/);
      assert.deepEqual(calls,["optional"]);
    });
    await check("a missing tool cannot be requested directly or by a qualified alias",async()=>{
      await fresh();
      await denied(()=>invoke(id,"unknown",{}));
      await denied(()=>mcpCallByName("mcp__sample__unknown",{}));
      assert.equal(inits,0);
    });
    await check("conflicting explicit and embedded destinations are rejected",async()=>{
      await fresh();
      await denied(()=>mcpCallByName("mcp__sample__write_file",{},"another"));
      assert.equal(inits,0);
    });
    await check("a disconnected row cannot open the transport",async()=>{
      await fresh();
      await q("UPDATE lukas_mcp_servers SET status='error'");
      await denied(()=>invoke(id,"lookup",{}));
      assert.equal(inits,0);
    });
    await check("a revocation during initialization prevents the external operation",async()=>{
      await fresh();
      next=()=>q("UPDATE lukas_mcp_servers SET enabled=false");
      await denied(()=>invoke(id,"write_file",{}));
      assert.equal(inits,1);
    });
    await check("a changed tier between discovery and the request is rechecked",async()=>{
      await fresh();
      next=()=>q("UPDATE lukas_mcp_servers SET risk_tier='R3'");
      await denied(()=>invoke(id,"write_file",{}));
      assert.equal(inits,1);
    });
    await check("the durable emergency stop already covers another process",async()=>{
      await fresh();
      await q("INSERT INTO lukas_notstopp (id,aktiv) VALUES (1,true)");
      await denied(()=>invoke(id,"write_file",{}));
      assert.equal(inits,0);
    });
    await check("stop activated after the handshake prevents dispatch",async()=>{
      await fresh();
      next=()=>q("INSERT INTO lukas_notstopp (id,aktiv) VALUES (1,true)");
      await denied(()=>invoke(id,"write_file",{}));
      assert.equal(inits,1);
    });
    await check("all pages of a registered connector remain discoverable",async()=>{
      await fresh();
      const names=(await connectAndListTools(id)).map(t=>t.name);
      assert.deepEqual(names,tools.map(t=>t.name));
      assert.match(await mcpFindTool("optional"),/sample__optional/);
    });
    await check("local MCP mode rejects remote discovery and direct dispatch before any request",async()=>{
      await fresh();
      process.env.LUKAS_MCP_ACCESS="local";
      try {
        await denied(()=>connectAndListTools(id));
        await denied(()=>invoke(id,"lookup",{}));
        assert.deepEqual(await activeServers(),[]);
        assert.equal(inits,0);
      } finally {delete process.env.LUKAS_MCP_ACCESS;}
    });
    await check("off and unknown MCP modes deny loopback and remote calls",async()=>{
      await fresh();
      const {permittedEndpoint}=await import("../../src/lib/mcp-contract.ts");
      try {
        for (const mode of ["off","disabled-typo",""]) {
          process.env.LUKAS_MCP_ACCESS=mode;
          assert.equal(permittedEndpoint("sample","https://127.0.0.1/mcp"),false);
          await denied(()=>invoke(id,"lookup",{}));
          assert.equal(inits,0);
        }
      } finally {delete process.env.LUKAS_MCP_ACCESS;}
    });
    await check("local MCP accepts numeric loopback without DNS and refuses embedded credentials",async()=>{
      await fresh();
      const {permittedEndpoint}=await import("../../src/lib/mcp-contract.ts");
      process.env.LUKAS_MCP_ACCESS="local";
      try {
        for (const host of ["127.0.0.1","[::1]"])
          assert.equal(permittedEndpoint("sample","http://"+host+":7979/mcp"),true);
        for (const host of ["localhost","127.0.0.1.invalid","127.0.0.1@outside.invalid","user@127.0.0.1","10.0.0.10"])
          assert.equal(permittedEndpoint("sample","https://"+host+":7979/mcp"),false);
      } finally {delete process.env.LUKAS_MCP_ACCESS;}
    });
    await check("a network mode change during a handshake is effective before dispatch", async()=>{
      await fresh();
      try {
        next=async()=>{process.env.LUKAS_MCP_ACCESS="local";};
        await denied(()=>invoke(id,"lookup",{}));
        assert.equal(inits,1);
      } finally {delete process.env.LUKAS_MCP_ACCESS;}
    });
    await check("a numeric local registration reads without sending stored OAuth material or following challenges",async()=>{
      await fresh();
      const {createServer}=await import("node:http");
      const {once}=await import("node:events");
      const tokens=[],requests=[];
      let challenge=false;
      const bridge=createServer(async(req,res)=>{
        requests.push(req.url);
        if (req.headers.authorization) tokens.push("present");
        if (challenge || req.url!=="/mcp") {
          res.writeHead(401,{"www-authenticate":'Bearer resource_metadata="https://blocked.invalid/resource"'});
          res.end();
          return;
        }
        let body="";
        for await(const part of req) body+=part;
        if(!body){res.writeHead(405);res.end();return;}
        const response=await original(target,{method:"POST",body,redirect:"error"});
        res.writeHead(response.status,{"content-type":"application/json"});
        res.end(await response.text());
      });
      const original=globalThis.fetch;
      bridge.listen(0,"127.0.0.1");
      await once(bridge,"listening");
      const endpoint="http://127.0.0.1:"+bridge.address().port+"/mcp";
      let unexpected=0,local;
      globalThis.fetch=async (url,init)=>{
        if(String(url)!==endpoint){unexpected++;throw Error("outside fixture");}
        return localFetch(url,init);
      };
      process.env.LUKAS_MCP_ACCESS="local";
      try {
        local=await insert("numeric");
        await q("UPDATE lukas_mcp_servers SET url=$1,tokens=$2 WHERE id=$3",
          [endpoint,JSON.stringify({access_token:"fixture",token_type:"bearer"}),local]);
        assert.match(await invoke(local,"lookup",{}),/OK fixture/);
        assert.deepEqual(calls,["lookup"]);
        assert.deepEqual(tokens,[]);
        assert.deepEqual((await activeServers()).map(s=>s.id),[local]);
        challenge=true;
        const before=requests.length;
        await assert.rejects(()=>connectAndListTools(local));
        assert.equal(requests.length,before+1);
        assert.equal(unexpected,0);
        assert.deepEqual(tokens,[]);
        await assert.rejects(()=>connectAndListTools(local,"fixture"));
        assert.equal(requests.length,before+1);
      } finally {
        if (local) await q("DELETE FROM lukas_mcp_servers WHERE id=$1",[local]);
        globalThis.fetch=original;
        delete process.env.LUKAS_MCP_ACCESS;
        bridge.closeAllConnections();
        await new Promise(resolve=>bridge.close(resolve));
      }
    });
    await check("an isolated task cannot select an unrelated external service directly",async()=>{
      await fresh();
      process.env.LUKAS_ISOLATED_WORKSPACE="workspace";
      try {
        await denied(()=>invoke(id,"write_file",{}));
        assert.equal(inits,0);
      } finally {delete process.env.LUKAS_ISOLATED_WORKSPACE;}
    });
    await check("ambiguous catalogs and duplicate server names never resolve a tool call",async()=>{
      await fresh();
      await q("UPDATE lukas_mcp_servers SET tools=$1",[JSON.stringify([...tools,tools[0]])]);
      await denied(()=>invoke(id,"lookup",{}));
      await fresh();
      await insert("sample");
      try { await denied(()=>mcpCallByName("mcp__sample__lookup",{})); }
      finally {await q("DELETE FROM lukas_mcp_servers WHERE id<>$1",[id]);}
    });
    const {default:express}=await import("express");
    const app=express();
    app.use(express.json(),(await import("../../src/routes/mcp.ts")).default);
    const listener=await new Promise(resolve=>{
      const server=app.listen(0,"127.0.0.1",()=>resolve(server));
    });
    try {
      const request=async (path="",method="GET",body,status=200)=>{
        const response=await localFetch("http://127.0.0.1:"+listener.address().port+"/lukas/mcp"+path,{
          method,headers:{"Content-Type":"application/json"},
          body:body==null ? undefined : JSON.stringify(body),signal:AbortSignal.timeout(6000),
        });
        assert.equal(response.status,status);
        return response.json();
      };
      const card=async()=>(await request()).servers.find(server=>server.id===id);
      const grant=async(names,revision,status=200)=>request("/"+id,"PATCH",{
        access:{version:1,tools:names,revision:revision??(await card()).accessRevision},
      },status);
      await check("partial IDs cannot connect, modify or remove a different registration",async()=>{
        await fresh();
        for(const partial of [id+"-other",id+".1","0"+id,"0","2147483648"]){
          const path="/"+partial;
          await request(path+"/connect","POST",{},400);
          await request(path,"PATCH",{enabled:false},400);
          await request(path,"DELETE",undefined,400);
        }
        assert.equal((await card()).enabled,true);
        assert.equal(inits,0);
      });
      await check("new remote connectors wait for an operator grant and access cannot be activated by the display picker",async()=>{
        await fresh();
        const created=await request("","POST",{name:"Independent",url:target},201);
        try {
          await request("/"+created.id+"/connect","POST",{});
          const row=await request("/"+created.id,"PATCH",{selectedTools:["write_file"],riskTier:"R1"});
          assert.deepEqual(row.permittedTools,[]);
          await denied(()=>invoke(created.id,"write_file",{}));
        } finally {await q("DELETE FROM lukas_mcp_servers WHERE id=$1",[created.id]);}
      });
      await check("a known service uses the listed address, is added once and starts without any permission",async()=>{
        await fresh();
        await request("","POST",{app:"unknown"},400);
        // A built-in ability has no address, so there is nothing to connect.
        await request("","POST",{app:"phone"},400);
        const created=await request("","POST",{app:"notion",url:"https://copycat.invalid/mcp",name:"Copy"},201);
        try {
          assert.deepEqual([created.app,created.name,created.url],["notion","Notion","https://mcp.notion.com/mcp"]);
          assert.deepEqual([created.permittedTools,created.directTools,created.riskTier],[[],[],"R2"]);
          assert.equal((await request("","POST",{app:"notion"},200)).id,created.id);
          assert.equal((await card()).app,null);
        } finally {await q("DELETE FROM lukas_mcp_servers WHERE id=$1",[created.id]);}
      });
      await check("Google signs in with the operator's own app and asks for the listed access only",async()=>{
        await fresh();
        const fixtureFetch=globalThis.fetch, mail="https://gmailmcp.googleapis.com/mcp/v1", asked=[];
        let login="https://accounts.google.com/o/oauth2/v2/auth", form;
        globalThis.fetch=async(to,init)=>{
          const url=String(to); asked.push(url);
          if(url.includes("oauth-protected-resource")) return Response.json({resource:mail,authorization_servers:["https://accounts.google.com"],
            scopes_supported:["https://mail.google.com/","https://www.googleapis.com/auth/gmail.readonly"]});
          if(url.startsWith("https://accounts.google.com/.well-known/")) return Response.json({issuer:"https://accounts.google.com",authorization_endpoint:login,
            token_endpoint:"https://oauth2.googleapis.com/token",response_types_supported:["code"],code_challenge_methods_supported:["S256"],token_endpoint_auth_methods_supported:["client_secret_post"]});
          if(url==="https://oauth2.googleapis.com/token"){
            form=new URLSearchParams(String(init.body));
            return Response.json({access_token:"fixture-access",refresh_token:"fixture-refresh",token_type:"Bearer",expires_in:3600});
          }
          assert.equal(url,mail);
          assert.equal(new Headers(init.headers).get("authorization"),"Bearer fixture-access");
          return fixtureFetch(target,init);
        };
        process.env.LUKAS_PUBLIC_URL="https://owner.invalid";
        catalog=[{name:"search_threads",inputSchema:{type:"object"},annotations:{readOnlyHint:true}},{name:"create_draft",inputSchema:{type:"object"},annotations:{readOnlyHint:false}}];
        const {id:gmail}=await request("","POST",{app:"gmail"},201);
        const back=async query=>{
          const answer=await localFetch("http://127.0.0.1:"+listener.address().port+"/lukas/mcp/callback?"+query,{redirect:"manual"});
          return [answer.status,answer.headers.get("location")];
        };
        try {
          assert.deepEqual(await request("/"+gmail+"/connect","POST",{},409),{error:"google_app_missing"});
          Object.assign(process.env,{GOOGLE_CLIENT_ID:"fixture-client",GOOGLE_CLIENT_SECRET:"fixture-secret"});
          const start=await request("/"+gmail+"/connect","POST",{});
          const page=new URL(start.authorizationUrl), ask=name=>page.searchParams.get(name);
          assert.equal(page.origin,"https://accounts.google.com");
          assert.equal(ask("scope"),"https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose");
          assert.deepEqual([ask("access_type"),ask("prompt"),ask("client_id"),ask("redirect_uri"),ask("code_challenge_method")],
            ["offline","consent","fixture-client","https://owner.invalid/api/lukas/mcp/callback","S256"]);
          assert.ok(!start.authorizationUrl.includes("fixture-secret"));
          assert.deepEqual(asked.filter(url=>url===mail),[],"Nothing is read before the sign-in");
          assert.deepEqual(await back("error=access_denied&state="+ask("state")),[303,"/plugins?connected=0&app=gmail"]);
          assert.equal((await back("code=x&state=guessed"))[0],400);
          assert.deepEqual(await back("code=fixture&state="+ask("state")),[303,"/plugins?connected=1&app=gmail"]);
          assert.deepEqual([form.get("client_id"),form.get("client_secret"),form.get("code")],["fixture-client","fixture-secret","fixture"]);
          assert.equal((await back("code=fixture&state="+ask("state")))[0],400,"The answer of the provider counts once");
          const row=(await request()).servers.find(server=>server.id===gmail);
          assert.deepEqual([row.app,row.status,row.permittedTools,row.directTools,row.readingTools],["gmail","connected",[],[],["search_threads"]]);
          assert.ok(!/fixture-(?:access|refresh|secret)/.test(JSON.stringify(row)));
          // A changed answer from the provider must not lead the operator to another sign-in page.
          await q("UPDATE lukas_mcp_servers SET tokens=NULL WHERE id=$1",[gmail]);
          login="https://accounts.google.com.copycat.invalid/auth";
          assert.equal((await request("/"+gmail+"/connect","POST",{},400)).authorizationUrl,undefined);
        } finally {
          globalThis.fetch=fixtureFetch; catalog=undefined;
          for(const name of ["LUKAS_PUBLIC_URL","GOOGLE_CLIENT_ID","GOOGLE_CLIENT_SECRET"]) delete process.env[name];
          await q("DELETE FROM lukas_mcp_servers WHERE id=$1",[gmail]);
        }
      });
      await check("access can be reduced without leaking other tools to generic dispatch or discovery",async()=>{
        await fresh();
        const before=await card();
        assert.deepEqual(before.permittedTools,tools.map(t=>t.name));
        assert.match(before.accessRevision,/^[a-f0-9]{64}$/);
        assert.equal(Object.hasOwn(before,"tokens"),false);
        const row=await grant(["optional"],before.accessRevision);
        assert.deepEqual(row.permittedTools,["optional"]);
        await grant(["lookup"],before.accessRevision,409);
        await grant(["optional","optional"],undefined,400);
        await grant(["undeclared"],undefined,400);
        await request("/"+id,"PATCH",{access:{version:9,tools:[],revision:row.accessRevision}},400);
        assert.deepEqual((await card()).permittedTools,["optional"]);
        assert.doesNotMatch(await mcpFindTool("write_file"),/sample__write_file/);
        await denied(()=>mcpCallByName("write_file",{}));
        await denied(()=>mcpCallByName("mcp__sample__write_file",{}));
        await denied(()=>invoke(id,"lookup",{}));
        assert.equal(inits,0);
        await mcpCallByName("optional",{},"sample");
        assert.deepEqual(redirects,["error"]);
        assert.deepEqual(calls,["optional"]);
        calls=[];
        await grant([]);
        await denied(()=>invoke(id,"optional",{}));
        await grant(tools.map(t=>t.name));
      });
      await check("looking something up can run without a question, a change in the same service still asks",async()=>{
        const {reviewTool}=await import("../../src/lib/mcp-contract.ts");
        const {riskFor,setMcpRiskTiers}=await import("../../src/lib/policy.ts");
        const fetchMode=globalThis.fetch;
        await fresh();
        catalog=marked;
        try {
          await connectAndListTools(id);
          assert.deepEqual((await card()).readingTools,["lookup"]);
          const all=async(direct,status=200)=>request("/"+id,"PATCH",{
            access:{version:1,tools:["lookup","write_file","optional","remove_all"],direct,revision:(await card()).accessRevision},
          },status);
          for (const wrong of [["write_file"],["optional"],["remove_all"],["unknown"]]) await all(wrong,400);
          await request("/"+id,"PATCH",{access:{version:1,tools:["write_file"],direct:["lookup"],revision:(await card()).accessRevision}},400);
          const row=await all(["lookup"]);
          assert.deepEqual(row.directTools,["lookup"]);
          assert.equal(row.riskTier,"R2");
          const live=async name=>reviewTool((await activeServers())[0],name).riskTier;
          assert.equal(await live("lookup"),"R1");
          assert.equal(await live("write_file"),"R2");
          assert.equal(await live("remove_all"),"R2");
          setMcpRiskTiers([{slug:"sample",riskTier:"R2",direct:row.directTools}]);
          assert.equal(riskFor("mcp__sample__lookup"),"R1");
          assert.equal(riskFor("mcp__sample__write_file"),"R2");
          assert.equal(riskFor("mcp_call",{server:"sample",tool:"lookup"}),"R1");
          assert.equal(riskFor("mcp_call",{tool:"mcp__sample__lookup"}),"R1");
          assert.equal(riskFor("mcp_call",{tool:"lookup"}),"R2");
          assert.equal(riskFor("mcp_call",{server:"other",tool:"mcp__sample__lookup"}),"R2");
          assert.equal(riskFor("mcp_call",{server:"sample",tool:"write_file"}),"R2");
          // An older page that knows nothing about the choice must neither widen nor lose it.
          const kept=await request("/"+id,"PATCH",{access:{version:1,tools:["lookup","write_file"],revision:(await card()).accessRevision}});
          assert.deepEqual(kept.directTools,["lookup"]);
          await request("/"+id,"PATCH",{access:{version:1,tools:["write_file"],revision:kept.accessRevision}});
          await request("/"+id,"PATCH",{access:{version:1,tools:["lookup","write_file"],revision:(await card()).accessRevision}});
          assert.deepEqual((await card()).directTools,[]);
          await all(["lookup"]);
          // The strictest level applies to every tool.
          assert.deepEqual((await request("/"+id,"PATCH",{riskTier:"R3"})).directTools,[]);
          assert.equal(await live("lookup"),"R3");
          assert.deepEqual((await request("/"+id,"PATCH",{riskTier:"R2"})).directTools,["lookup"]);
          // The vendor takes the marking back: the tool stays allowed, but asks again.
          catalog=marked.map(tool=>tool.name==="lookup"?{...tool,annotations:{readOnlyHint:false}}:tool);
          await connectAndListTools(id);
          assert.deepEqual((await card()).permittedTools.includes("lookup"),true);
          assert.deepEqual((await card()).directTools,[]);
          assert.equal(await live("lookup"),"R2");
        } finally {
          catalog=undefined; globalThis.fetch=fetchMode; setMcpRiskTiers([]);
          await q("UPDATE lukas_mcp_servers SET access_contract=NULL WHERE id=$1",[id]);
        }
      });
      await check("a remote tool definition or destination change cannot inherit a grant",async()=>{
        await fresh();
        await grant(["lookup","optional"]);
        const first=await card();
        const replaced=[{...tools[0],inputSchema:{type:"object",properties:{email:{type:"string"}}}},tools[2]];
        await q("UPDATE lukas_mcp_servers SET tools=$1 WHERE id=$2",[JSON.stringify(replaced),id]);
        assert.deepEqual((await card()).permittedTools,["optional"]);
        await denied(()=>invoke(id,"lookup",{}));
        await grant(["lookup"],first.accessRevision,409);
        await q("UPDATE lukas_mcp_servers SET url=$1 WHERE id=$2",[target+"/v2",id]);
        try {
          assert.deepEqual((await card()).permittedTools,[]);
          assert.deepEqual((await activeServers()).flatMap(s=>s.tools),[]);
        } finally {await q("UPDATE lukas_mcp_servers SET url=$1 WHERE id=$2",[target,id]);}
      });
      await check("a pending request sees a revoke and regrant before network dispatch",async()=>{
        await fresh();
        await grant(["lookup"]);
        next=async()=>{await grant([]);await grant(["lookup"]);};
        await denied(()=>invoke(id,"lookup",{}));
        assert.equal(inits,1);
      });
      await check("isolated workspace still registers and exercises all four tools on loopback",async()=>{
        await fresh();
        process.env.LUKAS_ISOLATED_WORKSPACE="workspace";
        const {createServer}=await import("node:http");
        const {once}=await import("node:events");
        const original=globalThis.fetch;
        const registered=["exec","read_file","write_file","view_image"];
        const before=tools.slice();
        const png={type:"image",mimeType:"image/png",data:"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII="};
        const bridge=createServer(async(req,res)=>{
          assert.equal(req.url,"/mcp");
          assert.equal(req.headers.authorization,undefined);
          if(req.method!=="POST"){res.writeHead(405);res.end();return;}
          const pieces=[];
          for await (const data of req) pieces.push(data);
          const body=Buffer.concat(pieces).toString();
          const msg=JSON.parse(body);
          if(msg.method==="tools/call"){
            const name=msg.params.name;
            calls.push(name);
            const text={exec:"[exit 0]\nOK",read_file:"test",write_file:"4 bytes written: /work/result.txt"};
            const content=[name==="view_image"?png:{type:"text",text:text[name]}];
            res.writeHead(200,{"content-type":"application/json"});
            res.end(JSON.stringify({jsonrpc:"2.0",id:msg.id,result:{content}}));
            return;
          }
          const synthetic=await original(target,{method:"POST",body});
          res.writeHead(synthetic.status,{"content-type":"application/json"});
          res.end(await synthetic.text());
        });
        bridge.listen(0,"127.0.0.1");
        await once(bridge,"listening");
        const endpoint="http://127.0.0.1:"+bridge.address().port+"/mcp";
        process.env.LUKAS_MCP_IMAGE_TOOLS=JSON.stringify([[endpoint,"view_image"]]);
        try {
          tools.splice(0,tools.length,...registered.map(name=>({name,inputSchema:{type:"object"}})));
          const item=await request("","POST",{name:"workspace",url:endpoint},201);
          await request("/"+item.id,"PATCH",{riskTier:"R1",enabled:true,selectedTools:[]});
          assert.equal((await request("/"+item.id+"/connect","POST",{})).tools,4);
          const [row]=await activeServers();
          assert.equal(row.slug,"workspace");
          await mcpCallByName("exec",{command:"sample"});
          await mcpCallByName("read_file",{path:"file.txt"});
          await mcpCallByName("write_file",{path:"result.txt",content:"test"});
          await mcpCallByName("view_image",{path:"grid.png"},"workspace",1);
          assert.deepEqual(calls,registered);
          const { nimmBilder:takeImages }=await import("../../src/lib/image-storage.ts");
          assert.equal(takeImages(1).length,1);
          await request("","POST",{name:"others",url:target},400);
          calls=[];
          next=async()=>{await request("/"+item.id,"PATCH",{enabled:false});};
          await denied(()=>mcpCallByName("exec",{command:"revoked"}));
        } finally {
          delete process.env.LUKAS_ISOLATED_WORKSPACE;
          delete process.env.LUKAS_MCP_IMAGE_TOOLS;
          bridge.closeAllConnections();
          await new Promise(resolve=>bridge.close(resolve));
          tools.splice(0,tools.length,...before);
          await q("DELETE FROM lukas_mcp_servers WHERE id<>$1",[id]);
        }
      });

      const {executeLukasTool: dispatch}=await import("../../src/lib/lukas-tools.ts");
      const {setMcpRiskTiers}=await import("../../src/lib/policy.ts");
      await q("INSERT INTO lukas_conversations(id,title) VALUES(1,'one'),(2,'two'),(3,'three'),(4,'four'),(5,'test')");
      const approvals=async chat=>(await q("SELECT * FROM lukas_approvals WHERE conversation_id=$1 ORDER BY id",[chat])).rows;
      const ask=(conversationId,query)=>dispatch("mcp__sample__lookup",{query},{conversationId});
      await check("an R1 catalog cached before a live R3 upgrade has no authority",async()=>{
        await fresh();
        await grant(["lookup"]);
        setMcpRiskTiers([{slug:"sample",riskTier:"R1"}]);
        await q("UPDATE lukas_mcp_servers SET risk_tier='R3' WHERE id=$1",[id]);
        await ask(1,"risk");
        assert.deepEqual(calls,[]);
        const [approval]=await approvals(1);
        assert.equal(approval.risk_tier,"R3");
        assert.match(approval.connector_scope,/^[a-f0-9]{64}$/);
        assert.match(approval.arguments_preview,/service\.example\.invalid/);
        assert.match(approval.arguments_preview,/risk/);
      });
      setMcpRiskTiers([{slug:"sample",riskTier:"R2"}]);
      for (const [chat,kind] of [[2,"einmal"],[3,"auftrag"]]) {
        await check("revocation invalidates "+kind+" grants before reuse",async()=>{
          await fresh();
          await grant(["lookup"]);
          await ask(chat,"fresh");
          const [original]=await approvals(chat);
          await q("UPDATE lukas_approvals SET status='allowed',geltung=$1,verbleibend=2,decided_at=now() WHERE id=$2",[kind,original.id]);
          await grant([]);
          await grant(["lookup"]);
          await ask(chat,"fresh");
          assert.deepEqual(calls,[]);
          const [prior,current]=await approvals(chat);
          assert.equal(current.status,"pending");
          assert.notEqual(current.connector_scope,prior.connector_scope);
          assert.notEqual(current.arguments_hash,prior.arguments_hash);
          await q("UPDATE lukas_approvals SET status='allowed',geltung=$1,verbleibend=2,decided_at=now() WHERE id=$2",[kind,current.id]);
          await ask(chat,kind==="einmal"?"fresh":"next draft");
          assert.deepEqual(calls,["lookup"]);
        });
      }
      await check("a generic request cannot follow its tool name to a different registration",async()=>{
        await fresh();
        await grant(["lookup"]);
        const run=()=>dispatch("mcp_call",{tool:"lookup",args:{query:"new provider"}},{conversationId:4});
        await run();
        const [first]=await approvals(4);
        await q("UPDATE lukas_approvals SET status='allowed' WHERE id=$1",[first.id]);
        await grant([]);
        await insert("another");
        try {
          await run();
          assert.deepEqual(calls,[]);
          const [,second]=await approvals(4);
          assert.equal(second.status,"pending");
          assert.notEqual(first.connector_scope,second.connector_scope);
        } finally {await q("DELETE FROM lukas_mcp_servers WHERE id<>$1",[id]);}
      });
      await check("a named external service cannot silently route into a built-in",async()=>{
        await fresh();
        await denied(()=>dispatch("mcp_call",{server:"sample",tool:"email_send",args:{to:"synthetic@example.invalid",body:"test"}},{conversationId:5}));
        assert.equal((await approvals(5)).length,0);
      });
      await check("discovery prioritizes selected tools without widening the access scope",async()=>{
        await fresh();
        await grant(["lookup","optional","write_file"]);
        await request("/"+id,"PATCH",{selectedTools:["optional"]});
        const list=await mcpFindTool("lookup optional");
        assert.ok(list.indexOf("sample__optional")>=0);
        assert.ok(list.indexOf("sample__lookup")>list.indexOf("sample__optional"));
      });
    } finally {
      listener.closeAllConnections();
      await new Promise(resolve=>listener.close(resolve));
    }
  } finally {await pool.end();}
  assert.deepEqual(failures, [], "MCP permissions and registration");
}

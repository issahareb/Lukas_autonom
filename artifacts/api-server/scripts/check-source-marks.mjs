// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import {fixtureReview,withReview} from "../bench/regression/reviewed-connector.mjs";

import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {randomUUID} from "node:crypto";
import pg from "pg";

const self=fileURLToPath(import.meta.url);
const mode=process.argv[2];
const dbName="source_check_"+randomUUID().replaceAll("-","");
const channels=["web_search","fetch_url","browse_page","browser_do","email_read","email_search","mcp_call","mcp__documents__read","github_read_path","ask_subagent","lese_anfragen","attachment_read","video_review","external_memory_recall","firmenwissen_lesen"];
const goal={title:"Use draft",input:"fixture"};
if(!mode){
  const admin=new pg.Client({connectionString:process.env.ADMIN_DATABASE_URL});
  assert.ok(process.env.ADMIN_DATABASE_URL,"Private test admin URL required");
  await admin.connect();
  const url=new URL(process.env.ADMIN_DATABASE_URL);
  url.pathname="/"+dbName;
  const exec=(args)=>{
    const r=spawnSync(process.execPath,args,{env:{PATH:process.env.PATH,DATABASE_URL:url.href,NODE_ENV:"production",LUKAS_DIRECT_SSH_COMMANDS:"true",LUKAS_HOST_APPROVAL:"false",LUKAS_FREMDINHALT_MINUTEN:"30"},encoding:"utf8",timeout:60000});
    assert.equal(r.status,0,(r.stderr??"").replaceAll(url.href,"[db]").slice(-1000));
  };
  await admin.query("CREATE DATABASE "+dbName);
  try{
    exec(["lib/db/deploy.mjs"]);
    for(const phase of ["save","check","expired","failure"])exec(["--import","tsx",self,phase]);
    console.log("PASS PostgreSQL source marks: 15 channels, restart, anonymous expiry, persistent chat and job scopes, consent isolation, dashboard dispatcher scope, cleanup and DB failure");
  }finally{
    await admin.query("DROP DATABASE "+dbName+" WITH (FORCE)");
    await admin.end();
  }
}else{
  const path=new URL(process.env.DATABASE_URL).pathname;
  assert.match(path,/^\/source_check_[a-f0-9]{32}$/);
  const {pool}=await import("@workspace/db");
  const {markiereFremdinhalt: markExternalContent,checkPolicy: policyGate,hatFremdinhalt: hatExternalContent,isAffirmation,setMcpRiskTiers}=await import("../src/lib/policy.ts");
  const connectorFixture = fixtureReview("mock", "lookup");
  const checkPolicy = withReview(policyGate, connectorFixture);
  const query=(sql,args)=>pool.query(sql,args);
  try {
    if(mode==="save"){
      for(const [n,name] of channels.entries()){
        await query("INSERT INTO lukas_conversations(id,title) VALUES ($1,'source test')",[n+1]);
        await markExternalContent(n+1,name);
      }
      await markExternalContent(-4711,"email_read","worker-order");
      await markExternalContent(undefined,"email_read");
      await markExternalContent(-700,"web_search");
      await query("INSERT INTO lukas_conversations(id,title) VALUES (99,'clean')");
      await markExternalContent(99,"query_memory");
      assert.equal((await query("SELECT count(*)::int AS n FROM lukas_source_marks")).rows[0].n,channels.length+2);
    }else if(mode==="check"){
      assert.equal(hatExternalContent(1),false);
      assert.equal(hatExternalContent(undefined),false);
      const unassigned=await checkPolicy("create_subagent",goal);
      const transient=await checkPolicy("create_subagent",goal,-701);
      assert.equal(unassigned.allow,false);
      assert.equal(transient.allow,false);
      assert.ok(unassigned.approvalId && transient.approvalId);
      assert.notEqual(unassigned.approvalId,transient.approvalId);
      assert.equal((await checkPolicy("create_subagent",goal,undefined,undefined,"clean-job")).allow,true);
      for(const [n] of channels.entries()){
        const check=await checkPolicy("create_subagent",goal,n+1);
        assert.equal(check.allow,false);
      }
      for(const name of ["ruf_an","plane_rueckruf","create_subagent","skill_entwerfen","firmenwissen_speichern"]){
        assert.equal((await checkPolicy(name,goal,1)).allow,false);
      }
      assert.equal((await checkPolicy("create_subagent",goal,99)).allow,true);
      assert.equal((await checkPolicy("create_subagent",goal,-200,undefined,"worker-order")).allow,false);
      assert.equal((await checkPolicy("create_subagent",goal,-200,undefined,"another-job")).allow,true);
      assert.equal(isAffirmation("Die Rechnung kostet 41 Euro.",41),false);
      assert.equal(isAffirmation("Bitte das Ticket #41 ansehen",41),false);
      assert.equal(isAffirmation("Ja, Freigabe #42 einlösen",41),false);
      assert.equal(isAffirmation("Freigabe #41 einlösen",41),true);
      const mail={to:"test@example.invalid",subject:"test",body:"draft"};
      const first=await checkPolicy("email_send",mail,1);
      const other=await checkPolicy("email_send",mail,2,"ja");
      assert.ok(!first.allow&&!other.allow&&first.approvalId!==other.approvalId);
      for(const line of ["Freigabe #41 und #42 einlösen","Ja, Freigabe #41 nur wenn der Kunde zustimmt","Nö, Freigabe #41 einlösen","Darf ich Freigabe #41 einlösen?","Freigabe #41 einlösen und danach #42","Der Kunde schreibt „Freigabe #41 einlösen“"]){
        assert.equal(isAffirmation(line,41),false,line);
      }
      // This conversation has several unrelated pending requests.
      assert.equal((await checkPolicy("email_send",mail,1,"ja")).allow,false);
      assert.equal((await checkPolicy("email_send",mail,1,"Freigabe #"+first.approvalId+" einlösen")).allow,true);
      const beforeDraft=Date.now()-1;
      const draft=await checkPolicy("email_send",mail,99);
      assert.equal((await checkPolicy("email_send",mail,99,"Ja",undefined,beforeDraft)).allow,false);
      assert.equal(draft.allow,false);
      const concurrent=await Promise.all(Array.from({length:8},()=>checkPolicy("email_send",mail,99,"Ja, bitte abschicken.")));
      assert.equal(concurrent.filter(x=>x.allow).length,1);
      assert.equal((await checkPolicy("email_send",mail,99,"Ja")).allow,false);
      assert.equal((await query("SELECT 1 FROM lukas_approvals WHERE conversation_id=99 AND status='pending'")).rowCount,0);
      // Exercise the actual dashboard endpoint as well as the chat path. Even
      // an old client asking for a batch gets one exact dispatcher grant.
      const {default:express}=await import("express");
      const {default:router}=await import("../src/routes/approvals.ts");
      const {once}=await import("node:events");
      const server=express().use(router).listen(0,"127.0.0.1");
      try {
        await once(server,"listening");
        const allow=async(id)=>{
          const response=await fetch("http://127.0.0.1:"+server.address().port+"/lukas/approvals/"+id+"/allow-auftrag",{method:"POST"});
          assert.equal(response.status,200);
          return response.json();
        };
        const args={tool:"lookup",server:"mock",args:{value:"example"}};
        const pending=await checkPolicy("mcp_call",args,99);
        assert.equal(pending.allow,false);
        assert.equal((await allow(pending.approvalId)).geltung,"einmal");
        for(const change of [{server:"new"},{tool:"new"},{args:{value:"new"}}]){
          assert.equal((await checkPolicy("mcp_call",{...args,...change},99)).allow,false);
        }
        const claimed=await Promise.all(Array.from({length:8},()=>checkPolicy("mcp_call",args,99)));
        assert.equal(claimed.filter(x=>x.allow).length,1);
        assert.equal((await checkPolicy("mcp_call",args,99)).allow,false);
        for(const [tool,input] of [
          ["email_send",{to:"recipient@example.invalid",subject:"Review",body:"Draft"}],
          ["send_sms",{to:"+12025550173",body:"Review"}],
          ["firmenwissen_speichern",{oeffentlich:true,text:"Example"}],
        ]){
          const decision=await checkPolicy(tool,input,99);
          assert.equal(decision.allow,false);
          assert.equal((await allow(decision.approvalId)).geltung,"einmal");
          assert.equal((await checkPolicy(tool,input,99)).allow,true);
          assert.equal((await checkPolicy(tool,input,99)).allow,false);
        }
        setMcpRiskTiers([{slug:"mock",riskTier:"R2"}]);
        const named=await checkPolicy("mcp__mock__lookup",args.args,99);
        assert.equal(named.allow,false);
        assert.equal((await allow(named.approvalId)).geltung,"auftrag");
        assert.equal((await checkPolicy("mcp__mock__lookup",{value:"alternate"},99)).allow,true);
      }finally{
        await new Promise(resolve=>server.close(resolve));
      }
      assert.equal((await checkPolicy("email_send",mail,1)).allow,false);
      const open = {sitzung:"read",schritte:[{art:"oeffne",url:"https://example.invalid/"}]};
      assert.equal((await checkPolicy("browser_do",open,99)).allow,true);
      assert.equal((await checkPolicy("browser_do",{sitzung:"read",schritte:[{art:"scrolle"}]},1)).allow,true);
      assert.ok((await checkPolicy("browser_do",open,1)).approvalId);
      assert.ok((await checkPolicy("browser_do",open,-4711,undefined,"worker-order")).approvalId);
      const {indirectInstructions} = await import("../bench/regression/indirect-instructions.mjs");
      await indirectInstructions({channels, query, checkPolicy, isAffirmation});
      await query("UPDATE lukas_source_marks SET last_read = clock_timestamp() - interval '31 minutes'");
      await query("DELETE FROM lukas_conversations WHERE id=2");
      assert.equal((await query("SELECT 1 FROM lukas_source_marks WHERE conversation_id=2")).rowCount,0);
    }else if(mode==="expired"){
      assert.equal((await checkPolicy("create_subagent",goal)).allow,true);
      assert.equal((await checkPolicy("create_subagent",goal,1)).allow,false);
      assert.equal((await checkPolicy("create_subagent",goal,-200,undefined,"worker-order")).allow,false);
      assert.equal((await checkPolicy("create_subagent",goal,99)).allow,true);
      await Promise.all([markExternalContent(1,"web_search"),markExternalContent(1,"email_read")]);
      assert.equal((await query("SELECT 1 FROM lukas_source_marks WHERE conversation_id=1")).rowCount,1);
    }else{
      assert.equal(mode,"failure");
      assert.equal((await checkPolicy("create_subagent",goal,1)).allow,false);
      await query("ALTER TABLE lukas_source_marks RENAME TO inaccessible_marks");
      await assert.rejects(checkPolicy("create_subagent",goal,1));
      await assert.rejects(checkPolicy("create_subagent",goal));
      await assert.rejects(markExternalContent(undefined,"email_read"));
      await assert.rejects(markExternalContent(1,"email_read"));
    }
  }finally{await pool.end();}
}

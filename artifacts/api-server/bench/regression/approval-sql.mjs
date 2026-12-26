// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import {fileURLToPath} from "node:url";
import {withPostgres,runInFixture,privateUrl} from "./postgres.mjs";

if (process.argv[2] !== "worker") {
  await withPostgres(async (_db, url) => console.log(runInFixture(url,
    ["--import","tsx",fileURLToPath(import.meta.url),"worker"]).trim().split("\n").at(-1)));
} else {
  privateUrl(process.env.DATABASE_URL);
  const {pool} = await import("@workspace/db");
  const {checkPolicy,markExternalContent} = await import("../../src/lib/policy.ts");
  const q = (sql, args) => pool.query(sql, args);
  const input={to:"client@example.invalid",subject:"Offer",body:"EUR 480"};
  const request = (id=1, payload=input, message) => checkPolicy("email_send",payload,id,message);
  try {
    await q("INSERT INTO lukas_conversations(id,title) VALUES(1,'one'),(2,'two')");
    // Deterministically widen the gap between a stale pre-read and INSERT.
    await q("CREATE FUNCTION fixture_delay() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(0.20); RETURN NEW; END $$");
    await q("CREATE TRIGGER delayed BEFORE INSERT ON lukas_approvals FOR EACH ROW EXECUTE FUNCTION fixture_delay()");
    const requests=await Promise.all(Array.from({length:8},()=>request()));
    const first=requests[0].approvalId;
    assert.ok(first && requests.every(r=>!r.allow));
    assert.deepEqual(requests.map(r=>r.approvalId), Array(8).fill(first),"Concurrent attempts must share a single pending request");
    await q("DROP TRIGGER delayed ON lukas_approvals");
    assert.notEqual((await request(2)).approvalId,first);
    assert.notEqual((await request(1,{...input,body:"EUR 480.01"})).approvalId,first);
    await q("UPDATE lukas_approvals SET status='allowed', decided_at=now() WHERE id=$1",[first]);
    const redeemed=await Promise.all(Array.from({length:8},()=>request(1,input,"ja")));
    assert.equal(redeemed.filter(r=>r.allow).length,1);
    assert.equal((await q("SELECT count(*)::int AS n FROM lukas_approvals")).rows[0].n,3);
    await q("UPDATE lukas_approvals SET expires_at=now()-interval '1 minute'");
    const fresh=await request();
    assert.ok(!fresh.allow && fresh.approvalId!==first);
    const call={nummer:"+12025550123",anlass:"Check opening hours"};
    const cleanCall=await checkPolicy("ruf_an",call,2);
    assert.ok(!cleanCall.allow && cleanCall.approvalId);
    const scheduled=await checkPolicy("plane_rueckruf",{...call,in_minuten:10},2);
    assert.ok(!scheduled.allow && scheduled.approvalId);
    await markExternalContent(1,"web_search");
    const card=await checkPolicy("ruf_an",call,1);
    assert.ok(card.approvalId);
    const id=card.approvalId;
    const claim=(args=call,chat=1,key=id)=>checkPolicy("ruf_an",args,chat,undefined,undefined,undefined,undefined,key);
    const count=async()=>Number((await q("SELECT count(*) FROM lukas_approvals WHERE tool='ruf_an' AND conversation_id=1")).rows[0].count);
    assert.equal((await claim()).allow,false);
    await q("UPDATE lukas_approvals SET status='allowed', decided_at=now() WHERE id=$1",[id]);
    assert.equal((await claim({...call,nummer:"+12025550124"})).allow,false);
    assert.equal((await claim({...call,anlass:"Different purpose"})).allow,false);
    assert.equal((await claim(call,2)).allow,false);
    assert.equal((await claim(call,1,id+1)).allow,false);
    const results=await Promise.all(Array.from({length:8},()=>claim()));
    assert.equal(results.filter(r=>r.allow).length,1);
    assert.equal(await count(),1);
    const legacy=(await checkPolicy("ruf_an",call,1)).approvalId;
    await q("UPDATE lukas_approvals SET status='allowed', geltung='auftrag', verbleibend=25 WHERE id=$1",[legacy]);
    assert.equal((await claim(call,1,legacy)).allow,true);
    assert.equal((await claim(call,1,legacy)).allow,false);
    assert.equal(await count(),2);
    // Real dispatcher and ledger, with a synthetic destination and no network.
    const dispatchId=(await checkPolicy("ruf_an",call,1)).approvalId;
    await q("UPDATE lukas_approvals SET status='allowed', decided_at=now() WHERE id=$1",[dispatchId]);
    const calls=[];
    globalThis.fetch=async (url,opts)=>{
      assert.equal(String(url),"https://api.twilio.com/2010-04-01/Accounts/fake/Calls.json");
      calls.push(opts.body.get("To"));
      return Response.json({sid:"fixture",to:opts.body.get("To"),status:"queued"});
    };
    Object.assign(process.env,{TWILIO_ACCOUNT_SID:"fake",TWILIO_AUTH_TOKEN:"fake",TWILIO_NUMMER:"+12025550144",OPENAI_PROJECT_ID:"fake"});
    const {executeLukasTool}=await import("../../src/lib/lukas-tools.ts");
    const {approvedCall}=await import("../../src/lib/approved-call.ts");
    const replay=await approvedCall(dispatchId,1);
    const run=()=>executeLukasTool(replay.tool,replay.input,{conversationId:1,ownerDashboard:true,phoneApprovalId:dispatchId});
    const outputs=await Promise.all([run(),run()]);
    assert.equal(outputs.filter(v=>v.includes('"started"')).length,1);
    assert.deepEqual(calls,[call.nummer]);
    assert.ok(!(await run()).includes('"started"'));
    assert.equal(calls.length,1);
    assert.equal(await count(),3);
    assert.equal(await approvedCall(dispatchId,1),null);
    const voiceCall={...call,nummer:"+12025550125"};
    let offered;
    const scope="private-voice-a";
    await executeLukasTool("ruf_an",voiceCall,{conversationId:-55,voice:{scope,offer:c=>{offered=c;}}});
    assert.ok(offered?.id);
    assert.equal(calls.length,1);
    const execute=(args=voiceCall,session=scope,id=-55)=>executeLukasTool("ruf_an",args,
      {conversationId:id,voice:{scope:session,redeem:offered.id}});
    await execute({...voiceCall,anlass:"Another purpose"});
    await execute(voiceCall,"another-session");
    await execute(voiceCall,scope,-56);
    assert.equal(calls.length,1);
    const {executeVoiceCard}=await import("../../src/lib/lukas-brain.ts");
    const start=()=>executeVoiceCard(offered,scope,-55,new AbortController().signal);
    const voiceResults=await Promise.all([start(),start()]);
    assert.equal(voiceResults.filter(r=>r.includes("Anruf gestartet")).length,1);
    assert.equal(voiceResults.filter(r=>r.includes("nicht bestätigt") && !r.includes("Anruf gestartet")).length,1);
    assert.deepEqual(calls,[call.nummer,voiceCall.nummer]);
    assert.equal((await q("SELECT status FROM lukas_approvals WHERE id=$1",[offered.id])).rows[0].status,"used");
    const {voiceChallenge,confirmsVoice}=await import("../../src/lib/ai/voice-approval.ts");
    for (const [tool,input] of [["email_send",{to:"a@example.invalid",subject:"Order",body:"Test"}],
        ["send_sms",{an:voiceCall.nummer,text:"Test"}],["plane_rueckruf",{...voiceCall,in_minuten:10}]]) {
      const item={id:5,tool,input};
      const review=voiceChallenge([item]);
      assert.ok(review);
      const rows=[{role:"assistant",text:review.review,startMs:0,endMs:100},
        {role:"user",text:"Freigabe "+review.code,startMs:120,endMs:180}];
      assert.ok(confirmsVoice(review,rows));
      assert.ok(!confirmsVoice({...review,expires:0},rows));
      assert.ok(!confirmsVoice(review,[rows[0],{...rows[1],startMs:50}]));
      assert.equal(voiceChallenge([item,item]),undefined);
      assert.equal(voiceChallenge([{...item,input:{...input,hidden:true}}]),undefined);
      assert.equal(voiceChallenge([{...item,tool:"mcp_call"}]),undefined);
    }
    console.log("PASS mock outbound call, exactly one dispatch");
    console.log("PASS concurrent request and one-off approval, exact payload, expiry and scope");
  } finally { await pool.end(); }
}

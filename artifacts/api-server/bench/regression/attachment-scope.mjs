// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { withPostgres, runInFixture, privateUrl } from "./postgres.mjs";
import { isolate } from "./local-only.mjs";
if (!process.argv[2]) {
  await withPostgres(async (_db, url) => {
    const report = runInFixture(url, ["--import","tsx",fileURLToPath(import.meta.url),"worker"],{flags:{LUKAS_TEST_VIDEO:process.env.LUKAS_TEST_VIDEO}});
    const summary=report.split("\n").filter(line=>line.startsWith("PASS"));
    assert.ok(summary.length);
    console.log(summary.join("\n"));
  });
} else {
  const videoTest = process.env.LUKAS_TEST_VIDEO === "1";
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
    const {default:express}=await import("express");
    const app=express();
    const base="http://127.0.0.1:39764/v1";
    Object.assign(process.env,{LUKAS_LOCAL_BASE_URL:base,LUKAS_FREE_LOCAL_ROUTE:JSON.stringify(["offline",base]),
      LUKAS_MODEL_VISION:"local:offline",LUKAS_MODEL_GENERAL:"local:offline",LUKAS_MODEL_FAST:"local:offline",LUKAS_MODEL_REASONING:"local:offline",LUKAS_MODEL_CODE:"local:offline"});
    const original=globalThis.fetch;
    const outbound=[];
    let failFrame = false;
    let toolCall = null;
    globalThis.fetch=async (target,init)=>{
      assert.equal(String(target),base+"/chat/completions");
      outbound.push(init.body);
      const body=JSON.parse(init.body);
      const parts=body.messages.at(-1)?.content;
      const audio=Array.isArray(parts) && parts.some(p=>p.type==="input_audio");
      const image=Array.isArray(parts) && parts.some(p=>p.type==="image_url");
      if (audio || image) {
        assert.equal(body.tools,undefined);
        assert.equal(body.stream,false);
        const content=audio ? "Synthetic sine tone" : failFrame ? '{"1":"partial"}' : '{"1":"blue","2":"=","3":"="}';
        return Response.json({model:"offline",choices:[{finish_reason:"stop",message:{role:"assistant",content}}],
          usage:{prompt_tokens:120,completion_tokens:10}});
      }
      if (body.stream) {
        const call=toolCall;toolCall=null;
        const chunk={model:"offline",choices:[{index:0,...(call
          ? {finish_reason:"tool_calls",delta:{role:"assistant",tool_calls:[{index:0,id:"call_1",type:"function",function:{name:call.name,arguments:JSON.stringify(call.input)}}]}}
          : {finish_reason:"stop",delta:{role:"assistant",content:"OK"}})}],
          usage:{prompt_tokens:120,completion_tokens:10}};
        return new Response("data: "+JSON.stringify(chunk)+"\n\ndata: [DONE]\n\n",{headers:{"content-type":"text/event-stream"}});
      }
      return Response.json({model:"offline",choices:[{finish_reason:"stop",message:{role:"assistant",content:"OK"}}],
        usage:{prompt_tokens:120,completion_tokens:10}});
    };
    app.use(express.json(),(await import("../../src/routes/attachments.ts")).default,(await import("../../src/routes/anthropic.ts")).default,(await import("../../src/routes/approvals.ts")).default);
    await q("INSERT INTO lukas_conversations(id,title) VALUES(1,'first'),(2,'other'),(3,'race')");
    // Make the last journal update measurably slower than the loopback client.
    // Once the response finishes, the same chat must accept the next request.
    await q(`CREATE FUNCTION slow_final_journal() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.scope='conversation:1' AND NEW.status='answered' THEN PERFORM pg_sleep(0.20); END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER slow_final_journal BEFORE UPDATE ON lukas_arbeitsfortschritt
      FOR EACH ROW EXECUTE FUNCTION slow_final_journal()`);
    const server=await new Promise(r=>{const s=app.listen(0,"127.0.0.1",()=>r(s));});
    const origin="http://127.0.0.1:"+server.address().port;
    const request=(path,init)=>original(origin+path,{...init,signal:AbortSignal.timeout(10000)});
    async function upload(conversationId,parts){
      const form=new FormData();
      for(const [name,type,data] of parts)form.append("files",new Blob([data],{type}),name);
      return request("/attachments/"+conversationId,{body:form,method:"POST"});
    }
    const send=(id,attachmentIds,content="Review the attached note")=>request("/anthropic/conversations/"+id+"/messages",{
      body:JSON.stringify({content,attachmentIds}),method:"POST",headers:{"Content-Type":"application/json"}}).then(r=>r.text());
    const count=async()=>Number((await q("SELECT count(*) AS n FROM lukas_attachments")).rows[0].n);
    const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=","base64");
    try{
      await check("an invalid file in a batch leaves no stored partial attachment",async()=>{
        const before=await count();
        const r=await upload(2,[["note.txt","text/plain","Ordinary text"],["not.png","image/png","no image"]]);
        assert.equal(r.status,400);
        assert.equal(await count(),before);
      });
      await check("a generic mobile MIME is resolved from verified content and active formats are downloaded safely",async()=>{
        const mobile=await upload(2,[["phone.png","application/octet-stream",png]]);
        assert.equal(mobile.status,201);
        const [row]=await mobile.json();
        assert.equal(row.mimeType,"image/png");
        const response=await request("/attachments/file/"+row.id);
        assert.equal(response.headers.get("x-content-type-options"),"nosniff");
        assert.deepEqual(Buffer.from(await response.arrayBuffer()),png);
        const doc=await upload(2,[["report.html","text/html","<p>Report</p>"]]);
        const [file]=await doc.json();
        const html=await request("/attachments/file/"+file.id);
        assert.match(html.headers.get("content-disposition"),/^attachment/);
        assert.equal(html.headers.get("cache-control"),"private, no-store");
      });
      await check("truncated media, wrong MIME, invalid indexes and a malformed PDF never become verified input",async()=>{
        for(const entry of [["cut.png","image/png",png.subarray(0,34)],["wrong.jpg","image/jpeg",png],["wrong.pdf","application/pdf","%PDF-1.6\n"],["s.txt","text/plain",Buffer.from([98,0,85])]]){
          const response=await upload(2,[entry]);assert.equal(response.status,400,entry[0]);
        }
        assert.equal((await upload("2-more",[["wrong.txt","text/plain","test"]])).status,400);
      });
      const [old,chosen]=await (await upload(1,[["old.txt","text/plain","HIDDEN_IN_ANOTHER_TAB"],["chosen.txt","text/plain","VISIBLE_CHOSEN_FILE"]])).json();
      const [foreign]=await (await upload(2,[["foreign.txt","text/plain","DIFFERENT_CONVERSATION"]])).json();
      await check("an omitted selection cannot silently attach a forgotten file",async()=>{
        const reply=await send(1,undefined,"Forgotten file");
        assert.doesNotMatch(reply,/savedMessageId/);
        assert.equal(outbound.length,0);
      });
      await check("partial, duplicate and foreign selections never save a message or invoke a model",async()=>{
        const before=outbound.length;
        for(const ids of [[chosen.id,foreign.id],[chosen.id,chosen.id],["1"],null,[-1],[0.2]]){
          assert.doesNotMatch(await send(1,ids),/savedMessageId/);
        }
        assert.equal(outbound.length,before);
        assert.equal((await q("SELECT * FROM lukas_messages WHERE conversation_id=1")).rowCount,0);
      });
      await check("split uploads and zero budget stop before saving, decoding or dispatch",async()=>{
        const before=outbound.length;
        const ids=(await q(`INSERT INTO lukas_attachments(conversation_id,filename,mime_type,size_bytes,data)
          VALUES (2,'full.mov','video/quicktime',134217728,'@video-chunks:1'),
                 (2,'other.mov','video/quicktime',4,'AAAAAA==') RETURNING id`)).rows.map(f=>f.id);
        try {
          assert.match(await send(2,ids),/one video at a time/);
          assert.match(await send(2,[ids[0],foreign.id]),/128 MiB/);
          process.env.LUKAS_VIDEO_MAX_REQUESTS="0";
          assert.match(await send(2,[ids[0]]),/disabled by the request limit/);
          assert.equal((await q("SELECT 1 FROM lukas_messages WHERE conversation_id=2")).rowCount,0);
          assert.equal((await q("SELECT 1 FROM lukas_attachments WHERE id=ANY($1) AND message_id IS NULL",[ids])).rowCount,2);
          assert.equal(outbound.length,before);
        } finally {
          delete process.env.LUKAS_VIDEO_MAX_REQUESTS;
          await q("DELETE FROM lukas_attachments WHERE id=ANY($1)",[ids]);
        }
      });
      await check("only the chosen attachment reaches its message and the provider",async()=>{
        const reply=await send(1,[chosen.id]);
        assert.match(reply,/savedMessageId/);
        assert.match(reply,/"done":true/);
        const state=(await q("SELECT status FROM lukas_arbeitsfortschritt WHERE scope='conversation:1'")).rows[0];
        assert.equal(state?.status,"answered","The chat finished before its journal");
        const lock=await q("SELECT pg_try_advisory_xact_lock(hashtextextended('lukas-work:conversation:1',0)) AS free");
        assert.equal(lock.rows[0].free,true,"The chat finished before releasing its lease");
        assert.ok(outbound.some(p=>p.includes("VISIBLE_CHOSEN_FILE")),"No selected attachment received");
        assert.ok(outbound.every(p=>!p.includes("HIDDEN_IN_ANOTHER_TAB")&&!p.includes("DIFFERENT_CONVERSATION")));
        const rows=(await q("SELECT id,message_id FROM lukas_attachments WHERE id=ANY($1) ORDER BY id",[[old.id,chosen.id]])).rows;
        assert.equal(rows[0].message_id,null);
        assert.ok(rows[1].message_id>0);
        const stale=await send(1,[chosen.id]);assert.doesNotMatch(stale,/savedMessageId/);
        assert.match(stale,/Some files are no longer available/);
        assert.match(await send(1,[],"Text only"),/savedMessageId/);
      });
      if(videoTest) await check("video chat routes actual picture and sound, records progress, and stops on missing observations",async()=>{
        const bytes=execFileSync("ffmpeg",["-nostdin","-loglevel","error","-f","lavfi","-i","color=c=blue:rate=3:size=96x64",
          "-f","lavfi","-i","sine=frequency=330","-t","1","-c:v","mpeg4","-c:a","aac",
          "-movflags","+frag_keyframe+empty_moov","-f","mp4","pipe:1"]);
        const run=async()=>{
          const [video]=await (await upload(2,[["clip.mp4","video/mp4",bytes]])).json();
          outbound.length=0;
          return send(2,[video.id],"What is happening?");
        };
        const stream=await run();
        assert.match(stream,/videoProgress/);
        assert.match(stream,/3\/3/);
        assert.ok(outbound[0].includes('"input_audio"'));
        assert.ok(outbound[1].includes("data:image/jpeg;base64,"));
        assert.ok(outbound[2].includes("Synthetic sine tone") && outbound[2].includes("blue"));
        assert.ok(!outbound[2].includes('"input_audio"') && !outbound[2].includes("base64,"));
        assert.ok((await q("SELECT 1 FROM lukas_source_marks WHERE conversation_id=2")).rowCount);
        const saved=(await q("SELECT steps FROM lukas_messages WHERE conversation_id=2 AND role='assistant' ORDER BY id DESC LIMIT 1")).rows[0];
        assert.equal(saved.steps[0].tool,"video_review");
        assert.ok(!JSON.stringify(saved.steps).includes("Synthetic sine tone"));
        failFrame=true;
        const failed=await run();
        assert.match(failed,/einzelne Bilder|Some frames/i);
        assert.doesNotMatch(failed,/3\/3/);
        assert.equal(outbound.length,2,"partial evidence must not reach the chat answer model");
      });
      await check("a question about a notice carries its text as data, never as the operator's own message",async()=>{
        await q("INSERT INTO lukas_conversations(id,title) VALUES(4,'notice')");
        const {rows:[notice]}=await q("INSERT INTO lukas_meldungen(betreff,text) VALUES('Tagesbericht','Website-Antworten 1 NOTICE_BODY') RETURNING id");
        const ask=meldung=>request("/anthropic/conversations/4/messages",{method:"POST",headers:{"Content-Type":"application/json"},
          body:JSON.stringify({content:"Was heißt das?",attachmentIds:[],meldung})});
        const before=outbound.length;
        for(const [value,status] of [["1",400],[0,400],[1.5,400],[null,400],[{},400],[notice.id+1,404]]) assert.equal((await ask(value)).status,status,String(value));
        assert.equal(outbound.length,before);
        assert.equal((await q("SELECT 1 FROM lukas_messages WHERE conversation_id=4")).rowCount,0);
        assert.match(await (await ask(notice.id)).text(),/savedMessageId/);
        const turn=outbound.slice(before).map(body=>JSON.parse(body)).find(body=>JSON.stringify(body.messages).includes("NOTICE_BODY"));
        assert.ok(turn,"the model receives the notice");
        assert.match(JSON.stringify(turn.messages.filter(m=>m.role==="user")),/Was heißt das\?.{0,400}Daten:.{0,200}NOTICE_BODY/s);
        const [stored]=(await q("SELECT content,notice_id FROM lukas_messages WHERE conversation_id=4 AND role='user'")).rows;
        assert.deepEqual(stored,{content:"Was heißt das?",notice_id:notice.id});
        assert.equal((await q("SELECT 1 FROM lukas_source_marks WHERE scope='chat:4'")).rowCount,1);
        assert.equal((await q("SELECT status FROM lukas_meldungen WHERE id=$1",[notice.id])).rows[0].status,"offen");
      });
      await check("an allowed action runs once and exactly, before the model is asked again",async()=>{
        await q("INSERT INTO lukas_conversations(id,title) VALUES(5,'approval')");
        const post=(path,body)=>request(path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
        const turn=(content,freigabe)=>post("/anthropic/conversations/5/messages",{content,attachmentIds:[],...(freigabe?{freigabe}:{})}).then(r=>r.text());
        const requests=async()=>(await q("SELECT id,tool,status FROM lukas_approvals WHERE conversation_id=5 ORDER BY id")).rows;
        const saved=async()=>Number((await q("SELECT count(*) AS n FROM lukas_firmenwissen WHERE titel='APPROVED_TITLE'")).rows[0].n);
        toolCall={name:"firmenwissen_speichern",input:{titel:"APPROVED_TITLE",inhalt:"One hour costs 90 euros.",bereich:"angebot",oeffentlich:true}};
        await turn("Speichere den Stundenpreis im Firmenwissen");
        const [asked,...more]=await requests();
        assert.deepEqual([asked.tool,asked.status,more.length,await saved()],["firmenwissen_speichern","pending",0,0]);
        assert.equal((await post(`/lukas/approvals/${asked.id}/allow`,{})).status,200);
        const before=outbound.length;
        // The model answers with text only. The approved action must run all the same.
        await turn("Freigabe erteilt",asked.id);
        assert.equal(await saved(),1,"the approved action ran");
        const first=JSON.parse(outbound[before]).messages;
        assert.equal(first.at(-1).role,"tool","the model sees the result, not the question");
        assert.deepEqual((await requests()).map(r=>r.status),["used"],"no second request");
        // The same yes counts once.
        await turn("Freigabe erteilt",asked.id);
        assert.deepEqual([await saved(),(await requests()).length],[1,1]);
      });
      await check("a concurrent double submit links one message and rolls the other back",async()=>{
        const [file]=await (await upload(3,[["file.txt","text/plain","Race"]])).json();
        const replies=await Promise.all([send(3,[file.id]),send(3,[file.id])]);
        assert.equal(replies.filter(r=>r.includes("savedMessageId")).length,1);
        assert.equal((await q("SELECT * FROM lukas_messages WHERE conversation_id=3 AND role='user'")).rowCount,1);
      });
    } finally {
      globalThis.fetch=original;
      server.closeAllConnections();
      await new Promise(resolve=>server.close(resolve));
    }
  } finally {await pool.end();}
  assert.deepEqual(failures, [], "Attachment validity and scope");
}

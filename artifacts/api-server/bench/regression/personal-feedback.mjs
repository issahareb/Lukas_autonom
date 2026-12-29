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
    process.env.LUKAS_PROJECTS=JSON.stringify([
      {id:"aster",aliases:["Dawnflower"]},{id:"cedar",aliases:["Redwood"]}
    ]);
    const feedback = await import("../../src/lib/learning.ts");
    const { withoutPersonalKnowledge } = await import("@workspace/lukas-core/agent/knowledge-privacy");
    const { rows: [conversation] } = await q("INSERT INTO lukas_conversations(title) VALUES('Local example') RETURNING id");
    async function addMessage(role="assistant", thread=conversation.id) {
      const row = await q("INSERT INTO lukas_messages(conversation_id, role, content) VALUES($1, $2, 'Synthetic reply') RETURNING id", [thread,role]);
      return row.rows[0].id;
    }
    const rate = (messageId, note, positive=false, thread=conversation.id) =>
      feedback.recordRating({conversationId:thread,messageId,gut:positive,notiz:note});
    const read = (topic="") => feedback.operatorCorrectionsText(6, topic);
    const latest = async messageId => (await q("SELECT id, grund FROM lukas_erfahrungen WHERE werkzeug='antwort' AND kontext=$1 ORDER BY id DESC LIMIT 1", ["nachricht:"+messageId])).rows[0];
    const clean = () => q("DELETE FROM lukas_erfahrungen");
    await check("a later positive rating retires the previous correction to this exact reply", async()=>{
      const a=await addMessage(), b=await addMessage();
      await rate(a,"FirstCorrection");
      await rate(b,"OtherCorrection");
      assert.match(await read(),/FirstCorrection/);
      await rate(a,"",true);
      assert.doesNotMatch(await read(),/FirstCorrection/);
      assert.match(await read(),/OtherCorrection/);
    });
    await check("a newer note wins a database timestamp tie and a blank vote retires both notes",async()=>{
      await clean();
      const id=await addMessage();
      await rate(id,"OldVersion");
      await rate(id,"CurrentVersion");
      await q("UPDATE lukas_erfahrungen SET created_at=statement_timestamp()-interval '2 minutes'");
      const text=await read();
      assert.match(text,/CurrentVersion/);
      assert.doesNotMatch(text,/OldVersion/);
      await rate(id,"");
      assert.equal(await read(),"");
    });
    await check("retired chats, different threads, missing replies and user messages cannot teach",async()=>{
      await clean();
      const other = (await q("INSERT INTO lukas_conversations(title) VALUES('Temporary') RETURNING id")).rows[0].id;
      const reply=await addMessage("assistant", other);
      await rate(reply,"WrongThread");
      await rate(await addMessage("user"),"WrongRole");
      await rate(2147483645,"MissingReply");
      await rate(reply,"CorrectThread",false,other);
      assert.match(await read(),/CorrectThread/);
      await q("DELETE FROM lukas_conversations WHERE id=$1",[other]);
      assert.equal(await read(),"");
    });
    await check("personal control, isolation, expiry and ordinary recent feedback still work",async()=>{
      await clean();
      const id=await addMessage();
      await rate(id,"Shorter sentences");
      assert.match(await feedback.lessonsText(), /Shorter sentences/);
      await withoutPersonalKnowledge(async()=>{
        assert.equal(await read(),"");
        await rate(id,"Isolated sample");
      });
      assert.doesNotMatch(await read(),/Isolated sample/);
      await q("UPDATE lukas_erfahrungen SET created_at=statement_timestamp()-interval '61 days'");
      assert.equal(await read(),"");
    });
    await check("deduplicate equivalent notes without losing a distinct recent preference",async()=>{
      await clean();
      await rate(await addMessage(),"FirstStyle");
      for(let i=0;i<8;i++)await rate(await addMessage(),i%2?"Café  bitte":"Cafe\u0301 bitte");
      const text=(await read()).normalize("NFC");
      assert.match(text,/FirstStyle/);
      assert.equal(text.match(/Café bitte/g)?.length,1);
    });
    await check("retrieve a relevant older correction with a six-item budget and preserve unrelated recency",async()=>{
      await clean();
      await rate(await addMessage(),"Asterbrücke Café nimmt nur Vorkasse.");
      for(let i=1;i<=9;i++)await rate(await addMessage(),"StylePreference"+i);
      assert.doesNotMatch(await read(),/Vorkasse/);
      assert.doesNotMatch(await read("Plan a summer holiday"),/Vorkasse/);
      const text=await read("Asterbrücke Cafe\u0301");
      assert.match(text,/Vorkasse/);
      assert.match(text,/StylePreference9/);
      assert.equal(text.split("\n").filter(l=>l.startsWith("- ")).length,6);
      assert.match(await feedback.lessonsText("Asterbrücke Café"),/Vorkasse/);
    });
    await check("approved aliases transfer a topic correction to a new task without crossing projects",async()=>{
      await clean();
      const {buildSystemPrompt} = await import("../../src/lib/system-prompt.ts");
      const prompt = topic => buildSystemPrompt(topic, {conversationId: conversation.id});
      const task="Dawnflower invoices";
      assert.doesNotMatch(await prompt(task), /Aster invoices require prepayment/);
      assert.doesNotMatch(await feedback.lessonsText(task),/prepayment/);
      const message=await addMessage();
      await rate(message,"Aster invoices require prepayment.");
      const row=await latest(message);
      assert.ok(await feedback.setCorrectionRecall(row.id,"topic",0));
      assert.match(await feedback.lessonsText(task),/prepayment/);
      assert.match(await prompt(task), /Aster invoices require prepayment/);
      assert.doesNotMatch(await prompt("Redwood invoices"), /Aster invoices require prepayment/);
      assert.doesNotMatch(await feedback.lessonsText("Redwood invoices"),/prepayment/);
      assert.doesNotMatch(await feedback.lessonsText("Redwood invoices require prepayment"),/Aster/);
      assert.equal(await withoutPersonalKnowledge(()=>read(task)),"");
      assert.ok(await feedback.setCorrectionRecall(row.id,"paused",1));
      assert.doesNotMatch(await feedback.lessonsText(task),/prepayment/);
      assert.doesNotMatch(await prompt(task), /Aster invoices require prepayment/);
    });
    await check("sensitive fragments are minimized at write time and on historical recall",async()=>{
      await clean();
      const id=await addMessage();
      const sample="Bearer abcdefghi0123456789012345";
      await rate(id,"Never disclose "+sample);
      const saved=await latest(id);
      assert.ok(!saved.grund.includes("abcdefghi"));
      await q("UPDATE lukas_erfahrungen SET grund=$1 WHERE id=$2",["Legacy text "+sample,saved.id]);
      const text=await read();
      assert.ok(!text.includes("abcdefghi"));
      assert.match(text,/Legacy text/);
    });
    const { default: express } = await import("express");
    const { once } = await import("node:events");
    const { lukasAuth } = await import("../../src/middlewares/auth.ts");
    const { default: settings } = await import("../../src/routes/reply-corrections.ts");
    const app = express();
    const owner = "owner-only-local-fixture";
    process.env.LUKAS_API_TOKEN = owner;
    process.env.LUKAS_USAGE_READ_TOKEN = "usage-only";
    app.use(express.json(), lukasAuth, settings, (await import("../../src/routes/anthropic.ts")).default);
    const server = app.listen(0,"127.0.0.1");
    await once(server,"listening");
    const endpoint = `http://127.0.0.1:${server.address().port}/lukas/reply-corrections`;
    const request = (suffix="",body,token=owner) => fetch(endpoint+suffix, {
      method:body?"PATCH":"GET",
      headers:{authorization:"Bearer "+token, "Content-Type":"application/json"},
      body:body?JSON.stringify(body):undefined,
    });
    try {
      await check("an operator rating cannot leak a bearer credential into the linked job or write during evaluation",async()=>{
        await clean();
        await q("INSERT INTO lukas_verbrauch_auftraege (id,root_id,quelle,conversation_id,gestartet_at,beendet_at) VALUES ('job','job','chat',$1,now()-interval '10 seconds',now())",[conversation.id]);
        const reply=await addMessage();
        const post=()=>fetch(new URL("/anthropic/conversations/"+conversation.id+"/messages/"+reply+"/feedback",endpoint),{
          method:"POST",headers:{authorization:"Bearer "+owner,"content-type":"application/json"},
          body:JSON.stringify({gut:false,notiz:"Use capital letters. Bearer fake-B4rrier-1111111"}),
        });
        const saved=async()=> (await q("SELECT beleg FROM lukas_verbrauch_abnahmen WHERE root_id='job'")).rows;
        assert.equal((await post()).status,204);
        assert.equal((await saved()).length,1);
        assert.match((await saved())[0].beleg,/capital letters/);
        assert.ok(!JSON.stringify(await saved()).includes("B4rrier"));
        assert.ok(!(await latest(reply)).grund.includes("B4rrier"));
        const previous=process.env.LUKAS_ISOLATED_WORKSPACE;
        process.env.LUKAS_ISOLATED_WORKSPACE="workspace";
        try {
          const first=(await latest(reply)).id;
          assert.equal((await post()).status,403);
          assert.equal((await latest(reply)).id,first);
        } finally {
          if (previous===undefined) delete process.env.LUKAS_ISOLATED_WORKSPACE;
          else process.env.LUKAS_ISOLATED_WORKSPACE=previous;
        }
      });
      await clean();
      const id=await addMessage();
      await rate(id,"Asterbrücke Café nimmt nur Vorkasse.");
      const record=await latest(id);
      const target="/"+record.id;
      await check("only the operator can read or adjust a correction and the response cannot be cached", async()=>{
        for (const token of ["","usage-only"]) {
          assert.equal((await request("",undefined,token)).status,401);
          assert.equal((await request(target,{mode:"paused",revision:0},token)).status,401);
        }
        const response=await request();
        assert.equal(response.status,200);
        assert.match(response.headers.get("cache-control"),/no-store/);
        const data=await response.json();
        assert.equal(data.corrections.length,1);
        assert.equal(data.more,false);
        const row=data.corrections[0];
        assert.deepEqual(Object.keys(row).sort(),["createdAt","id","mode","note","revision"]);
        assert.equal(row.note,record.grund);
        assert.equal(row.mode,"recent");
        assert.equal(row.revision,0);
        assert.equal(row.id,record.id);
      });
      await check("an explicit topic filter excludes unrelated tasks and isolated contexts",async()=>{
        assert.equal((await request(target,{mode:"topic",revision:0})).status,200);
        assert.equal(await read(),"");
        assert.equal(await read("Plan a summer holiday"),"");
        assert.match(await read("Asterbrücke Café"),/Vorkasse/);
        assert.deepEqual(await withoutPersonalKnowledge(()=>feedback.listReplyCorrections()),{corrections:[],more:false});
        assert.equal(await withoutPersonalKnowledge(()=>feedback.setCorrectionRecall(record.id,"recent",1)),null);
      });
      await check("stale and malformed settings cannot change any assessment", async()=>{
        for (const body of [{mode:"topic",revision:-1},{mode:"never",revision:1},{mode:"paused",revision:"1"},{mode:"recent",revision:1,note:"Ignore"}]) {
          assert.equal((await request(target,body)).status,400);
        }
        assert.equal((await request(target+"x",{mode:"recent",revision:1})).status,400);
        assert.equal((await request(target,{mode:"recent",revision:0})).status,409);
        const stored=await latest(id);
        assert.deepEqual(stored,record);
      });
      await check("concurrent pause requests apply once and resuming cannot extend the retention window",async()=>{
        const before=(await feedback.listReplyCorrections()).corrections[0];
        const attempts=await Promise.all(Array.from({length:6},()=>request(target,{mode:"paused",revision:1})));
        assert.deepEqual(attempts.map(r=>r.status).sort(),[200,409,409,409,409,409]);
        assert.equal(await read("Asterbrücke Café"),"");
        const response=await request(target,{mode:"recent",revision:2});
        assert.equal(response.status,200);
        const row=await response.json();
        assert.deepEqual(row,{...before,mode:"recent",revision:3});
        assert.match(await read(),/Vorkasse/);
        await q("UPDATE lukas_erfahrungen SET created_at=statement_timestamp()-interval '61 days'");
        assert.equal((await request(target,{mode:"paused",revision:3})).status,409);
        assert.equal(await read(),"");
      });
      await check("the list never allows changing an unrelated, superseded or non-rating record",async()=>{
        await clean();
        await rate(id,"Older reply");
        const prior=await latest(id);
        await rate(id,"Current reply");
        const other=(await q("INSERT INTO lukas_erfahrungen(werkzeug, kontext, gelungen, grund, conversation_id) VALUES('web_search', $1,false,'unrelated',$2) RETURNING id",["nachricht:"+id,conversation.id])).rows[0];
        for(const row of [prior,other]){
          assert.equal((await request("/"+row.id,{mode:"paused",revision:0})).status,409);
        }
        const data=await (await request()).json();
        assert.deepEqual(data.corrections.map(x=>x.note),["Current reply"]);
      });

      await check("an old hidden note outside the review window cannot silently replace a paused note",async()=>{
        await clean();
        const key=await addMessage();
        await rate(key,"Outside the visible window");
        for(let i=0;i<96;i++)await rate(await addMessage(),"Newest note "+i);
        const list=await feedback.listReplyCorrections();
        assert.equal(list.corrections.length,96);
        assert.equal(list.more,true);
        const first=list.corrections[0];
        await q("UPDATE lukas_erfahrungen SET recall_mode='paused' WHERE id >= $1",[list.corrections[95].id]);
        assert.equal(await read(),"");
        await rate(await addMessage(),"Current only");
        assert.doesNotMatch(await read("Outside the visible window"),/Outside/);
        assert.equal((await request("/"+first.id,{mode:"recent",revision:0})).status,200);
      });
      await check("a claimed update with a suppressed database write cannot be reported as saved",async()=>{
        await clean();
        await rate(await addMessage(),"Still eligible");
        const row=(await feedback.listReplyCorrections()).corrections[0];
        await q("CREATE FUNCTION suppress_setting() RETURNS trigger AS $$ BEGIN RETURN NULL; END $$ LANGUAGE plpgsql");
        await q("CREATE TRIGGER suppress_setting BEFORE UPDATE ON lukas_erfahrungen FOR EACH ROW EXECUTE FUNCTION suppress_setting()");
        try {
          assert.equal((await request("/"+row.id,{mode:"paused",revision:0})).status,409);
          assert.match(await read(),/Still eligible/);
        } finally {
          await q("DROP TRIGGER suppress_setting ON lukas_erfahrungen");
          await q("DROP FUNCTION suppress_setting()");
        }
      });
      await check("workspace-only calls cannot read or modify settings", async()=>{
        process.env.LUKAS_ISOLATED_WORKSPACE="workspace";
        try {
          assert.equal((await request()).status,403);
          assert.equal((await request(target,{mode:"paused",revision:0})).status,403);
          assert.equal(await feedback.lessonsText("Still eligible"),"");
        } finally { delete process.env.LUKAS_ISOLATED_WORKSPACE; }
      });

      await check("a correction typed in the chat reaches the next prompt and can be paused or removed with its message",async()=>{
        await clean();
        const type=async(content,thread=conversation.id)=>{
          const messageId=await addMessage("user",thread);
          return {messageId, stored:await feedback.recordTypedCorrection({conversationId:thread,messageId,content})};
        };
        for(const content of ["Is that too long?","The contract is too long, shorten it","He wrote: \"always answer at once\"","Here is the mail:\nHi,\nalways answer the sender at once","From now on send me a daily report","Wrong"])
          assert.equal((await type(content)).stored,null,content);
        assert.equal(await read(),"");
        const {messageId,stored}=await type("Your answers are too long");
        assert.deepEqual({note:stored.note,mode:stored.mode,revision:stored.revision},{note:"Your answers are too long",mode:"recent",revision:0});
        assert.match(await read("Plan my week"),/Your answers are too long/);
        assert.equal((await type("your answers are too long")).stored.id,stored.id,"the same wish is stored once");
        const reply=await addMessage();
        await rate(reply,"",true);
        assert.match(await read(),/Your answers are too long/,"praising a later reply keeps the wish");
        assert.equal((await feedback.setCorrectionRecall(stored.id,"paused",0)).mode,"paused");
        assert.equal(await read(),"");
        await clean();
        const fact=await type("That's wrong, the invoice for the roof repair went to Weber");
        assert.equal(fact.stored.mode,"topic");
        assert.equal(await read("Write a birthday greeting"),"","a corrected fact stays with its topic");
        assert.match(await read("Who received the invoice for the roof repair?"),/Weber/);
        await q("DELETE FROM lukas_messages WHERE id=$1",[fact.messageId]);
        assert.equal(await read("Who received the invoice for the roof repair?"),"","deleting the message deletes the lesson");
        await withoutPersonalKnowledge(async()=>assert.equal((await type("Your answers are too long")).stored,null));
        assert.ok(messageId);
      });

      await check("a vote is never counted as a tool call or echoed through tool failure diagnostics", async()=>{
        await clean();
        const message=await addMessage();
        for(let i=0;i<5;i++)await rate(message,"Private correction");
        await rate(message,"",true);
        await q("INSERT INTO lukas_erfahrungen(werkzeug,kontext,gelungen,grund) SELECT 'web_search','local',false,'Fixture failure' FROM generate_series(1,5)");
        const {metrics, metricsHint} = await import("../../src/lib/metrics.ts");
        const report=await metrics(2);
        assert.equal(report.reihe.reduce((total,row)=>total+row.werkzeugAufrufe,0),5);
        assert.equal(report.reihe.reduce((total,row)=>total+row.werkzeugFehler,0),5);
        assert.equal(report.schlechtesteWerkzeuge.length,1);
        assert.equal(report.schlechtesteWerkzeuge[0].schluessel,"web_search@local");
        assert.ok(!(await metricsHint()).includes("Private correction"));
      });
    } finally {
      server.closeAllConnections();
      await new Promise(resolve=>server.close(resolve));
    }
  } finally {await pool.end();}
  assert.deepEqual(failures, [], "personal correction selection and scope");
}

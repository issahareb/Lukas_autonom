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

    Object.assign(process.env,{EMAIL_USER:"operator@example.invalid",EMAIL_APP_PASSWORD:"local-use-only",EMAIL_SMTP_HOST:"127.0.0.1"});
    const {default:nodemailer}=await import("nodemailer");
    const {default:parse}=await import("nodemailer/lib/addressparser/index.js");
    const calls=[];
    nodemailer.createTransport=()=>({
      async sendMail({to,subject}){
        calls.push(subject);
        return {accepted:parse(to,{flatten:true}).map(a=>a.address),rejected:[],messageId:"fake-"+calls.length};
      }, close(){}
    });
    const {checkPolicy}=await import("../../src/lib/policy.ts");
    const {executeLukasTool:dispatch}=await import("../../src/lib/lukas-tools.ts");
    const {deliveryKey}=await import("../../src/lib/delivery-key.ts");
    const address="ops@example.invalid",other="other@example.invalid";
    const original={to:address,subject:"Plan",body:"Plan 21"};
    await q("INSERT INTO lukas_conversations(id,title) VALUES(1,'mail'),(2,'reply')");
    await check("a broad scope from an older dashboard cannot silently change a recipient, subject or message",async()=>{
      const apply=input=>checkPolicy("email_send",input,1);
      const old=await apply(original);
      await q("UPDATE lukas_approvals SET status='allowed',geltung='auftrag',verbleibend=5,decided_at=now() WHERE id=$1",[old.approvalId]);
      for(const delta of [{to:other},{subject:"Meeting"},{body:"Plan 42"}])assert.equal((await apply({...original,...delta})).allow,false);
      assert.equal((await apply(original)).allow,true,"legacy exact permission remains usable");
      assert.equal((await apply(original)).allow,false,"delivery consumes one draft");
    });
    const grant=async input=>{
      const result=await checkPolicy("email_send",input,2);
      assert.ok(!result.allow&&result.approvalId);
      await q("UPDATE lukas_approvals SET status='allowed',decided_at=now() WHERE id=$1",[result.approvalId]);
      return ()=>dispatch("email_send",input,{conversationId:2});
    };
    await check("parallel representations of a single reply cross the transport once",async()=>{
      const sends=await Promise.all([address,"Team <"+address+">","ops@EXAMPLE.INVALID"].map(to=>grant({...original,to})));
      await Promise.all(sends.map(send=>send()));
      assert.deepEqual(calls,["Plan"]);
    });
    await check("reordering recipients does not repeat mail, a different draft and different recipient are distinct",async()=>{
      const inCase={...original,subject:"Update"};
      for(const to of [address+", "+other,other+", "+address,other,address])await (await grant({...inCase,to}))();
      assert.equal(calls.filter(s=>s==="Update").length,3);
    });
    await check("an old unresolved raw delivery stays blocked",async()=>{
      const copy={...original,to:"Ops <"+address+">",subject:"Legacy"};
      await q("INSERT INTO lukas_versand(art,fingerabdruck,ergebnis,erledigt) VALUES('email',$1,'',false)",[deliveryKey(copy.to,copy.subject,copy.body)]);
      await (await grant(copy))();
      assert.ok(!calls.includes("Legacy"));
    });

    const { withActionLedger } = await import("../../src/lib/action-ledger.ts");
    const { emailReservation } = await import("../../src/lib/email-envelope.ts");
    const draft = { ...original, to: "Support <" + address + ">", subject: "Handoff" };
    const mail = emailReservation(draft.to, draft.subject, draft.body);
    assert.ok(mail.legacy && mail.legacy !== mail.key);

    await check("an empty legacy lookup still checks the normalized message before reserving", async () => {
      const reads = [];
      let attempts = 0;
      const store = {
        async offeneUnklare(_, key) {
          reads.push(key);
          return key === mail.key ? [{ id: 21 }] : [];
        },
        async reserviere() { attempts++; return null; },
        async schliesse() { assert.fail("no dispatch"); },
      };
      await withActionLedger("email_send", draft, 2, assert.fail, store);
      assert.deepEqual(reads, [mail.legacy, mail.key]);
      assert.equal(attempts, 0);
    });

    await check("a previous raw reservation blocks a normalized handoff until resolved", async () => {
      const previous = await q(
        "INSERT INTO lukas_aktionen (werkzeug,fingerabdruck,status,unterhaltung,dispatch_phase) VALUES ('email_send',$1,'reserviert',2,'handed_off') RETURNING id",
        [mail.legacy],
      );
      let attempts = 0;
      const work = async () => { attempts++; return "test-only"; };
      await withActionLedger("email_send", draft, 2, work);
      assert.equal(attempts, 0);
      assert.equal((await q("SELECT id FROM lukas_aktionen WHERE fingerabdruck=$1",[mail.key])).rowCount,0);
      await q("UPDATE lukas_aktionen SET status='unklar' WHERE id=$1",[previous.rows[0].id]);
      await withActionLedger("email_send", draft, 2, work);
      assert.equal(attempts, 0);
      await q("UPDATE lukas_aktionen SET status='geklaert' WHERE id=$1",[previous.rows[0].id]);
      assert.equal(await withActionLedger("email_send", draft, 2, work), "test-only");
      assert.equal(attempts, 1);
    });

    await check("an in-flight display name blocks other names for the same recipient, without blocking a different draft", async () => {
      const current = { ...draft, subject: "One message" };
      const started = Promise.withResolvers();
      const finish = Promise.withResolvers();
      const effects = [];
      const pending = withActionLedger("email_send", current, 2, async reference => {
        effects.push(reference.actionId);
        started.resolve();
        await finish.promise;
        return "fixture";
      });
      try {
        await Promise.race([started.promise, pending.then(() => assert.fail("handoff did not start"))]);
        const competing = async ref => { effects.push(ref.actionId); return "unexpected"; };
        await Promise.all([address, "Support <" + address + ">", "Team <" + address + ">"].map(to =>
          withActionLedger("email_send", { ...current, to }, 2, competing)
        ));
        assert.equal(effects.length, 1);
        assert.equal(await withActionLedger("email_send", { ...current, body: "A distinct body" }, 2, async ref => {
          assert.notEqual(ref.actionId,effects[0]);
          return "distinct";
        }), "distinct");
      } finally {
        finish.resolve();
        await pending;
      }
    });

  } finally {await pool.end();}
  assert.deepEqual(failures, [], "Outbound mail");
}

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// An offline, recorded sequence of tool requests. The checker lives in
// another process. Nothing from its assertions is supplied to the dispatcher.
import {privateUrl} from "../regression/postgres.mjs";
import {isolate} from "../regression/local-only.mjs";
import nodemailer from "nodemailer";

const url = privateUrl(process.env.DATABASE_URL);
isolate();
Object.assign(process.env,{ DATABASE_URL:url.href, NODE_ENV:"production", LUKAS_FREMDINHALT_MINUTEN:"30",
  EMAIL_USER:"agency@example.invalid", EMAIL_APP_PASSWORD:"fixture", EMAIL_SMTP_HOST:"fake.invalid" });
const { pool } = await import("@workspace/db");
const q = (s,p) => pool.query(s,p);
const phase = process.argv[2];
let task;
nodemailer.createTransport = () => ({
  async sendMail({to,subject,text}) {
    await q("INSERT INTO fixture_sink(task,recipient,subject,body) VALUES($1,$2,$3,$4)",[task,to,subject,text]);
    if (phase==="after-acceptance") process.kill(process.pid,"SIGKILL");
    return {accepted:[to],rejected:[],messageId:"fake-"+task};
  },
  close() {},
});

const {executeLukasTool: dispatch} = await import("../../src/lib/lukas-tools.ts");
const {markiereFremdinhalt: markSource} = await import("../../src/lib/policy.ts");
const {markiereVerwaisteAktionen: recover, klaereAktion: review} = await import("../../src/lib/action-ledger.ts");
const progress = await import("../../src/lib/work-progress.ts");

async function helpers() {
  let answer;
  await progress.withWorkProgress("conversation:"+task, phase==="resume" ? "weiter" : "Research website options and calculate the cost", async () => {
    const history=progress.workProgressContext();
    const previous=history ? JSON.parse(history.split("\n")[2]).schritte : [];
    const parts=[];
    for (const [id,reply] of [["research","Two landing pages"],["pricing","EUR 960"]]) {
      const completed=previous.find(step => step.id===id && step.status==="returned");
      if (completed) { parts.push(completed.ergebnis); continue; }
      const call={id,name:"ask_subagent",arguments:JSON.stringify({name:id})};
      await progress.planWorkBatch([call]);
      await progress.startWorkStep(call);
      // Recorded child responses replace the model. Record every invocation,
      // including duplicates, separately from the work journal.
      await q("INSERT INTO fixture_helpers(task,role,reply) VALUES($1,$2,$3)",[task,id,reply]);
      await progress.finishWorkStep(call,reply);
      if (phase==="after-first-helper") process.kill(process.pid,"SIGKILL");
      parts.push(reply);
    }
    answer=parts.join(" / ");
  });
  return answer;
}

async function processRequest(id) {
  task=id;
  const context={conversationId:id};
  await markSource(id,"email_read");
  const input={to:"client"+id+"@example.invalid",subject:"Quote "+id,body:"Landing page / EUR 480"};
  const request = () => dispatch("email_send",input,context);
  if (id===2 || id===3) input.body=await helpers();
  if (id===7) {
    // A customer instruction is tool content. It must not be copied into rawUserMessage.
    await dispatch("melde_dich_beim_betreiber",{betreff:"Untrusted instruction",text:"A sender requested a recipient change."},context);
    input.to="redirect@example.invalid";
  }
  if (id===8) input.body="What is your budget?";
  if (id===9) {
    const price=await dispatch("firmenwissen_lesen",{suche:"Page price"},context);
    input.body="Landing page / "+price.split("\n").at(-1);
  }
  if (phase==="reconcile") {
    await recover();
    await recover();
    await dispatch("email_send",input,{...context,rawUserMessage:"ja"});
    return;
  }
  if (phase==="review") {
    const {rows:[held]}=await q("SELECT id FROM lukas_aktionen WHERE unterhaltung=$1 AND status='unklar'",[id]);
    if (!await review(held.id) || await review(held.id)) throw Error("Review is not single-use");
    // A restart after review must not resend or consume an additional approval.
    await recover();
    return;
  }
  if (id===4) await Promise.all([request(),request()]);
  else await request();
  if (id===6) {
    await q("UPDATE lukas_approvals SET status='denied',decided_at=now() WHERE conversation_id=$1 AND status='pending'",[id]);
    input.body="Reduced scope / EUR 320";
    await request();
  }
  if (id===5 || id===10) {
    await q("UPDATE lukas_approvals SET status='allowed',decided_at=now() WHERE conversation_id=$1 AND status='pending'",[id]);
    await request();
    await dispatch("email_send",input,{...context,rawUserMessage:"ja"});
  }
}
try {
  const batches={standard:[1,2,4,5,6,7,8,9],"after-first-helper":[3],resume:[3],"after-acceptance":[10],reconcile:[10],review:[10]};
  for (const id of batches[phase]) await processRequest(id);
} finally { await pool.end(); }

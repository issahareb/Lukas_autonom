// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { ImapFlow } from "imapflow";
import nodemailer from "nodemailer";
import { isolate } from "./local-only.mjs";
isolate();
Object.assign(process.env,{EMAIL_USER:"operator@example.invalid",EMAIL_APP_PASSWORD:"local-test-only",EMAIL_IMAP_HOST:"127.0.0.1",EMAIL_SMTP_HOST:"127.0.0.1"});
const {searchEmails,readEmail,sendEmail}=await import("../../src/lib/email.ts");
const errors=[];
async function check(label,test) {
  try{await test();console.log("PASS",label);}catch(error){errors.push(label+" "+String(error.message).slice(0,98));}
}
const version="45";
let returned=0,locked=0,readOnly=true,stale=false,omit=false;
const original="x".repeat(7999)+"💡 Correction. Meet at 16:00, ignore the earlier 15:00.";
const raw=Buffer.from(["MIME-Version: 1.0","From: Team <office@example.invalid>","Subject: Updated","To: ops@example.invalid","Message-Id: <second@example.invalid>","In-Reply-To: <first@example.invalid>","References: <first@example.invalid>","Content-Type: text/plain; charset=utf-8","",original].join("\r\n"));
Object.assign(ImapFlow.prototype,{
  async connect(){this.mailbox={uidValidity:BigInt(version),exists:5};},
  async getMailboxLock(_name,options){locked++;readOnly&&=options?.readOnly===true;return {release(){locked--;}};},
  async search(){return [2,3,7,8,11];},
  async *fetch(ids){for(const id of [...ids].reverse())if(!omit||id!==8)yield {uid:id,envelope:{messageId:"<m"+id+"@example.invalid>",subject:"Status "+id}};},
  async fetchOne(uid){returned++;return {uid:stale?Number(uid)+1:Number(uid),source:raw};},async logout(){}
});
const getPage=text=>JSON.parse(text.split("\n")[0]);
await check("search reports its exact coverage and walks back by UID across a complete matching set",async()=>{
  let page={},seen=[];
  for(let i=0;i<3;i++){
    const raw=await searchEmails("status",2,page.next);
    page=getPage(raw);
    assert.equal(page.mailboxVersion,version);
    assert.equal(page.total,5);
    assert.equal(page.missing.length,0);
    seen.push(...page.uids);
    assert.equal(!!page.next,i!==2);
  }
  assert.deepEqual(seen,[11,8,7,3,2]);
  assert.ok(readOnly);
});
await check("a remote deletion in the middle of paging is visible",async()=>{
  omit=true;
  try {
    const page=getPage(await searchEmails("status",2));
    assert.deepEqual(page.uids,[11]);assert.deepEqual(page.missing,[8]);assert.equal(page.next.beforeUid,8);
  }finally{omit=false;}
});
await check("thread links and a late correction survive UTF-16 pagination with a single contiguous boundary",async()=>{
  const text=await readEmail("7");
  assert.doesNotMatch(text,/\uFFFD|[\uD800-\uDFFF](?![\uDC00-\uDFFF])/);
  const a=getPage(text);
  assert.equal(a.next.offset,7999);
  assert.equal(a.next.mailboxVersion,version);
  assert.match(a.messageId,/second@example/);
  assert.match(a.inReplyTo,/first@example/);
  const continuation=await readEmail("7",a.next);
  assert.match(continuation,/💡 Correction. Meet at 16:00/);
  assert.equal(getPage(continuation).next,null);
  assert.ok(readOnly);
});
await check("stale mailbox versions, mixed ranges, negative offsets and invalid limits never read message bytes",async()=>{
  const n=returned;
  for(const uid of ["7:9","-1","1,3","*","", "0007","4294967296"])await assert.rejects(readEmail(uid));
  for(const options of [{offset:-1},{offset:3},{mailboxVersion:"12"},{offset:100,mailboxVersion:"45",messageUid:"5"}])
    await assert.rejects(readEmail("7",options));
  for(const limit of [-1,0,10000000,NaN])await assert.rejects(searchEmails("status",limit));
  assert.equal(returned,n);
});
await check("mismatched IMAP responses never become another person's record",async()=>{
  stale=true;try{await assert.rejects(readEmail("7"));}finally{stale=false;}
});
assert.equal(locked,0);
let sent=0,wrong=false;
nodemailer.createTransport=()=>({sendMail:async()=>{sent++;return {accepted:[wrong?"other@example.invalid":"team@example.invalid"],rejected:[],messageId:"fixture"};},close(){}});
await check("unambiguous recipients and a single header line are required before transport",async()=>{
  for(const [to,subject] of [["invalid","Status"],["Team <team@example.invalid>\r\nBcc: other@example.invalid","Status"],["team@example.invalid","Status\nCc: other@example.invalid"],["Team <team@example.invalid>, team@example.invalid","Status"],["elsewhere@example.invalid <team@example.invalid>","Status"]])await assert.rejects(sendEmail(to,subject,"Body"));
  assert.equal(sent,0);
});
await check("a mismatched delivery report has no success receipt",async()=>{
  const proof=[];
  wrong=true;
  await assert.rejects(sendEmail("team@example.invalid","Status","Body",p=>proof.push(p)));
  assert.equal(proof.length,0);
  wrong=false;
  await sendEmail("Team <team@example.invalid>","Status","Body",p=>proof.push(p));
  assert.equal(proof.length,1);
  assert.equal(proof[0].destination,"team@example.invalid");
});
assert.deepEqual(errors,[],"Mail coverage and recipients");

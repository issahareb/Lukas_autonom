// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import {fileURLToPath} from "node:url";
import {withPostgres,runInFixture,privateUrl} from "./postgres.mjs";

import {fixtureReview} from "./reviewed-connector.mjs";
import {isolate} from "./local-only.mjs";

const mode = process.argv[2];
if (!mode) {
  await withPostgres(async (_db, url) => {
    for (const phase of ["worker","rotate"]) {
      const flags = {LUKAS_POLICY_REVISION: phase === "worker" ? "first" : "second"};
      console.log(runInFixture(url, ["--import","tsx",fileURLToPath(import.meta.url),phase],
        {flags}).trim().split("\n").at(-1));
    }
  });
} else {
  const local = privateUrl(process.env.DATABASE_URL);
  const revision = process.env.LUKAS_POLICY_REVISION;
  isolate();
  Object.assign(process.env,{DATABASE_URL:local.href,NODE_ENV:"production",LUKAS_POLICY_REVISION:revision});
  const {pool} = await import("@workspace/db");
  const {checkPolicy, markExternalContent} = await import("../../src/lib/policy.ts");
  const {executeLukasTool} = await import("../../src/lib/lukas-tools.ts");
  const q = (sql, args) => pool.query(sql, args);
  const rows = async () => (await q("SELECT * FROM lukas_approvals ORDER BY id")).rows;
  const grant = id => q("UPDATE lukas_approvals SET status='allowed' WHERE id=$1",[id]);
  const secret = "Bearer " + "synthetic".repeat(4);
  const mail = {to:"client@example.invalid",subject:"Quote",body:"Offer for EUR 480"};
  const request = () => checkPolicy("email_send",mail,1);
  const review = fixtureReview("test","report");
  const report = input => checkPolicy("mcp__test__report",input,1,undefined,undefined,undefined,review);
  try {
    if (mode === "rotate") {
      const old = await rows();
      const retired = old.find(r=>r.tool==="mcp__test__report" && r.status==="allowed");
      assert.ok(retired);
      const next = await report({text:"New job"});
      assert.ok(!next.allow && next.approvalId && next.approvalId!==retired.id);
      assert.equal((await rows()).find(r=>r.id===retired.id).verbleibend,2);
      const draft = old.find(r=>r.tool==="email_send" && r.status==="allowed" && r.conversation_id===1);
      const renewed = await request();
      assert.ok(!renewed.allow && renewed.approvalId && renewed.approvalId!==draft.id);
      console.log("PASS changed operator epoch invalidates one-off and multi-call grants on restart");
    } else {
      await q("INSERT INTO lukas_conversations(id,title) VALUES(1,'one'),(2,'two')");
      for (const name of ["not_installed", "constructor", "__proto__", "check_schedule", "mcp__missing__read", "mcp_call"]) {
        const result = await checkPolicy(name,{},1);
        assert.equal(result.allow,false);
        assert.equal(result.approvalId,undefined, "Unknown tools must never create a card");
      }
      assert.equal((await checkPolicy("query_memory",{query:"project"},1)).allow,true);
      assert.equal((await checkPolicy("create_subagent",{name:"assistant"},1)).allow,true);
      assert.equal((await checkPolicy("fetch_url",{url:"https://example.invalid/guide"},1)).allow,true);
      const blocked = [
        ["email_send",{...mail,body:secret}], ["send_sms",{text:secret}],
        ["ruf_an",{anlass:secret}], ["browser_do",{schritte:[{text:secret}]}],
        ["execute_command",{command:"echo " + secret}], ["web_search",{query:secret}],
        ["fetch_url",{url:"https://example.invalid/?q="+encodeURIComponent(secret)}],
        ["mcp_call",{server:"example",tool:"report",args:{notes:[secret]}}],
        ["mcp__test__report",{message:secret}],
      ];
      for (const [tool,input] of blocked) {
        const connector = tool === "mcp_call" ? fixtureReview("example","report")
          : tool.startsWith("mcp__") ? review : undefined;
        const result = await checkPolicy(tool,input,1,"yes",undefined,undefined,connector);
        assert.equal(result.allow,false);
        assert.equal(result.approvalId,undefined);
        assert.doesNotMatch(result.message,/synthetic/);
      }
      const output = await executeLukasTool("email_send",{...mail,body:secret},{conversationId:1});
      assert.doesNotMatch(output,/synthetic/);
      assert.equal((await rows()).length,0);
      assert.equal((await q("SELECT count(*)::int AS n FROM lukas_aktionen")).rows[0].n,0);
      const task = await report({text:"First job"});
      assert.ok(task.approvalId);
      await q("UPDATE lukas_approvals SET status='allowed',geltung='auftrag',verbleibend=3 WHERE id=$1",[task.approvalId]);
      assert.equal((await report({text:secret})).allow,false);
      assert.equal((await report({text:"Second job"})).allow,true);
      assert.equal((await rows())[0].verbleibend,2);
      const first = (await request()).approvalId;
      assert.ok(first);
      await grant(first);
      await q("UPDATE lukas_approvals SET policy_revision='retired' WHERE id=$1",[first]);
      const next = await request();
      assert.ok(!next.allow && next.approvalId && next.approvalId!==first);
      await grant(next.approvalId);
      assert.equal((await request()).allow,true);
      const financial = {...mail,body:"IBAN DE89 3704 0044 0532 0130 00"};
      const ask = () => checkPolicy("email_send",financial,2);
      const clean = (await ask()).approvalId;
      await grant(clean);
      await markExternalContent(2,"external_memory_recall");
      const fresh = await ask();
      assert.ok(!fresh.allow && fresh.approvalId && fresh.approvalId!==clean);
      assert.equal((await checkPolicy("email_send",financial,2,"ja")).allow,false);
      await grant(fresh.approvalId);
      assert.equal((await ask()).allow,true);
      assert.equal((await checkPolicy("query_memory",{query:"keywords"},2)).allow,true);
      await grant((await request()).approvalId);
      console.log("PASS dispatch guards, safe reads, redaction, policy changes and exact financial review");
    }
  } finally { await pool.end(); }
}

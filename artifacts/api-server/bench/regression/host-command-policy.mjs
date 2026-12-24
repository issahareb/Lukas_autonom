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
    const {checkPolicy, riskFor} = await import("../../src/lib/policy.ts");
    const {executeLukasTool, allLukasTools, mcpFindTool} = await import("../../src/lib/lukas-tools.ts");
    const {executeOnHost, executeCommand} = await import("../../src/lib/code-sandbox.ts");
    const command = "printf 'local-fixture'";
    const input = {command};
    // No remote connection is possible even if an old build ignores the switch.
    delete process.env.VPS_SSH_HOST;
    delete process.env.VPS_SSH_KEY;
    const denied = /LUKAS_DIRECT_SSH_COMMANDS/;
    const labels = async () => (await allLukasTools("SSH server sandbox", ["execute_on_host","execute_command"],
      {stabilKey:"synthetic-host"})).map(t => t.function?.name);
    const count = async () => Number((await q("SELECT count(*) AS n FROM lukas_approvals")).rows[0].n);
    const ctx = {conversationId:1, rawUserMessage:"yes", ownerDashboard:true};
    process.env.LUKAS_EXECUTION_BACKEND = "docker";
    process.env.LUKAS_HOST_APPROVAL = "true";
    await check("Legacy and explicit direct access show the tool before policy review", async () => {
      delete process.env.LUKAS_DIRECT_SSH_COMMANDS;
      assert.ok((await labels()).includes("execute_on_host"));
      process.env.LUKAS_DIRECT_SSH_COMMANDS = "true";
      assert.ok((await labels()).includes("execute_on_host"));
      assert.equal(riskFor("execute_on_host"), "R3");
    });
    process.env.LUKAS_DIRECT_SSH_COMMANDS = "false";
    await check("Disabled direct host access stays out of cached and discovered tool sets", async () => {
      assert.ok(!(await labels()).includes("execute_on_host"));
      assert.ok((await labels()).includes("execute_command"));
      assert.doesNotMatch(await mcpFindTool("execute_on_host"), /■ execute_on_host/);
      assert.equal((await checkPolicy("execute_command", input, 1)).allow,true);
      // The authorized Docker path still reaches its SSH configuration check.
      await assert.rejects(() => executeCommand(1,command),/VPS_SSH/);
    });
    for (const setting of ["false", "", "enabled"]) {
      process.env.LUKAS_DIRECT_SSH_COMMANDS = setting;
      await check("Direct SSH stays disabled for value " + JSON.stringify(setting), async () => {
        process.env.LUKAS_EXECUTION_BACKEND = "ssh";
        for (const tool of ["execute_on_host","execute_command"]) {
          assert.ok(!(await labels()).includes(tool));
          const n = await count();
          const blocked = await checkPolicy(tool,input,1,"yes");
          assert.equal(blocked.allow,false);
          assert.match(blocked.message,denied);
          assert.match(await executeLukasTool(tool,input,ctx),denied);
          assert.match(await executeLukasTool("mcp_call",{tool,args:input},ctx),denied);
          assert.equal(await count(),n);
        }
        await assert.rejects(() => executeOnHost(command),denied);
        await assert.rejects(() => executeCommand(1,command),denied);
      });
    }
    await check("Disabled SSH also blocks the host helper on the Docker backend", async () => {
      process.env.LUKAS_EXECUTION_BACKEND = "docker";
      process.env.LUKAS_DIRECT_SSH_COMMANDS = "false";
      process.env.LUKAS_HOST_APPROVAL = "false";
      await assert.rejects(() => executeOnHost(command),denied);
      assert.match(await executeLukasTool("execute_on_host",input,ctx),denied);
    });
    await check("Direct SSH authorization and one-use dashboard approval have separate effects", async () => {
      process.env.LUKAS_EXECUTION_BACKEND = "ssh";
      process.env.LUKAS_DIRECT_SSH_COMMANDS = "true";
      process.env.LUKAS_HOST_APPROVAL = "yes"; // malformed, use the stricter tier
      const first = await checkPolicy("execute_on_host",input,1);
      assert.equal(first.allow,false);
      assert.ok(first.approvalId);
      assert.equal((await checkPolicy("execute_on_host",input,1,"Ja, mach")).allow,false);
      await q("UPDATE lukas_approvals SET status='allowed', decided_at=now() WHERE id=$1", [first.approvalId]);
      process.env.LUKAS_DIRECT_SSH_COMMANDS = "false";
      assert.match((await checkPolicy("execute_on_host",input,1)).message,denied);
      process.env.LUKAS_DIRECT_SSH_COMMANDS = "true";
      assert.equal((await checkPolicy("execute_on_host",input,1)).allow,true);
      assert.equal((await checkPolicy("execute_on_host",input,1)).allow,false);
    });
    const {checkRailway} = await import("./railway-command.mjs");
    await checkRailway({ check, q, labels, executeCommand, executeOnHost, checkPolicy, riskFor });
  } finally {await pool.end();}
  assert.deepEqual(failures, [], "Host command authorization");
}

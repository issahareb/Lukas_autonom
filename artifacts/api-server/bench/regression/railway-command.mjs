// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Runs only inside the private, offline database fixture in host-command-policy.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function checkRailway({ check, q, labels, executeCommand, executeOnHost, checkPolicy, riskFor }) {
  Object.assign(process.env, {
    LUKAS_EXECUTION_BACKEND: "railway", LUKAS_DIRECT_SSH_COMMANDS: "true",
    LUKAS_HOST_EXECUTOR_ENABLED: "true",
  });
  const { commandScope, runRailwayCommand } = await import("../../src/lib/railway-command.ts");
  const { sshExec, resetSandbox, cleanupIdleSandboxes } = await import("../../src/lib/code-sandbox.ts");
  const { setEmergencyStopState } = await import("../../src/lib/emergency-stop-state.ts");
  const command = "printf 'synthetic'";
  await check("Railway denies host access, reset, SSH and unconfigured compute even with legacy switches", async () => {
    assert.equal(commandScope(), null);
    await assert.rejects(() => executeCommand(1,command), /separate project/);
    await assert.rejects(() => executeOnHost(command), /disabled/);
    await assert.rejects(() => sshExec(command,1000), /disabled/);
    assert.match(await resetSandbox(1), /fresh/);
    await cleanupIdleSandboxes();
    assert.ok(!(await labels()).includes("execute_on_host"));
    assert.equal(riskFor("execute_command"), "R2");
    const result = await checkPolicy("execute_command", {command:"printf railway"}, 1);
    assert.equal(result.allow, false);
    assert.ok(result.approvalId);
  });
  const projectId = randomUUID(), environmentId = randomUUID(), token = randomUUID();
  Object.assign(process.env, {
    LUKAS_COMMAND_PROJECT_ID:projectId, LUKAS_COMMAND_ENVIRONMENT_ID:environmentId,
    LUKAS_COMMAND_PROJECT_TOKEN:token, LUKAS_COMMAND_DAILY_MICROUSD:"120000",
  });
  await check("Reject production, Studio, missing and malformed settings", async () => {
    assert.equal(commandScope()?.environmentId,environmentId);
    for (const bad of [{RAILWAY_PROJECT_ID:projectId}, {RAILWAY_ENVIRONMENT_ID:environmentId},
        {LUKAS_LAB_PROJECT_ID:projectId}, {LUKAS_LAB_ENVIRONMENT_ID:environmentId},
        {LUKAS_LAB_PROJECT_TOKEN:token},{RAILWAY_API_TOKEN:token}, {LUKAS_COMMAND_PROJECT_TOKEN:""},
        ...["0","59999","-1","1e8","60000.5",""].map(v=>({ LUKAS_COMMAND_DAILY_MICROUSD:v }))]) {
      assert.equal(commandScope({...process.env,...bad}),null);
    }
  });
  let creates = 0, destroys = 0;
  const provider = {
    preflight:async () => {},
    create:async () => {
      creates++;
      return {id:"test-guest",run:async () => ({stdout:"ok",stderr:"",code:0})};
    },
    destroy:async id => { assert.equal(id,"test-guest"); destroys++; },
  };
  const run = (changes = {}, signal) => runRailwayCommand(command, 60, signal, () => ({...provider,...changes}));
  const state = async () => (await q("SELECT * FROM lukas_railway_commands")).rows[0];
  await check("Preflight, abort and emergency stop cannot provision a VM or leak provider exceptions", async () => {
    await assert.rejects(run({preflight:async()=>{throw Error(token);}}),e=>!e.message.includes(token));
    await assert.rejects(run({}, AbortSignal.abort()));
    setEmergencyStopState(true);
    try { await assert.rejects(run()); } finally { setEmergencyStopState(false); }
    assert.equal(creates,0);
  });
  await check("Atomic admission and cleanup across concurrent commands, cancellation and UTC rollover", async () => {
    let entered, finish;
    const pending = new Promise(resolve=>{ entered=resolve; });
    const pause = new Promise(resolve=>{ finish=resolve; });
    const controller = new AbortController();
    const first = run({create:async()=>{
      const guest = await provider.create();
      return {...guest,run:async (script,timeout,signal) => {
        entered(); await pause; signal.throwIfAborted();
      }};
    }}, controller.signal);
    await Promise.race([pending, first]);
    try {
      assert.equal((await state()).sandbox_id, "test-guest");
      await assert.rejects(run(), /budget/);
      assert.equal(creates,1);
    } finally { controller.abort(); finish(); }
    await assert.rejects(first, /interrupted/);
    assert.equal(destroys,1);
    assert.equal((await run()).stdout,"ok");
    await assert.rejects(run(), /budget/);
    assert.equal(creates,2);
    assert.equal(destroys,2);
    await q("UPDATE lukas_railway_commands SET day=day-1");
    assert.equal((await run()).code,0);
    assert.equal(Number((await state()).reserved),60000);
  });
  await check("Unknown create or delete blocks further provisioning even on a new UTC day", async () => {
    await assert.rejects(run({create:async()=>{throw Error(token);}}), /creation unconfirmed/);
    await q("UPDATE lukas_railway_commands SET day=day-1");
    await assert.rejects(run(),/budget/);
    assert.ok((await state()).operation);
    await q("UPDATE lukas_railway_commands SET operation=NULL");
    await assert.rejects(run({destroy:async()=>{throw Error(token);}}),/cleanup unconfirmed/);
    assert.equal((await state()).sandbox_id,"test-guest");
    await assert.rejects(run(),/budget/);
    assert.equal(creates,4);
  });
}

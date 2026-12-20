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
    const {randomBytes} = await import("node:crypto");
    process.env.ENTERPRISE_PLUGIN_KEY=randomBytes(32).toString("hex");
    const {workspace,schema}=await import("../../../../services/enterprise/workspace.mjs");
    const {pluginStore}=await import("../../../../services/enterprise/plugins.mjs");
    await q(`CREATE TABLE enterprise_policy (id integer PRIMARY KEY, version bigint NOT NULL);
      INSERT INTO enterprise_policy VALUES(1,1);
      CREATE TABLE enterprise_users (id text PRIMARY KEY, active boolean, role text,
        agents text[], expires_at timestamptz NOT NULL DEFAULT 'infinity');
      INSERT INTO enterprise_users(id,active,role,agents) VALUES
        ('s1',true,'employee','{project}'),('s2',true,'employee','{project}');
      CREATE TABLE enterprise_history(id bigserial PRIMARY KEY,user_id text,agent text,channel text);
      ${schema}`);
    const user={id:"s1",agents:["project"],role:"employee",active:true};
    const store=pluginStore(q);
    let atRequest,atCommit,requests;
    const reset=async()=>{
      await q("TRUNCATE enterprise_plugins");
      await q("UPDATE enterprise_users SET agents='{project}',active=true,expires_at='infinity'");
      requests=[];
      atRequest=atCommit=undefined;
    };
    globalThis.fetch=async (target,init)=>{
      const url=new URL(target);
      assert.equal(init.redirect,"error");
      assert.equal(url.origin,"https://api.clickup.com");
      requests.push(url.pathname);
      if (atRequest) {const f=atRequest;atRequest=null;await f();}
      return Response.json({tasks:[]});
    };
    const handler=workspace({
      q,plugins:store,body:async req=>JSON.stringify(req),audit:async()=>{},
      json:(_res,status)=>status,transaction:async fn=>{
        if(atCommit){const f=atCommit;atCommit=null;await f();}
        const c=await pool.connect();
        try {await c.query("BEGIN");await fn(c);await c.query("COMMIT");}
        catch(error){await c.query("ROLLBACK");throw error;}
        finally {c.release();}
      },
    });
    const run=(action="connect",params={})=>handler.handle("/api/plugin",
      {kind:"project",action,ids:"11,12",secret:"fixture",...params},null,user);
    const saved=async()=>Number((await q("SELECT count(*) n FROM enterprise_plugins")).rows[0].n);
    await check("enrollment verifies both lists and keeps credentials private per employee",async()=>{
      await reset();
      assert.equal(await run(),200);
      assert.equal(requests.length,2);
      assert.equal(await saved(),1);
      assert.equal((await store.config("s1","project")).ENTERPRISE_CLICKUP_TOKEN,"fixture");
      assert.deepEqual(await store.config("s2","project"),{});
      assert.equal(await run("test"),200);
      assert.equal(requests.length,4);
      assert.equal(await run("disconnect"),200);
      assert.equal(await saved(),0);
    });
    await check("grant expiry since opening the page blocks all outgoing verifications",async()=>{
      await reset();
      await q("UPDATE enterprise_users SET expires_at=now()-interval '1 second' WHERE id='s1'");
      assert.notEqual(await run(),200);
      assert.deepEqual(requests,[]);
      assert.equal(await saved(),0);
    });
    await check("a role change aborts verification before a second list or credential save",async()=>{
      await reset();
      atRequest=()=>q("UPDATE enterprise_users SET agents='{}' WHERE id='s1'");
      assert.notEqual(await run(),200);
      assert.equal(requests.length,1);
      assert.equal(await saved(),0);
    });
    await check("a policy change before commit blocks a stale credential save",async()=>{
      await reset();
      atCommit=()=>q("UPDATE enterprise_policy SET version=version+1");
      assert.notEqual(await run(),200);
      assert.equal(requests.length,2);
      assert.equal(await saved(),0);
    });
    await check("a concurrent disconnect supersedes the pending connection check",async()=>{
      await reset();
      assert.equal(await run(),200);
      atRequest=async()=>assert.equal(await run("disconnect"),200);
      assert.notEqual(await run("test"),200);
      assert.equal(requests.length,3);
      assert.equal(await saved(),0);
    });
    await check("competing connections cannot overwrite the first verified credential",async()=>{
      await reset();
      atCommit=async()=>assert.equal(await run("connect",{secret:"latest"}),200);
      assert.notEqual(await run("connect",{secret:"stale"}),200);
      assert.equal((await store.config("s1","project")).ENTERPRISE_CLICKUP_TOKEN,"latest");
    });
  } finally {await pool.end();}
  assert.deepEqual(failures, [], "Connector registration on PostgreSQL");
}

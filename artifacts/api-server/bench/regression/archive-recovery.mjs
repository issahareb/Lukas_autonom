// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Use local disposable PostgreSQL databases, an actual server boot and
// serialized fixture effects. All provider, login and plugin secrets are fake.
import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import pg from "pg";
import {verifySecurityEvents} from "../../../../lib/db/verify-security-events.mjs";
import { privateUrl, withPostgres } from "./postgres.mjs";
import { createActions } from "../../../../services/enterprise/actions.mjs";
import {
  createActionLease, mitAktionsbuch, aktionsFingerabdruck,
} from "../../../../services/enterprise/dist/enterprise-runtime.mjs";

const core={createActionLease,mitAktionsbuch,aktionsFingerabdruck};
const random = () => randomBytes(32).toString("hex");
const digest = value => createHash("sha256").update(value).digest("hex");
const origin = privateUrl(process.env.ADMIN_DATABASE_URL,true);
const admin = privateUrl(process.env.RECOVERY_ADMIN_URL ?? origin.href,true);
// Two ports (or two proxies) can still lead to the same database cluster.
async function identity(client) {
  return (await client.query("SELECT system_identifier::text AS id FROM pg_control_system()")).rows[0].id;
}
const stage = process.env.LUKAS_FIXTURE_STAGE;
assert([undefined,"produce","verify"].includes(stage));
const bundle = process.env.LUKAS_FIXTURE_PATH;
let sourceId, personal, separate = false;
const expanded = process.argv.includes("--expanded");
const dir = await mkdtemp(join(tmpdir(),"lukas-loss-"));
const env = {
  PATH:process.env.PATH, TMPDIR:tmpdir(), LANG:"C.UTF-8", TZ:"UTC",
  ENTERPRISE_ISOLATED_DB:"true", ENTERPRISE_BACKUP_DIR:dir, ENTERPRISE_BACKUP_KEY:random(),
  ENTERPRISE_PLUGIN_KEY:random(),
  ...(process.env.ENTERPRISE_PG_BIN ? {ENTERPRISE_PG_BIN:process.env.ENTERPRISE_PG_BIN}:{}),
};
const entry = name => fileURLToPath(new URL("../../../../services/enterprise/"+name,import.meta.url));
const owner = random();

function cli(args, url, overrides={}, success=true) {
  const child=spawnSync(process.execPath,[entry("backup.mjs"),...args],{
    env:{...env,DATABASE_URL:url,...overrides}, encoding:"utf8",timeout:50_000,
  });
  assert.ifError(child.error);
  assert.equal(child.signal,null);
  if (!success) {
    assert.notEqual(child.status,0,"Unexpected recovery authorization");
    return;
  }
  if (child.status) {
    const message = (child.stderr.match(/^Error: [^\n]*/m)?.[0] ?? "No diagnostic").replace(/postgres(?:ql)?:\/\/\S+/gi,"[local]");
    throw Error(args[0]+" failed during isolated recovery. "+message);
  }
  return child.stdout.trim();
}

async function start(url,held=false) {
  const probe=createServer();
  probe.listen(0,"127.0.0.1");
  await once(probe,"listening");
  const port=probe.address().port;
  const closed=once(probe,"close");
  probe.close();
  await closed;
  const child=spawn(process.execPath,[entry("server.mjs")],{
    env:{
      PATH:env.PATH,TMPDIR:tmpdir(),NODE_ENV:"production",PORT:String(port),
      ENTERPRISE_BOOTSTRAP_TOKEN:owner,ENTERPRISE_PLUGIN_KEY:env.ENTERPRISE_PLUGIN_KEY,
      DATABASE_URL:url,ENTERPRISE_ISOLATED_DB:"true",ENTERPRISE_MODE:"standard",
      ENTERPRISE_BIND_HOST:"127.0.0.1",ENTERPRISE_ALLOWED_MODELS:"local:fixture",
      LUKAS_LOCAL_BASE_URL:"http://127.0.0.1:1/v1",
      NODE_OPTIONS:"--import="+new URL("./workspace-loopback.mjs",import.meta.url).href,
    },stdio:["ignore","ignore","pipe"],
  });
  let message="";
  child.stderr.on("data",chunk=>{message=(message+chunk).slice(-2000);});
  const exit=once(child,"exit");
  try {
    for(let i=0;i<200;i++){
      if(child.exitCode!==null||child.signalCode!==null){
        assert(held && child.exitCode!==0 && message.includes("Recovery copy is offline"),
               "Unexpected startup failure or missing recovery gate");
        return;
      }
      try {
        const response=await fetch("http://127.0.0.1:"+port+"/health",{signal:AbortSignal.timeout(1000)});
        if (response.ok) {
          assert(!held,"The server opened a restored copy before review");
          return;
        }
      } catch(error) {if(error.name!=="TypeError") throw error;}
      await delay(75);
    }
    throw Error("Enterprise startup timed out");
  } finally {
    if(child.exitCode===null && child.signalCode===null) child.kill("SIGTERM");
    const stop=setTimeout(()=>child.kill("SIGKILL"),3000);
    try {await exit;} finally {clearTimeout(stop);}
  }
}

// Exclude only the backup's own catalog and the post-restore quarantine.
// Compare every business record, including per-person grants and action receipts.
async function inventory(db) {
  await db.query("SET TIME ZONE 'UTC'");
  const {rows}=await db.query(`SELECT tablename FROM pg_tables
     WHERE schemaname='public' AND tablename NOT IN ('enterprise_snapshots','enterprise_recovery_hold')
     ORDER BY tablename COLLATE "C"`);
  const tables={};
  for(const {tablename} of rows) {
    assert.match(tablename,/^[a-z_][a-z0-9_]*$/);
    const contents=(await db.query(`SELECT to_jsonb(t)::text AS row FROM public."${tablename}" t
       ORDER BY to_jsonb(t)::text COLLATE "C"`)).rows;
    tables[tablename]={n:contents.length,sum:digest(JSON.stringify(contents))};
  }
  const sequences={};
  for (const {sequencename} of (await db.query(
    "SELECT sequencename FROM pg_sequences WHERE schemaname='public' ORDER BY sequencename",
  )).rows) {
    assert.match(sequencename,/^[a-z_][a-z0-9_]*$/);
    sequences[sequencename]=(await db.query(
      'SELECT last_value, is_called FROM public."'+sequencename+'"',
    )).rows[0];
  }
  return {tables,sequences};
}

// A second fixture covers the Personal schema, including the safety state.
// No model provider, scheduler or production application starts on the copy.
function pgTool(tool,url,args,input) {
  const u=new URL(url);
  const result=spawnSync(tool,args,{input,timeout:60000,maxBuffer:16*1024*1024,
    env:{PATH:env.PATH,PGHOST:u.hostname,PGPORT:u.port,PGUSER:decodeURIComponent(u.username),
      PGPASSWORD:decodeURIComponent(u.password),PGDATABASE:u.pathname.slice(1)}});
  assert.ifError(result.error);
  assert.equal(result.status,0,tool+" failed on synthetic database");
  return result.stdout;
}

async function personalBackup() {
  return withPostgres(async (db,url)=>{
    await db.query(`
      INSERT INTO lukas_notstopp(aktiv,grund) VALUES(true,'fixture')
        ON CONFLICT(id) DO UPDATE SET aktiv=true,grund='fixture';
      INSERT INTO lukas_work_budget(monthly_microusd) VALUES(0);
      INSERT INTO lukas_source_marks(scope,last_read) VALUES('unattributed',now());
      INSERT INTO lukas_versand(art,fingerabdruck,erledigt) VALUES('email','fixture',false);
      INSERT INTO lukas_aktionen(werkzeug,fingerabdruck,status) VALUES('email_send','fixture','unklar');
      INSERT INTO lukas_approvals(tool,risk_tier,arguments_hash,arguments_preview,status,expires_at)
        VALUES('email_send','R2','fixture','{}','used',now()+interval '10 minutes');
    `);
    const checkpoint=await verifySecurityEvents(db);
    assert.equal(checkpoint.position,"2");
    // Sent as a separate job output. Never use a checkpoint from the dump.
    console.log("AUDIT_CHECKPOINT="+checkpoint.position+":"+checkpoint.digest);
    const expected=await inventory(db);
    const dump=pgTool("pg_dump",url,["-Fc","--no-owner","--no-privileges"]);
    await db.query("UPDATE lukas_notstopp SET aktiv=false");
    return {expected,dump:dump.toString("base64")};
  });
}

async function personalRestore(data) {
  const anchor=process.env.LUKAS_FIXTURE_ANCHOR;
  assert.match(anchor??"",/^[1-9][0-9]{0,18}:[a-f0-9]{64}$/,"Missing audit checkpoint");
  const [position,digest]=anchor.split(":");
  const checkpoint={version:1,position,digest};
  await withPostgres(async (db,url)=>{
    pgTool("pg_restore",url,["--exit-on-error","--single-transaction","--no-owner","--no-privileges",
      "--dbname",new URL(url).pathname.slice(1)],Buffer.from(data.dump,"base64"));
    assert.deepEqual(await verifySecurityEvents(db,checkpoint),checkpoint);
    await assert.rejects(verifySecurityEvents(db,{...checkpoint,digest:"0".repeat(64)}),/Checkpoint mismatch/);
    await db.query("BEGIN READ ONLY");
    try {
      assert.deepEqual(await inventory(db),data.expected);
      const {rows:[state]}=await db.query(`SELECT
        (SELECT aktiv FROM lukas_notstopp WHERE id=1) AS stopped,
        (SELECT monthly_microusd::int FROM lukas_work_budget WHERE id=1) AS budget,
        (SELECT status FROM lukas_approvals WHERE arguments_hash='fixture') AS approval,
        (SELECT erledigt FROM lukas_versand WHERE fingerabdruck='fixture') AS delivered,
        (SELECT status FROM lukas_aktionen WHERE fingerabdruck='fixture') AS action,
        EXISTS(SELECT 1 FROM lukas_source_marks WHERE scope='unattributed') AS protected`);
      assert.deepEqual(state,{stopped:true,budget:0,approval:"used",delivered:false,action:"unklar",protected:true});
      assert.equal(data.expected.tables.lukas_security_events.n,Number(position));
    } finally {await db.query("ROLLBACK");}
    // Corrupt only the disposable local fixture, after all read-only checks.
    await db.query("DELETE FROM lukas_security_events WHERE position=$1",[position]);
    await assert.rejects(verifySecurityEvents(db,checkpoint),/Missing checkpoint/);
    console.log("PASS Personal recovery",Object.keys(data.expected.tables).length,"tables, six safety checks, separate checkpoint, mismatch and truncation detected");
  },{migrate:false});
}

let outbound=0;
async function populate(db,url) {
  await start(url);
  const employees=[
    ["m1","one",true,["project","knowledge"]],
    ["m2","two",false,["project"]],
    ["m3","three",true,["mail"]],
  ];
  for (const [id,name,active,agents] of employees)
    await db.query(`INSERT INTO enterprise_users(id,name,role,token_hash,active,agents,expires_at)
      VALUES($1,$2,'employee',$3,$4,$5,now()+interval '1 day')`,[id,name,random(),active,agents]);
  await db.query(`
    INSERT INTO enterprise_docs(id,title,source,roles,user_ids) VALUES
      ('memo','Member-only memo','company-one','{}','{m1}'),
      ('finance','Restricted report','company-two','{owner}','{}');
    INSERT INTO enterprise_chunks(doc_id,body) VALUES ('memo','fixture marker'), ('finance','internal');
    INSERT INTO enterprise_history(user_id,agent,channel,role,body,refs,peers)
      VALUES ('m1','knowledge','web','assistant','A reference','{memo}','{knowledge}');
    INSERT INTO enterprise_events(user_id,agent,event) VALUES ('m1','knowledge','source_read');
    INSERT INTO enterprise_flow_jobs(id,user_id,version,members,task,state)
      VALUES (gen_random_uuid(),'m1',1,'{project}','Awaiting a worker','pending'),
        (gen_random_uuid(),'owner',1,'{knowledge}','Interrupted','busy');
    INSERT INTO enterprise_sessions(digest,user_id,expires) VALUES ('oldsession','m1',now()+interval '1 hour');
  `);
  if (expanded) {
    await db.query(`
      INSERT INTO enterprise_docs(id,title,source,roles,user_ids)
        SELECT 'd-'||i,'Policy '||i,'local-'||i,'{}',ARRAY[CASE WHEN i%2=0 THEN 'm1' ELSE 'm3' END]
        FROM generate_series(1,1000) i;
      INSERT INTO enterprise_chunks(doc_id,body)
        SELECT 'd-'||(1+i%1000),repeat('Synthetic fixture '||i||' ✓ ',48)
        FROM generate_series(1,4000) i;
      INSERT INTO enterprise_events(user_id,agent,event)
        SELECT 'm1','knowledge','internal-'||i FROM generate_series(1,5000) i;
      INSERT INTO enterprise_history(user_id,agent,channel,role,body,refs,peers)
        SELECT 'm1','knowledge','web','assistant',repeat('Internal reference '||i||' ',10),
               ARRAY['d-'||(2*(1+i%500))],'{knowledge}'
        FROM generate_series(1,10000) i;
    `);
  }
  const pool = new pg.Pool({connectionString:url,max:5});
  const config={ENTERPRISE_CLICKUP_TOKEN:"fixture",ENTERPRISE_CLICKUP_LIST_IDS:"11"};
  const user={id:"m1",role:"employee"};
  try {
    const actions=createActions({core,q:(s,v)=>pool.query(s,v),connect:()=>pool.connect(),
      fetcher:async()=>{
        outbound++;
        if(outbound===2) throw Error("Synthetic lost acknowledgement");
        return Response.json({id:"done1"});
      }});
    const add=name=>actions.propose(user,"project","clickup_task",{name,list_id:"11"},config);
    const grant={allowed:()=>true,config:async()=>config,authorize:async()=>true};
    const sent=await add("Applied");
    assert.equal((await actions.decide(user,sent.id,true,grant)).result.status,"erfolgreich");
    const unknown=await add("No response");
    assert.equal((await actions.decide(user,unknown.id,true,grant)).result.status,"unklar");
    await add("Waiting for approval");
    const open=await add("In flight");
    await db.query(`UPDATE enterprise_actions SET status='reserviert',decided_by='m1',decided_at=now(),
       dispatch_phase='handed_off',process='previous',attempt_id=gen_random_uuid() WHERE id=$1`,[open.id]);
  } finally {await pool.end();}
  assert.equal(outbound,2);
}

const ms=()=>Math.round(performance.now());
const t0=ms();
let snapshot,reference,sourceName,archiveSha,sourceTime,lostTime,recoveredAt,dbName;
try {
  if(stage==="verify") {
    const bytes=await readFile(bundle);
    assert.equal(digest(bytes),process.env.LUKAS_FIXTURE_DIGEST,"Synthetic fixture digest mismatch");
    const data=JSON.parse(bytes);
    ({snapshot,reference,sourceName,archiveSha,sourceId,personal}=data);
    assert.match(snapshot,/^[a-f0-9-]{36}$/);
    assert.match(sourceId,/^[0-9]+$/);
    assert.equal(data.expanded,expanded);
    assert.equal(reference.tables.enterprise_history.n,expanded?10001:1);
    env.ENTERPRISE_BACKUP_KEY=data.testKey;
    await writeFile(join(dir,snapshot+".lukas"),Buffer.from(data.ciphertext,"base64"),{flag:"wx",mode:0o600});
  } else {
    await withPostgres(async(db,url)=>{
      sourceId=await identity(db);
      sourceName=new URL(url).pathname.slice(1);
      await populate(db,url);
      reference=await inventory(db);
      assert.equal(reference.tables.enterprise_actions.n,4);
      assert.equal(reference.tables.enterprise_flow_jobs.n,2);
      assert.equal(reference.tables.enterprise_docs.n,expanded?1002:2);
      assert.equal(reference.tables.enterprise_history.n,expanded?10001:1);
      assert.equal(reference.tables.enterprise_chunks.n,expanded?4002:2);
      assert.equal(reference.tables.enterprise_events.n,expanded?5001:1);
      assert.ok(Object.keys(reference.sequences).length>0);
      assert.equal(reference.tables.enterprise_users.n,4);
      sourceTime=ms();
      snapshot=cli(["create"],url);
      assert.match(snapshot,/^[0-9a-f-]{36}$/);
      const encrypted=await readFile(join(dir,snapshot+".lukas"));
      archiveSha=digest(encrypted);
      assert(!encrypted.includes("fixture marker"));
      assert.equal(archiveSha,(await db.query("SELECT digest FROM enterprise_snapshots WHERE id=$1",[snapshot])).rows[0].digest);
      await db.query("INSERT INTO enterprise_events(event) VALUES('post-snapshot')");
      lostTime=ms();
    },{migrate:false});
    // The disposable origin has been dropped. There is no live catalog to ask.
    const sourceProof=new pg.Client({connectionString:origin.href});
    await sourceProof.connect();
    try {
      assert.equal((await sourceProof.query("SELECT datname FROM pg_database WHERE datname=$1",[sourceName])).rowCount,0);
    } finally {await sourceProof.end();}

    if(stage==="produce") {
      // Only data built by populate() above. No real backup or operator key is accepted.
      const bytes=JSON.stringify({snapshot,reference,sourceName,archiveSha,sourceId,expanded,personal:await personalBackup(),
        testKey:env.ENTERPRISE_BACKUP_KEY,ciphertext:await readFile(join(dir,snapshot+".lukas"),"base64")});
      await writeFile(bundle,bytes,{flag:"wx",mode:0o600});
      console.log("FIXTURE_SHA256="+digest(bytes));
    }
  }
  if(stage!=="produce") await verify();
} finally {
  await rm(dir,{recursive:true,force:true});
}

async function verify() {
  const command=["recover-offline",snapshot];
  const options={ENTERPRISE_RECOVERY_SOURCE:sourceName,ENTERPRISE_RECOVERY_SHA256:archiveSha};
  const cluster=new pg.Client({connectionString:admin.href});
  await cluster.connect();
  try {
    separate=sourceId!==await identity(cluster);
    if(stage==="verify" || process.argv.includes("--require-distinct"))
      assert(separate,"Expected a fresh PostgreSQL cluster");
    if(stage==="verify") await personalRestore(personal);
    const list=async()=> (await cluster.query(
      "SELECT datname FROM pg_database WHERE datname ~ '^lukas_recovery_[a-f0-9]{24}$' ORDER BY datname",
    )).rows.map(r=>r.datname);
    const existing=await list();
    for(const override of [{ENTERPRISE_RECOVERY_SOURCE:""},{ENTERPRISE_RECOVERY_SOURCE:"other"},
        {ENTERPRISE_RECOVERY_SHA256:random()},{ENTERPRISE_RECOVERY_SHA256:""},
        {ENTERPRISE_BACKUP_KEY:random()}])
      cli(command,admin.href,{...options,...override},false);
    assert.deepEqual(await list(),existing);
    const result=JSON.parse(cli(command,admin.href,options));
    assert.match(result.database,/^lukas_recovery_[a-f0-9]{24}$/);
    assert(!existing.includes(result.database));
    dbName=result.database;
    assert.equal(result.status,"REVIEW_ONLY");
    assert.equal(result.snapshot,snapshot);
    const dest=new URL(admin);
    dest.pathname="/"+dbName;
    const db=new pg.Client({connectionString:dest.href});
    await db.connect();
    try {
      assert.equal((await db.query("SHOW transaction_read_only")).rows[0].transaction_read_only,"on");
      await assert.rejects(db.query("UPDATE enterprise_flow_jobs SET state='busy'"),{code:"25006"});
      assert.deepEqual(await inventory(db),reference,"Restored business rows do not match");
      assert.equal((await db.query("SELECT count(*)::int AS n FROM enterprise_events WHERE event='post-snapshot'")).rows[0].n,0);
      assert.equal((await db.query("SELECT receipt->>'reference' AS id FROM enterprise_actions WHERE status='erfolgreich'")).rows[0].id,"done1");
      assert.deepEqual((await db.query("SELECT id FROM enterprise_users WHERE active AND 'knowledge'=ANY(agents) ORDER BY id")).rows.map(r=>r.id),["m1","owner"]);
      recoveredAt=ms();
      for(let i=0;i<2;++i) await start(dest.href,true);
      assert.deepEqual(await inventory(db),reference,"Restart changed quarantined data");
      assert.equal(outbound,stage==="verify"?0:2);
    } finally {await db.end();}
  } finally {
    try {
      if(dbName) await cluster.query("DROP DATABASE "+dbName+" WITH (FORCE)");
    } finally {await cluster.end();}
  }
  if(!stage) assert(recoveredAt-lostTime<3600_000 && lostTime-sourceTime<900_000);
  console.log("PASS", JSON.stringify({
    tool:"enterprise-recovery", distinctCluster:separate,
    restoredTables:Object.keys(reference.tables).length, sequences:Object.keys(reference.sequences).length,
    restoredRows:Object.values(reference.tables).reduce((n,t)=>n+t.n,0),
    verifiedActions:4, quarantinedFlows:2, blockedBoots:2, automaticResends:0,
    postSnapshotRowsMissing:1, ...(stage ? {verifyMs:recoveredAt-t0} :
      {snapshotToLossMs:lostTime-sourceTime,lossToVerifiedCopyMs:recoveredAt-lostTime}),
    totalFixtureMs:ms()-t0,
  }));
}

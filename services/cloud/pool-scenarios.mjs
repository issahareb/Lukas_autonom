// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { bundle, service } from "./build.mjs";

// A mutation changes one in-memory source before bundling. Missing or ambiguous
// edits and build/DB errors are infrastructure failures, never counted as kills.
export async function subject(mutation, exercise) {
  const temp=mkdtempSync(path.join(service,".pool-case-"));
  let hits=0;
  try {
    const outfile=path.join(temp,"subject.mjs");
    const plugins=mutation?[{name:"one-mutant",setup(build){
      build.onLoad({filter:/\.ts$/},({path:file})=>{
        if(file!==path.join(service,"src",mutation[0]+".ts")) return;
        const text=readFileSync(file,"utf8");
        if(text.split(mutation[1]).length!==2) throw Error("Mutation anchor must be unique");
        hits++;
        return {contents:text.replace(mutation[1],()=>mutation[2]),loader:"ts"};
      });
    }}]:[];
    await bundle({outfile,outExtension:undefined,plugins,external:["pg","pg-native"],
      stdin:{resolveDir:service,loader:"ts",contents:
        ["db","plans","portfolio","pool-policy","settlement","pool-reconciliation","pool-meter"]
          .map(file=>'export * from "./src/'+file+'";').join("\n") +
            '\nexport {operatorComputers,computerCap} from "./src/computer-budget";' }});
    if(mutation && hits!==1) throw Error("Source mutation not applied");
    const m=await import(pathToFileURL(outfile).href);
    return await exercise(m);
  }finally{ rmSync(temp,{recursive:true,force:true}); }
}

export function numeric(m){
  for(const n of [1,10,100,1000,10000]){
    const policy=m.limits(n,0,1,0,0);
    assert.equal(policy.target,8000000*n);
    assert.equal(policy.ceiling,7200000*n);
    assert.equal(policy.protectedShare,5400000);
    assert.equal(m.limits(n,0,1,0,policy.ceiling+1).remaining,0);
    assert.equal(m.limits(n,n,1,0,0).remaining,0);
    if(n>1){
      assert.equal(m.limits(n,n/10,1,400000*n,0).ceiling,6800000*n);
      assert.equal(m.limits(n,n/5,1,0,7200000*n).remaining,0);
      assert.equal(m.fairRoom(policy,n,0,0,0,true).room,7200000);
      assert.equal(m.fairRoom(policy,n,.9,0,5400000*(n-1),true).extra,3600000);
      assert.equal(m.fairRoom(policy,n,1,0,0,false).extra,0);
    }
  }
  assert.equal(m.limits(1,0,1.000001,0,0).ceiling,7200007);
  for(const rate of [0,.099,10.001,Infinity,NaN]) assert.throws(()=>m.limits(1,0,rate,0,0));
  for(const rate of [.1,10]) assert.doesNotThrow(()=>m.limits(1,0,rate,0,0));
  for(const bad of [NaN,-1,Infinity,Number.MAX_SAFE_INTEGER+1]) assert.throws(()=>m.safeAmount(bad));
  assert.throws(()=>m.limits(1,2,1,0,0));
  assert.equal(m.fairRoom(m.limits(10,0,1,0,65000000),10,.9,0,5400000,true).room,1600000);
  assert.equal(m.fairRoom(m.limits(10,0,1,0,70000000),10,.9,0,5400000,true).room,0);
  // Thirty intensive accounts cannot drain the normal accounts' 4 EUR demand.
  for(const n of [10,100,1000,10000]){
    let spend=0;
    for(let i=0;i<n;i++){
      const c=m.limits(n,0,1,0,spend);
      const kept=(n-i-1)*c.protectedShare+Math.max(0,i-.3*n)*(c.protectedShare-4000000);
      const granted=Math.min(i<.3*n?16000000:4000000,m.fairRoom(c,n,.9,0,kept,true).room);
      if(i>=.3*n) assert.equal(granted,4000000);
      spend+=granted;
      assert.ok(spend<=c.ceiling);
    }
  }
  // A 60/30/10 mix over 31 days. Recompute the room before each
  // reservation. Equal peers include each other's existing withdrawals.
  for(const customers of [10,100,1000,10000]){
    const peers=customers/10, light=6*peers, regular=3*peers;
    let own=0;
    for(let day=1;day<=31;day++){
      const progress=(day-1)/31, floor=5400000;
      const low=Math.floor(2000000*day/31), normal=Math.floor(6000000*day/31);
      const due=Math.floor(33110000*day/31)-own;
      const kept=light*(floor-low)+regular*Math.max(0,floor-normal)+peers*Math.max(0,floor-own);
      const elapsed=Math.floor(floor*progress);
      const releasable=light*Math.max(0,Math.min(Math.floor(elapsed/2),elapsed-low));
      const c=m.limits(customers,0,1,0,light*low+regular*normal+peers*own);
      const shared=peers*Math.max(0,own-floor);
      const row={customers,progress,own,kept,peers,shared,releasable,floor_amount:floor,
        risk:0,debt:0,member:true,exits:0};
      const basic=m.fairRoom(c,customers,progress,own,kept-Math.max(0,floor-own),true);
      basic.room=m.sharedRoom(basic.room,own,floor,c.remaining,kept,peers,shared);
      const quote=m.flexibleRoom(c,m.distributeIdle(c,basic,row),row);
      assert.ok(quote.room>=due);
      assert.ok(7000000+quote.extra>=own+due);
      assert.ok(c.remaining>=peers*due+kept-releasable-peers*Math.max(0,floor-own));
      own+=due;
    }
    assert.equal(own,33110000);
  }
  const flex=m.limits(10,0,1,0,62000000);
  const old={room:0,extra:0};
  const row={customers:10,progress:.95,own:32000000,kept:20400000,peers:1,shared:26600000,
    releasable:15390000,floor_amount:5400000,risk:0,debt:0,member:true,exits:0};
  for(const change of [{debt:1},{risk:1},{exits:1},{member:false},{customers:1},
    {progress:NaN},{progress:1},{progress:0},{releasable:0}])
    assert.equal(m.flexibleRoom(flex,old,{...row,...change}).room,0);
  assert.equal(m.flexibleRoom(flex,old,row).room,2560000);
  assert.equal(m.flexibleRoom({...flex,remaining:5010000},old,row).room,0);
  assert.equal(m.flexibleRoom(flex,old,{...row,peers:2}).room,0);
  const paid={environment:"Production",inAppOwnershipType:"PURCHASED",price:4990,
    currency:"EUR",purchaseDate:1000,expiresDate:3000,signedDate:1000,transactionId:"101"};
  assert.equal(m.paidPeriod({...paid,gracePeriodExpiresDate:9000}).until.getTime(),3000);
  for(const invalid of [{environment:"Sandbox"},{inAppOwnershipType:"FAMILY_SHARED"},{price:0},
    {price:-1},{currency:null},{purchaseDate:1001},{expiresDate:1000},{transactionId:""},
    {revocationDate:2000},{purchaseDate:undefined},{signedDate:NaN}])
    assert.equal(m.paidPeriod({...paid,...invalid}),undefined);
  assert.equal(m.meterDelta({up:0,cpu:0},{up:60,cpu:60,gb:1}),1389);
  assert.equal(m.meterDelta({up:90,cpu:10},{up:80,cpu:5,gb:1}),0);
  assert.throws(()=>m.meterDelta({up:0,cpu:0},{up:NaN,cpu:1,gb:1}));
  assert.deepEqual(m.normalized({real:1.1}),{real:2});
  assert.throws(()=>m.normalized({real:-1}));
}

export async function disposable(m,exercise){
  const admin=new URL(process.env.ADMIN_DATABASE_URL);
  const name="pool_case_"+randomUUID().replaceAll("-","");
  const root=new pg.Client({connectionString:admin.toString()});
  const old=[process.env.LUKAS_POOL_MODE,process.env.LUKAS_POOL_USD_PER_EUR,process.env.LUKAS_POOL_PRELAUNCH_MICROS];
  let db,second,created=false;
  try{
    await root.connect();
    await root.query("CREATE DATABASE "+name);
    created=true;
    admin.pathname="/"+name;
    process.env.LUKAS_POOL_MODE="auto";
    process.env.LUKAS_POOL_USD_PER_EUR="1";
    delete process.env.LUKAS_POOL_PRELAUNCH_MICROS;
    db=await m.openDb(admin.toString());
    second=await m.openDb(admin.toString());
    await exercise(m,db,second);
  }finally{
    for(const [index,key] of ["LUKAS_POOL_MODE","LUKAS_POOL_USD_PER_EUR","LUKAS_POOL_PRELAUNCH_MICROS"].entries()){
      if(old[index]===undefined) delete process.env[key]; else process.env[key]=old[index];
    }
    await Promise.all([db?.end(),second?.end()]);
    try { if(created) await root.query("DROP DATABASE "+name); }finally{ await root.end(); }
  }
}
async function buyer(db,n,account=randomUUID()){
  await db.query("INSERT INTO accounts(id) VALUES($1) ON CONFLICT DO NOTHING",[account]);
  await db.query(`INSERT INTO purchases(account_id,original_id,product,plan,environment,expires_at,
    signed_at,first_paid_at,paid_from,paid_until,paid_transaction)
    VALUES($1,$2,'test','max','Production',now()+interval '35 days',now(),now()-interval '2 days',
      now()-interval '1 day',now()+interval '31 days',$2)`,[account,String(n)]);
  return account;
}
const take=(m,db,id,micros,more={})=>m.hold(db,id,new Map(),1,{model:"fixed",pot:"instant",micros,...more});
const line=micros=>({model:"test:synthetic",pot:"instant",micros,input:1,cached:0,output:1,paid:true});

export async function subscriptions(m,db,second){
  const a=await buyer(db,1);
  await buyer(db,2,a);
  const status=()=>m.budgetSummary(db,a);
  assert.equal((await status()).customers,1);
  assert.equal((await status()).activated,true);
  await db.query("UPDATE purchases SET paid_until=now(),renews=false");
  assert.equal((await status()).customers,0);
  await db.query("UPDATE purchases SET paid_until=expires_at,paid_from=now()+interval '1 hour'");
  assert.equal((await status()).customers,0);
  await db.query("UPDATE purchases SET paid_from=now()-interval '1 hour',environment='Sandbox'");
  assert.equal((await status()).customers,0);
  await db.query("UPDATE purchases SET environment='Production',first_paid_at=NULL");
  assert.equal((await status()).customers,0);
  await db.query("UPDATE purchases SET first_paid_at=now()-interval '1 hour'");
  assert.equal((await status()).customers,1);
  await db.query(`INSERT INTO pool_service SELECT original_id,paid_transaction,paid_from,paid_until FROM purchases`);
  const history=await status();
  assert.ok(history.paidMonths>0 && history.paidMonths<=1/600);
  assert.equal(await take(m,db,a,8000000),undefined);
  assert.equal((await status()).activated,true);
  await db.query("UPDATE pool_periods SET pending_delta=1000000");
  assert.equal((await status()).spendableEUR,7);
  await db.query("UPDATE pool_periods SET pending_delta=0");
  const month=(await db.query("SELECT month::text AS month FROM pool_periods")).rows[0].month;
  const invoice={category:"infrastructure",serviceAt:new Date(),actual:1000000};
  await m.reserveExposure(db,"reserve-net",{...invoice,line:"net"},1000000);
  assert.equal((await status()).spendableEUR,7);
  await assert.rejects(m.reconcile(db,"net",invoice,{ref:"reserve-net",month,micros:1000001}),/exposure mismatch/);
  await m.reconcile(db,"net",invoice,{ref:"reserve-net",month,micros:1000000});
  assert.equal((await status()).riskEUR,0);
  assert.equal((await status()).left,6.2);
  await db.query("UPDATE pool_periods SET actual_rate=.9,pending_delta=0");
  assert.equal((await status()).rateUSDPerEUR,.9);
  await db.query("UPDATE purchases SET revoked_at=now()");
  assert.equal((await status()).customers,0);
  assert.equal(await take(m,second,a,1),undefined);
  assert.equal((await status()).average,null);
  assert.equal((await status()).mode,"enforce");
  process.env.LUKAS_POOL_MODE="shadow";
  assert.ok(await take(m,db,a,1));
  process.env.LUKAS_POOL_MODE="off";
  assert.deepEqual(await status(),{mode:"off"});
  process.env.LUKAS_POOL_MODE="enforce";
  assert.equal(await take(m,db,a,1),undefined);
}

export async function competition(m,db,second){
  const a=await buyer(db,1), b=await buyer(db,2);
  for(const id of [a,b]) await (await take(m,db,id,6500000)).settle(6500000);
  const event={category:"provider-fee",serviceAt:new Date(),actual:800000};
  const fee=await m.reconcile(db,"fee-1",event);
  assert.equal(await m.reconcile(second,"fee-1",event),fee);
  await assert.rejects(m.reconcile(db,"fee-1",{...event,actual:1}),/Conflicting/);
  const status=()=>m.budgetSummary(db,a);
  assert.equal((await status()).left,.6);
  assert.equal(await take(m,db,a,600001,{closing:true}),undefined);
  const pair=await Promise.all([take(m,db,a,600000),take(m,second,b,600000)]);
  assert.equal(pair.filter(Boolean).length,1);
  assert.equal((await status()).left,0);
  const h=pair.find(Boolean);
  await h.settle(0);
  await h.settle(0);
  await assert.rejects(h.settle(1),/Conflicting/);
  assert.equal((await status()).conflicts,1);
  const limited=await take(m,second,a,1,{most:800000,least:600000});
  assert.equal(limited.micros,600000);
  await limited.settle(2400000);
  assert.ok(Math.abs((await status()).overTargetEUR-.2)<1e-8);
  assert.equal(await take(m,db,b,1),undefined);
  await db.query("DELETE FROM accounts WHERE id=$1",[a]);
  assert.equal((await status()).customers,1);
  assert.equal((await status()).bookedEUR,16.2);
}

export async function settlements(m,db,second){
  const a=await buyer(db,1), status=()=>m.budgetSummary(db,a);
  const h=await take(m,db,a,1000000);
  const old=(await db.query(`UPDATE charges SET at=(date_trunc('month',now() AT TIME ZONE 'UTC')
    AT TIME ZONE 'UTC')-interval '1 second' WHERE id=$1 RETURNING at`,[h.id])).rows[0].at;
  assert.equal((await status()).priorOpenEUR,1);
  await Promise.all([h.replace([line(1200000)]),m.finish(second,h.id,{items:[line(1200000)]})]);
  const rows=(await db.query("SELECT * FROM charges WHERE paid")).rows;
  assert.equal(rows.length,1);
  assert.equal(rows[0].at.getTime(),old.getTime());
  assert.equal(rows[0].micros,"1200000");
  assert.equal((await status()).priorOpenEUR,0);
  assert.equal((await status()).left,6);
  await assert.rejects(h.settle(0),/Conflicting/);
  const next=await take(m,db,a,300000);
  await db.query("UPDATE charges SET at=$1 WHERE id=$2",[old,next.id]);
  await next.settle(400000);
  assert.equal((await status()).left,5.6);
  const cancel=await take(m,db,a,1000000);
  await assert.rejects(cancel.replace([line(20000),{...line(30000),input:2147483648}]),e=>e.code==="22003");
  assert.equal((await status()).held,1);
  await cancel.replace([{...line(400000),estimated:true}]);
  assert.equal((await status()).estimatedEUR,.4);
  const id=(await db.query("SELECT id FROM charges WHERE estimated")).rows[0].id;
  await m.reconcile(db,"bill-1",{charge:id,previous:400000,actual:650000});
  assert.equal((await status()).bookedEUR,.65);
  assert.equal((await status()).estimatedEUR,0);
  await assert.rejects(m.reconcile(db,"stale",{charge:id,previous:400000,actual:2}),/current/);
  const periods=(await db.query("SELECT DISTINCT month::text AS month FROM pool_totals")).rows;
  assert.equal(periods.length,2);
  for(const {month} of periods) assert.equal(await m.ledgerDifference(db,month),0);
}


export async function machine(m,db,second){
  const a=await buyer(db,1), status=()=>m.budgetSummary(db,a);
  const command=()=>take(m,db,a,m.computerReservation(60),{model:"computer",pot:"strong",requiresComputer:true});
  await db.query("INSERT INTO computers(account_id,name,machine,idle_at,metered_at) VALUES($1,'synthetic','M',now(),clock_timestamp()-interval '61 seconds')",[a]);
  const first=await command();
  assert.equal(first.micros,16000);
  const read=(sample,id,closing=false,p=db)=>m.recordMeter(p,new Map(),a,"M",sample,id,closing);
  const sample={up:60,cpu:60,gb:1};
  assert.equal(await read(undefined,first.id),0);
  assert.equal((await status()).meterGaps,1);
  assert.equal((await status()).held,.016);
  assert.equal((await status()).riskEUR,0);
  // An injected failure after the journal write must undo both halves.
  await db.query(`CREATE FUNCTION reject_sample() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'synthetic rollback'; END $$;
    CREATE TRIGGER reject_sample BEFORE UPDATE OF up ON computers FOR EACH ROW EXECUTE FUNCTION reject_sample()`);
  const later=await command();
  await assert.rejects(read(sample,later.id),/synthetic rollback/);
  assert.equal((await status()).held,.032);
  assert.equal((await db.query("SELECT up FROM computers")).rows[0].up,0);
  await db.query("DROP TRIGGER reject_sample ON computers");
  assert.equal(await read(sample,later.id),1389);
  assert.equal(await read(sample,later.id,false,second),0);
  assert.equal((await status()).held,.012);
  assert.equal((await status()).meterGaps,0);
  await db.query("UPDATE computers SET metered_at=clock_timestamp()-interval '61 seconds' WHERE account_id=$1",[a]);
  const close={up:120,cpu:60,gb:1};
  const both=await Promise.all([read(close,undefined,true),read(close,undefined,true,second)]);
  assert.equal(both[0]+both[1],463);
  assert.equal((await status()).held,0);
  assert.equal((await status()).bookedEUR,.001852);
  assert.equal((await m.costBreakdown(db))[0].activity,"computer");
  // These counters predate the job. Advancing both the guest clock and CPU
  // by a day must not turn a single second of work into a day of charges.
  const prior={up:86400,cpu:500000,elapsed:1};
  const leap={up:172800,cpu:800000,gb:256};
  assert.ok(m.boundedReading(prior,leap) <= 66);
  assert.equal(m.boundedReading({...prior,elapsed:null},leap),0);
  assert.equal(m.boundedReading(prior,{up:86401,cpu:500001,gb:1}),24);
  assert.ok(m.boundedReading(prior,{up:86401,cpu:800000,gb:1}) <= 40);
  assert.ok(m.boundedReading(prior,{up:86401,cpu:500000,gb:256}) <= 31);
}

export async function boundaries(m,db){
  const a=await buyer(db,1);
  const at="2028-02-29T23:59:59.999Z";
  await db.query(`UPDATE purchases SET paid_from=$1::timestamptz, first_paid_at=$1::timestamptz,
    expires_at='2028-03-10T00:00Z',paid_until='2028-03-01T00:00Z',renews=false`,[at]);
  const buyers=async time=>(await db.query("SELECT * FROM pool_buyers($1)",[time])).rows;
  assert.equal((await buyers("2028-02-29T23:59:59.998Z")).length,0);
  assert.deepEqual(await buyers(at),[{account_id:a,leaving:false}]);
  assert.equal((await buyers("2028-03-01T00:00:00Z")).length,0);
  await db.query("UPDATE purchases SET paid_from='2028-02-01T00:00Z', first_paid_at='2028-02-01T00:00Z',paid_until=$1",[at]);
  assert.equal((await buyers("2028-02-28T15:00Z"))[0].leaving,true);
  await db.query("UPDATE purchases SET revoked_at=now()");
  assert.equal((await buyers("2028-02-28T15:00Z")).length,0);
}

export async function capacity(m,db){
  const a=randomUUID();
  await db.query("INSERT INTO accounts(id) VALUES($1)",[a]);
  let previous=0;
  for(const n of [1,10,100,1000,10000]){
    await db.query(`WITH ids AS (
      INSERT INTO accounts(id) SELECT gen_random_uuid() FROM generate_series(1,$1::integer) RETURNING id)
      INSERT INTO purchases(account_id,original_id,product,plan,environment,expires_at,signed_at,
        first_paid_at,paid_from,paid_until,paid_transaction)
        SELECT id,id::text,'test','max','Production',now()+interval '32 days',now(),
          now(),now(),now()+interval '32 days',id::text FROM ids`,[n-previous]);
    const current=await m.budgetSummary(db,a);
    assert.equal(current.customers,n);
    assert.equal(current.spendableEUR,n*720/100);
    assert.equal(current.bufferEUR,n*80/100);
    previous=n;
  }
}

// No purchase, permanent grant, invitation secret or external account is needed.
export async function operatorAccounts(db) {
  const people=Array.from({length:6},()=>randomUUID()), owner=randomUUID();
  await db.query("INSERT INTO accounts(id) SELECT unnest($1::uuid[])",[[...people,owner]]);
  for (const [i,id] of people.slice(0,5).entries()) {
    await db.query(`INSERT INTO invites(digest,note,plan,days,expires_at,redeemed_at,ends_at,account_id)
      VALUES($1,'',$2,30,now()+interval '1 day',now(),now()+interval '30 days',$3)`,
      [randomUUID(),i%2?"pro":"max",id]);
  }
  const trial=people[5], email=trial+"@example.invalid";
  await db.query("INSERT INTO identities(provider,subject,account_id) VALUES('email',$1,$2)",[email,trial]);
  await db.query(`INSERT INTO temporary_plans(id,account_id,issued_by,email,plan,created_at,ends_at)
    VALUES($1,$2,$3,$4,'pro',now(),now()+interval '30 minutes')`,[randomUUID(),trial,owner,email]);
  return people;
}

export async function operatorLimits(m,db,second) {
  const key="LUKAS_CLOUD_TEST_COMPUTER_MICROS", previous=process.env[key];
  try {
    for(const bad of ["-1","1.5","Infinity","5000001",""]) {
      process.env[key]=bad;
      assert.throws(()=>m.computerCap());
    }
    const people=await operatorAccounts(db), [a,b]=people, trial=people[5];
    const computer=(client,id,attemptKey=randomUUID())=>take(m,client,id,m.computerReservation(30),
      {model:"computer",pot:"strong",requiresComputer:true,attemptKey});
    const summary=()=>m.budgetSummary(db,a);
    assert.equal((await summary()).waitingForBuyer,true);
    assert.equal(await take(m,db,a,1),undefined,"models have no operator credit");
    for (const mode of ["auto","enforce","shadow","off"]) {
      process.env.LUKAS_POOL_MODE=mode;
      process.env[key]="14000";
      const race=(await Promise.all(people.map((id,i)=>computer(i%2?db:second,id)))).filter(Boolean);
      assert.equal(race.length,1);
      assert.equal((await m.operatorComputers(db)).left,0);
      assert.equal((await db.query("SELECT FROM pool_draws")).rowCount,0);
      assert.equal((await db.query("SELECT FROM pool_totals")).rowCount,0);
      await race[0].settle(0);
      assert.equal((await m.operatorComputers(db)).left,14000);
    }
    process.env.LUKAS_POOL_MODE="auto";
    process.env[key]="0";
    assert.equal(await computer(db,a),undefined);
    process.env[key]="84000";
    const holds=await Promise.all(people.map(id=>computer(db,id)));
    assert.ok(holds.every(h=>h?.micros===14000));
    await assert.rejects(computer(second,a,holds[0].attemptKey),m.AttemptReplay);
    const before=await summary();
    assert.deepEqual([before.customers,before.unfundedEUR,before.held,before.average],[0,0,0,null]);
    await Promise.all(holds.slice(1).map(h=>h.settle(0)));
    await db.query(`INSERT INTO computers(account_id,name,machine,idle_at,metered_at)
      VALUES($1,'sponsored','M',now(),clock_timestamp())`,[a]);
    const read=(sample,id,close=false)=>m.recordMeter(second,new Map(),a,"M",sample,id,close);
    await read(undefined,holds[0].id);
    assert.equal((await summary()).meterGaps,0);
    assert.equal((await m.operatorComputers(db)).pending,14000);
    const sample={up:0,cpu:0,gb:1};
    await read(sample,holds[0].id);
    await read(sample,holds[0].id);
    assert.equal((await m.operatorComputers(db)).pending,12000,"one idle hold even after a zero reading");
    await db.query("UPDATE invites SET revoked_at=now() WHERE account_id=$1",[a]);
    await db.query("UPDATE computers SET metered_at=clock_timestamp()-interval '61 seconds' WHERE account_id=$1",[a]);
    await read({up:60,cpu:0,gb:1},undefined,true);
    assert.deepEqual(await m.operatorComputers(db),{limit:84000,booked:463,pending:0,risk:0,left:83537});
    await assert.rejects(computer(db,a),m.Halted);
    await db.query("DELETE FROM identities WHERE account_id=$1",[trial]);
    await assert.rejects(computer(db,trial),m.Halted);
    const charge=(await db.query("SELECT id FROM charges WHERE operator_computer")).rows[0].id;
    const month=(await db.query("SELECT date_trunc('month',at AT TIME ZONE 'UTC')::date::text AS month FROM charges WHERE id=$1",[charge])).rows[0].month;
    await m.reserveExposure(db,"pending",{charge},37);
    assert.equal((await m.operatorComputers(db)).risk,37);
    assert.equal((await summary()).riskEUR,0);
    await m.reconcile(db,"invoice",{charge,previous:463,actual:500},{ref:"pending",micros:37,month});
    await db.query("DELETE FROM accounts WHERE id=$1",[a]);
    assert.equal((await m.operatorComputers(db)).booked,500,"account deletion cannot reopen credit");
    assert.equal(await m.ledgerDifference(db,month),0);
    const paid=await buyer(db,99);
    assert.equal((await m.budgetSummary(db,paid)).left,7.2);
    process.env[key]="500";
    assert.equal(await computer(db,b),undefined,"no fallback to paying customers");
    const own=await computer(second,paid);
    assert.ok(own);
    assert.equal((await m.budgetSummary(db,paid)).held,0.014);
    await own.settle(0);
    assert.equal((await m.budgetSummary(db,paid)).bookedEUR,0);
  } finally {
    if (previous===undefined) delete process.env[key]; else process.env[key]=previous;
  }
}

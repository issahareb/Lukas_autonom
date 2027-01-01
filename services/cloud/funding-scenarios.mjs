// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

// Synthetic input for the standalone disposable PostgreSQL harness.
const U = 1_000_000;
const sizes = [1, 10, 100, 1_000, 10_000];

export function policyCases(m) {
  for (const n of sizes) {
    const p = m.limits(n, 0, 1, 0, 0);
    assert.equal(p.target, 8_000_000 * n);
    assert.equal(p.ceiling, 7_200_000 * n);
    assert.equal(p.target - p.ceiling, 800_000 * n);
    assert.equal(p.protectedShare, 5_400_000);
    assert.equal(m.limits(n, 0, 1, 0, p.ceiling - 1).remaining, 1);
    assert.equal(m.limits(n, 0, 1, 0, p.ceiling + 1).remaining, 0);
    assert.equal(m.limits(n, n, 1, 0, 0).ceiling, 0);
    assert.equal(m.limits(n, 0, 1, 800_000*n, 0).ceiling, p.ceiling);
    assert.equal(m.limits(n, 0, 1, 800_000*n + 1, 0).ceiling, p.ceiling - 1);
    const late = p.ceiling + 1_200_000*n;
    assert.equal(late - p.target, 400_000*n);
    assert.equal(m.limits(n, 0, 1, 0, late).remaining, 0);
    if (n > 1) {
      assert.equal(m.limits(n, n/10, 1, 0, 0).ceiling, p.ceiling);
      assert.equal(m.limits(n, n/10, 1, 400_000*n, 0).ceiling, 6_800_000*n);
      assert.equal(m.limits(n, n/5, 1, 0, 0).ceiling, 6_400_000*n);
      const after = m.limits(n*4/5, 0, 1, 0, p.ceiling);
      assert.equal(after.remaining, 0);
      assert.equal(p.ceiling - after.target, 800_000*n);
      assert.equal(m.fairRoom(p,n,0,0,(n-1)*p.protectedShare,true).room,7_200_000);
      assert.equal(mix(m,n,n/10).total,5_200_000*n);
      assert.equal(mix(m,n,3*n/10).total,6_220_000*n);
    }
    assert.equal(mix(m,n,0).total,4_000_000*n);
    assert.equal(mix(m,n,n).total,7_200_000*n);
  }
  assert.deepEqual(mix(m,10,3).amounts.slice(0,3),[16_000_000,12_800_000,5_400_000]);
  assert.equal(mix(m,10_000,3000).amounts.filter(x=>x===16*U).length,1698);
  assert.equal(m.limits(0,0,1,0,0).ceiling,0);
  assert.equal(m.sharedRoom(16*U,0,5_400_000,72*U,54*U,3,0),11_400_000);
  assert.equal(m.sharedRoom(16*U,11_400_000,5_400_000,60_600_000,48_600_000,3,6*U),0);
  assert.equal(m.sharedRoom(16*U,0,5_400_000,60_600_000,48_600_000,3,6*U),11_400_000);
  assert.equal(m.sharedRoom(16*U,0,5_400_000,60*U,54*U,1,0),16*U);
  assert.equal(m.sharedRoom(16*U,0,5_400_000,54*U+2,54*U,3,0),5_400_000);
  assert.equal(m.limits(100,0,0.9,0,720*U).remaining,0);
  const t = {environment:"Production",inAppOwnershipType:"PURCHASED",price:19990,
    currency:"EUR",transactionId:"101",purchaseDate:1000,expiresDate:3000,signedDate:1500};
  assert.equal(m.paidPeriod(t).transaction,"101");
  for (const change of [{environment:"Sandbox"},{inAppOwnershipType:"FAMILY_SHARED"},
    {price:0},{price:-1},{currency:""},{transactionId:""},{purchaseDate:1600},
    {expiresDate:1000},{revocationDate:1550}]) {
    assert.equal(m.paidPeriod({...t,...change}),undefined);
  }
}

// Teilbare Nachfrage, je Konto eine Zuteilung bei 90 % Monatsfortschritt.
// Offener Schutz wird aus den einzelnen bereits vergebenen Beträgen fortgeschrieben.
function mix(m,n,intensive) {
  let total=0, protectedOthers=n*5_400_000;
  const amounts=[];
  for(let i=0;i<n;i++) {
    const c=m.limits(n,0,1,0,total);
    protectedOthers-=5_400_000;
    const room=m.fairRoom(c,n,0.9,0,protectedOthers,true).room;
    const granted=Math.min(room,i<intensive ? 16*U : 4*U);
    if(i>=intensive) assert.equal(granted,4*U);
    amounts.push(granted);
    total+=granted;
    protectedOthers+=Math.max(0,5_400_000-granted);
    assert.ok(total+protectedOthers<=7_200_000*n);
  }
  return {total,amounts};
}

async function fixture(db,second) {
  // Zusätzliche Sicherung für das Namensschema des vorhandenen Test-Harness.
  // Der Aufrufer muss eine isolierte synthetische Instanz bereitstellen.
  const [a,b]=await Promise.all([db,second].map(async pool=>
    (await pool.query("SELECT current_database() AS name")).rows[0].name));
  assert.match(a,/^pool_case_[0-9a-f]{32}$/);
  assert.equal(a,b);
  assert.equal(process.env.LUKAS_POOL_MODE,"auto");
  assert.equal(process.env.LUKAS_POOL_USD_PER_EUR,"1");
  const x=await db.query("SELECT 1 FROM accounts UNION ALL SELECT 1 FROM charges UNION ALL SELECT 1 FROM purchases UNION ALL SELECT 1 FROM pool_activation LIMIT 1");
  assert.equal(x.rowCount,0);
}

// Datenbank-Fixtures simulieren die Ausgabe der Belegprüfung, keine echten Käufe.
async function buyer(db,ref,id=randomUUID()) {
  await db.query("INSERT INTO accounts(id) VALUES($1) ON CONFLICT DO NOTHING",[id]);
  await db.query(`INSERT INTO purchases(account_id,original_id,product,plan,environment,
      signed_at,first_paid_at,paid_from,paid_until,expires_at,paid_transaction,renews)
    VALUES($1,$2,'digital.hareb.lukas.max.month','max','Production',
      now(),now()-interval '1 day',now()-interval '1 day',now()+interval '32 days',
      now()+interval '32 days',$2,true)`,[id,String(ref)]);
  return id;
}
const take=(m,pool,account,micros,extra={})=>m.hold(pool,account,new Map(),1,
  {model:"synthetic-fixed",pot:"instant",micros,...extra});
const months=async db=>(await db.query(`SELECT
  date_trunc('month',now() AT TIME ZONE 'UTC')::date::text AS curr,
  (date_trunc('month',now() AT TIME ZONE 'UTC')-interval '1 month')::date::text AS prev`)).rows[0];

// Für zeitabhängige Fälle Testuhr außerhalb eines realen Monatswechsels fixieren.
export const currentCases = {
  async latchAndExit(m,db,second) {
    await fixture(db,second);
    const a=await buyer(db,101);
    await buyer(db,102,a);
    const report=()=>m.budgetSummary(db,a);
    assert.equal((await report()).customers,1);
    assert.equal((await report()).activated,true);
    assert.equal(await take(m,db,a,8*U),undefined);
    assert.equal((await report()).activated,true);
    await db.query("UPDATE purchases SET revoked_at=now()");
    assert.equal((await report()).customers,0);
    assert.equal((await report()).average,null);
    assert.equal(await take(m,second,a,1),undefined);
  },
  async paidIntervals(m,db,second) {
    await fixture(db,second);
    const a=await buyer(db,111);
    await buyer(db,112,a);
    await db.query(`UPDATE purchases SET first_paid_at='2028-02-01T00:00Z',
      paid_from='2028-02-01T00:00Z',paid_until='2028-02-29T23:59:59.999Z',
      expires_at='2028-03-10T00:00Z',renews=(original_id='112')`);
    const at=async t=>(await db.query("SELECT * FROM pool_buyers($1)",[t])).rows;
    assert.deepEqual(await at("2028-02-28T00:00Z"),[{account_id:a,leaving:false}]);
    await db.query("UPDATE purchases SET renews=false");
    assert.deepEqual(await at("2028-02-28T00:00Z"),[{account_id:a,leaving:true}]);
    await db.query("UPDATE purchases SET paid_until='2028-03-01T00:00Z' WHERE original_id='112'");
    assert.deepEqual(await at("2028-02-29T23:59:59.999Z"),[{account_id:a,leaving:false}]);
    assert.deepEqual(await at("2028-03-01T00:00Z"),[]);
  },
  async parallelAndReplay(m,db,second) {
    await fixture(db,second);
    const a=await buyer(db,121), b=await buyer(db,122);
    for(const id of [a,b]) {
      const h=await take(m,db,id,6_500_000);
      assert.ok(h);
      await h.settle(6_500_000);
    }
    await m.reconcile(db,"fee-a",{category:"provider-fee",serviceAt:new Date(),actual:800_000});
    assert.equal(await take(m,db,a,600_001,{closing:true}),undefined);
    const both=await Promise.all([take(m,db,a,600_000),take(m,second,b,600_000)]);
    assert.equal(both.filter(Boolean).length,1);
    const h=both.find(Boolean);
    assert.equal((await m.budgetSummary(db,a)).left,0);
    await Promise.all([h.settle(0),m.finish(second,h.id,{real:0})]);
    await assert.rejects(h.settle(1),/Conflicting/);
    const limited=await take(m,second,b,1,{most:800_000,least:600_000});
    assert.equal(limited.micros,600_000);
    await limited.settle(2_400_000);
    const view=await m.budgetSummary(db,a);
    assert.equal(view.conflicts,1);
    assert.equal(view.overTargetEUR,0.2);
    assert.equal(view.left,0);
    assert.equal(await m.ledgerDifference(db,(await months(db)).curr),0);
  },
  async lateBill(m,db,second) {
    await fixture(db,second);
    const a=await buyer(db,131);
    const {curr,prev}=await months(db);
    // Auf ein Konto skaliert: 7 gebucht, 0,20 reserviert, 1,10 tatsächlich.
    const h=await take(m,db,a,200_000);
    await db.query("UPDATE charges SET at=$1::timestamptz WHERE id=$2",[prev+"T12:00:00Z",h.id]);
    await m.reconcile(db,"previous-fee",{category:"provider-fee",serviceAt:new Date(prev+"T12:00:00Z"),actual:7*U});
    assert.equal((await m.budgetSummary(db,a)).priorOpenEUR,0.2);
    await Promise.all([h.settle(1_100_000),m.finish(second,h.id,{real:1_100_000})]);
    const old=await db.query("SELECT sum(spend)::text AS total FROM pool_totals WHERE month=$1",[prev]);
    assert.equal(old.rows[0].total,"8100000");
    const now=await m.budgetSummary(db,a);
    assert.equal(now.priorOpenEUR,0);
    assert.equal(now.left,0);
    assert.equal(now.unfundedEUR,0.9);
    for(const mon of [prev,curr]) assert.equal(await m.ledgerDifference(db,mon),0);
  },
  async estimateDifference(m,db,second) {
    await fixture(db,second);
    const a=await buyer(db,141);
    const h=await take(m,db,a,500_000);
    await h.replace([{model:"test:mock",pot:"instant",paid:true,estimated:true,
      micros:500_000,input:1,cached:0,output:1}]);
    const id=(await db.query("SELECT id FROM charges WHERE estimated")).rows[0].id;
    const bill={charge:id,previous:500_000,actual:800_000};
    await Promise.all([m.reconcile(db,"bill",bill),m.reconcile(second,"bill",bill)]);
    await assert.rejects(m.reconcile(db,"bill",{...bill,actual:900_000}),/Conflicting/);
    const view=await m.budgetSummary(db,a);
    assert.equal(view.bookedEUR,0.8);
    assert.equal(view.estimatedEUR,0);
    assert.equal(view.left,6.4);
  }
};


export async function opening(m,db,second) {
  await fixture(db,second);
  const a=await buyer(db,151);
  process.env.LUKAS_POOL_PRELAUNCH_MICROS="2000000";
  const report=()=>m.budgetSummary(db,a);
  assert.equal((await report()).activated,true);
  await db.query("UPDATE purchases SET revoked_at=now()");
  assert.equal(await take(m,second,a,1),undefined);
  assert.equal((await report()).waitingForBuyer,false);
  // Controlled fixture reset models an installation with incomplete legacy receipts.
  await db.query("DELETE FROM pool_activation");
  await db.query("UPDATE purchases SET revoked_at=NULL,paid_transaction=NULL,paid_until=NULL");
  assert.equal((await report()).legacyBlocked,true);
  assert.equal(await take(m,db,a,1),undefined);
  await db.query("UPDATE purchases SET environment='Sandbox'");
  assert.equal((await report()).waitingForBuyer,true);
  delete process.env.LUKAS_POOL_PRELAUNCH_MICROS;
  assert.equal(await take(m,db,a,1),undefined);
  process.env.LUKAS_POOL_PRELAUNCH_MICROS="1000000";
  const h=await take(m,db,a,U);
  assert.ok(h);
  assert.equal(await take(m,second,a,1),undefined);
  await h.settle(900000);
  assert.equal((await report()).prelaunchLeftEUR,0.1);
  process.env.LUKAS_POOL_PRELAUNCH_MICROS="-1";
  assert.throws(()=>m.pooling(),/Invalid/);
}

export async function exposures(m,db,second) {
  await fixture(db,second);
  const a=await buyer(db,161);
  const {prev,curr}=await months(db);
  const item={category:"provider-fee",serviceAt:new Date(prev+"T12:00:00Z"),actual:U};
  const release={ref:"hold-A",month:prev,micros:U};
  await db.query("INSERT INTO pool_periods(month,rate) VALUES($1,0.8)",[prev]);
  for(const line of ["A","B","A"]) await m.reserveExposure(db,"hold-"+line,{...item,line},U);
  const status=()=>m.budgetSummary(db,a);
  assert.equal((await status()).riskEUR,2);
  await assert.rejects(m.reconcile(db,"A",item,{...release,month:curr}),/period mismatch/);
  await assert.rejects(m.reconcile(db,"B",item,release),/exposure mismatch/);
  await assert.rejects(m.reconcile(db,"A",item,{...release,micros:U-1}),/exposure mismatch/);
  await assert.rejects(m.reconcile(db,"A",item),/release required/);
  assert.equal((await db.query("SELECT FROM pool_adjustments")).rowCount,0);
  assert.equal((await status()).riskEUR,2);
  const ids=await Promise.all([db,second].map(p=>m.reconcile(p,"A",item,release)));
  assert.equal(ids[0],ids[1]);
  assert.equal((await status()).riskEUR,1);
  assert.equal((await status()).bookedEUR,0);
  await assert.rejects(m.reconcile(db,"A",{...item,actual:1},release),/Conflicting/);
  const h=await take(m,db,a,U);
  await db.query("UPDATE charges SET at=$1::timestamptz WHERE id=$2",[prev+"T12:00:00Z",h.id]);
  assert.equal((await status()).priorOpenEUR,1.25);
  await h.settle(0);
  assert.equal((await status()).priorOpenEUR,0);
  await m.reserveExposure(db,"correction",{charge:ids[0]},200000);
  await assert.rejects(m.reconcile(db,"fix",{charge:ids[0],previous:0,actual:123},
      {ref:"correction",month:prev,micros:200000}),/current/);
  assert.equal((await status()).riskEUR,1.2);
}

export async function duplicates(m,db,second) {
  await fixture(db,second);
  const a=await buyer(db,171), b=await buyer(db,172);
  const attemptKey="job-a:step-b:attempt-1";
  const result=await Promise.allSettled([db,second].map(p=>take(m,p,a,U,{attemptKey})));
  const ok=result.filter(x=>x.status==="fulfilled"), dup=result.filter(x=>x.status==="rejected");
  assert.equal(ok.length,1);
  assert.equal(dup.length,1);
  const h=ok[0].value;
  assert.ok(dup[0].reason instanceof m.AttemptReplay);
  assert.equal(dup[0].reason.reservation,h.id);
  assert.equal(dup[0].reason.completed,false);
  assert.equal((await m.budgetSummary(db,a)).held,1);
  await assert.rejects(take(m,db,a,2*U,{attemptKey}),/parameter conflict/);
  await h.settle(0);
  await assert.rejects(take(m,second,a,U,{attemptKey}),e=>e.reservation===h.id && e.completed);
  assert.ok(await take(m,second,a,U,{attemptKey:attemptKey+"-fallback"}));
  await assert.doesNotReject(async()=>{assert.ok(await take(m,second,b,U,{attemptKey}));});
  assert.equal((await m.budgetSummary(db,a)).held,2);
}

async function timed(m,db,id,at,amount=0) {
  return m.inTransaction(db,async client=>{
    await client.query("SELECT pg_advisory_xact_lock(726513912)");
    const p=await m.portfolio(client,id,true,at);
    let hold;
    if(amount && amount<=p.room) {
      hold=(await client.query(`INSERT INTO charges(account_id,at,model,plan,pot,micros,paid,held,input,cached,output)
        VALUES($1,$2,'test:offline','max','instant',$3,true,true,0,0,0) RETURNING id`,[id,at,amount])).rows[0].id;
    }
    return {p,hold};
  });
}
async function period(db,id,original,txn,start,end,year=false) {
  await db.query(`INSERT INTO purchases(account_id,original_id,product,plan,environment,
      signed_at,first_paid_at,paid_from,paid_until,expires_at,paid_transaction,renews)
    VALUES($1,$2,$3,'max','Production',$4,$4,$4,$5,$5,$6,false)
    ON CONFLICT(original_id) DO UPDATE SET paid_from=$4,paid_until=$5,expires_at=$5,
      paid_transaction=$6,signed_at=$4`,[id,original,"digital.hareb.lukas.max."+(year?"year":"month"),start,end,txn]);
}

export async function cycles(m,db,second) {
  await fixture(db,second);
  const id=randomUUID();
  await db.query("INSERT INTO accounts(id) VALUES($1)",[id]);
  const start="2099-01-31T12:00Z",end="2099-02-28T12:00Z";
  await period(db,id,"501","601",start,end);
  const first=await timed(m,db,id,"2099-01-31T23:59:59.999Z",7200000);
  assert.ok(first.hold);
  await m.finish(second,first.hold,{real:7200000});
  await period(db,id,"501","601",start,end);
  await period(db,id,"502","602","2099-02-01T00:00Z",end);
  const next=await timed(m,db,id,"2099-02-01T00:00Z",1);
  assert.equal(next.p.customers,1);
  assert.equal(next.p.target,8*U);
  assert.equal(next.p.remaining,0);
  assert.equal(next.hold,undefined);
  assert.equal((await db.query("SELECT FROM pool_lots")).rowCount,1);
  await period(db,id,"501","603",end,"2099-03-31T12:00Z");
  assert.equal((await timed(m,db,id,end)).p.remaining,7200000);
  assert.equal((await timed(m,db,id,"2099-03-31T12:00Z")).p.remaining,0);
}

export async function annual(m,db,second) {
  await fixture(db,second);
  const id=randomUUID();
  await db.query("INSERT INTO accounts(id) VALUES($1)",[id]);
  await period(db,id,"701","702","2096-01-31T12:00Z","2097-01-31T12:00Z",true);
  const lots=(await db.query("SELECT starts,ends FROM pool_lots ORDER BY starts")).rows;
  assert.equal(lots.length,12);
  for(let i=1;i<12;i++) assert.equal(+lots[i-1].ends,+lots[i].starts);
  assert.equal(lots[0].ends.toISOString(),"2096-02-29T12:00:00.000Z");
  assert.equal(lots[1].ends.toISOString(),"2096-03-31T12:00:00.000Z");
  const h=(await timed(m,db,id,"2096-02-29T11:59:59Z",7200000)).hold;
  assert.ok(h);
  assert.equal((await timed(m,db,id,"2096-02-29T12:00Z")).p.remaining,7200000);
  await m.finish(second,h,{items:[{model:"test:mock",pot:"instant",paid:true,micros:8100000,input:1,cached:0,output:1}]});
  const bill=await timed(m,db,id,"2096-02-29T12:01Z");
  assert.equal(bill.p.remaining,6300000);
  const old=await db.query("SELECT used FROM pool_lots ORDER BY starts LIMIT 2");
  assert.deepEqual(old.rows.map(r=>Number(r.used)),[7200000,900000]);
  await m.finish(db,h,{items:[{model:"test:mock",pot:"instant",paid:true,micros:8100000,input:1,cached:0,output:1}]});
  assert.equal((await timed(m,db,id,"2096-03-01T00:00Z")).p.remaining,6300000);
}

export async function allocation(m,db,second) {
  await fixture(db,second);
  const ids=[];
  for(let i=0;i<10;i++){
    const a=randomUUID();
    await db.query("INSERT INTO accounts(id) VALUES($1)",[a]);
    await period(db,a,String(180+i),String(200+i),"2098-01-01T00:00Z","2098-02-01T00:00Z");
    ids.push(a);
  }
  const at="2098-01-29T00:00Z";
  await db.query(`INSERT INTO pool_waiters(account_id,until_at)
    SELECT unnest($1::uuid[]),'2098-01-29T00:00:30Z'`,[ids.slice(0,3)]);
  const holds=[];
  for(const a of ids.slice(0,3)) {
    const {p,hold}=await timed(m,db,a,at,11_400_000);
    assert.equal(p.peers,3);
    assert.equal(p.room,11_400_000);
    assert.ok(hold);
    holds.push(hold);
  }
  assert.equal((await timed(m,second,ids[0],at)).p.room,0);
  for(const a of ids.slice(3)) assert.ok((await timed(m,db,a,at,4*U)).hold);
  const end=(await timed(m,db,ids[0],at)).p;
  assert.equal(end.bound,62_200_000);
  assert.equal(end.kept,9_800_000);
  assert.equal(end.room,0);
  assert.equal((await timed(m,db,ids[0],"2098-01-29T00:01Z")).p.peers,0);
  await m.finish(second,holds[0],{real:0});
  assert.equal((await timed(m,db,ids[0],at)).p.bound,50_800_000);
  const cold=await m.portfolio(db,ids[0],false,at);
  const hot=(await timed(m,second,ids[0],at)).p;
  for(const field of ["customers","own","bound","remaining","kept","room"]) assert.equal(hot[field],cold[field],field);
}

export async function refundAndRollback(m,db,second) {
  await fixture(db,second);
  const a=await buyer(db,900), b=await buyer(db,901);
  const h=await take(m,db,a,6*U);
  await h.settle(6*U);
  await assert.rejects(m.inTransaction(db,async tx=>{
    await tx.query("UPDATE purchases SET revoked_at=now() WHERE account_id=$1",[a]);
    throw Error("rollback refund");
  }),/rollback refund/);
  assert.equal((await m.budgetSummary(second,b)).customers,2);
  await db.query("UPDATE purchases SET revoked_at=now() WHERE account_id=$1",[a]);
  assert.equal(await take(m,second,b,1_200_001),undefined);
  assert.equal((await m.budgetSummary(db,b)).left,1.2);
  assert.ok(await take(m,db,b,1_200_000));
  assert.equal((await m.budgetSummary(db,b)).left,0);
  assert.equal(await take(m,second,b,1),undefined);
}

export async function cachedCapacity(m,db,second) {
  await fixture(db,second);
  const ids=(await db.query(`WITH created AS (
     INSERT INTO accounts(id) SELECT gen_random_uuid() FROM generate_series(1,10000) RETURNING id)
    INSERT INTO purchases(account_id,original_id,product,plan,environment,expires_at,signed_at,
      first_paid_at,paid_from,paid_until,paid_transaction)
    SELECT id,id::text,'test','max','Production',now()+interval '30 days',now(),now(),
      now(),now()+interval '30 days',id::text FROM created RETURNING account_id`)).rows;
  const a=ids[0].account_id;
  const warm=await take(m,db,a,U);
  assert.ok(warm);
  const initial=(await db.query("SELECT as_of::text stamp FROM pool_cache")).rows[0].stamp;
  const batch=await Promise.all(ids.slice(1,21).map(({account_id},i)=>take(m,i%2?db:second,account_id,U)));
  assert.equal(batch.filter(Boolean).length,20);
  const fast=(await db.query("SELECT members,spent,kept,as_of::text stamp FROM pool_cache")).rows[0];
  assert.equal(fast.members,10000);
  assert.equal(fast.stamp,initial);
  assert.equal(Number(fast.spent),21*U);
  assert.equal(Number(fast.kept),5400*10*U-21*U);
  const reference=await m.portfolio(second,a);
  assert.equal(reference.bound,Number(fast.spent));
  assert.equal(reference.kept,Number(fast.kept));
  assert.equal(reference.remaining,71979*U);
  assert.equal(await m.ledgerDifference(db,reference.month),0);
}

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Real HTTP and PostgreSQL. All accounts are synthetic. Five document ACLs
// represent departments, with ten employees per ACL. No provider calls.
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { withPostgres } from "./postgres.mjs";
import { isolatedFixture } from "../../../../services/enterprise/isolated-fixture.mjs";

const month = process.argv[2] === "--month";
assert(process.argv.length===2 || (month && process.argv.length===3));
await withPostgres(async (_db,url) => {
  const prior = process.env.DATABASE_URL;
  process.env.DATABASE_URL = url;
  let app;
  try { app = await isolatedFixture(); }
  finally {
    if (prior===undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL=prior;
  }
  let requests=0, denied=0, restarts=0, maxMs=0;
  const check=async (promise,status=200)=>{
    const start=performance.now();
    const response=await promise;
    maxMs=Math.max(maxMs,Math.ceil(performance.now()-start));
    assert.equal(response.status,status);
    requests++;
    if (status>=400) denied++;
    return response.data;
  };
  const roles=["Operations","Support","Finance","Sales","Studio"];
  const staff=[], docs=[];
  try {
    await app.start({limit:51});
    for (let i=0;i<50;i++) {
      const group=i%roles.length;
      const user=await check(app.create(roles[group]+" "+i),201);
      staff.push({...user,group});
    }
    await check(app.create("Overflow"),409);
    for(const [group,title] of roles.entries()){
      const draft={title,roles:[],source:"fixture:internal:"+group,content:"Synthetic policy "+group,
        userIds:staff.filter(s=>s.group===group).map(s=>s.id)};
      const {id}=await check(app.call("/api/docs",app.owner,{...draft,expected:null}),201);
      docs.push({id,draft,revision:1});
    }
    const start=performance.now(), hours=month?720:1;
    for(let i=0;i<=hours;i++){
      if (month) {
        const deadline=i*3600000;
        while(performance.now()-start<deadline) await sleep(Math.min(60000,deadline-(performance.now()-start)));
        assert(performance.now()-start-deadline<300000,"Missing hourly observation");
      }
      if(i && (!month || i%24===0)){
        const pid=app.pid;
        await app.start({limit:51});
        assert.notEqual(app.pid,pid);
        restarts++;
      }
      const updated=docs[i%docs.length];
      const change={...updated.draft,content:"Synthetic revision "+i,expected:{id:updated.id,revision:updated.revision}};
      await check(app.call("/api/docs",staff[i%50].token,change),403);
      await check(app.call("/api/docs",app.owner,change),201);
      await check(app.call("/api/docs",app.owner,change),409);
      updated.revision++;
      for(let j=0;j<staff.length;j+=5){
        await Promise.all(staff.slice(j,j+5).map(async person=>{
          const state=await check(app.call("/api/state",person.token));
          assert.equal(state.user.id,person.id);
          assert.deepEqual(state.users,[]);
          assert.deepEqual(state.runs,[]);
          const expected=docs[person.group];
          assert.deepEqual(state.docs.map(d=>[d.id,d.revision]),[[expected.id,expected.revision]]);
        }));
      }
      const person=staff[i%50];
      await check(app.edit(person.id,false));
      await check(app.call("/api/state",person.token),401);
      await check(app.edit(person.id,true));
      await check(app.call("/api/state",person.token));
      console.log(JSON.stringify({kind:"company",phase:i===hours?"complete":"observed",month,
        utc:new Date().toISOString(),elapsedMs:Math.round(performance.now()-start),sample:i,
        accounts:staff.length,groups:roles.length,requests,denied,restarts,maxMs}));
    }
  } finally {await app.close();}
},{migrate:false});

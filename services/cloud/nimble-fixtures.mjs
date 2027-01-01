// SPDX-License-Identifier: AGPL-3.0-only
// Only the disposable PostgreSQL database of cloud.test.mjs and synthetic providers.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

export async function sponsoredResearch(t, { m, pool, config, signIn, pro }) {
  const env = { LUKAS_NIMBLE: "on", NIMBLE_API_KEY: "fixture-only-secret" };
  const page = "https://shop.example/item/1";
  const aim = { kind:"general", place:{country:"DE", language:"de"} };
  const signal = new AbortController().signal;
  const schema = readFileSync(new URL("../../lib/lukas-core/nimble-grant.sql",import.meta.url),"utf8");
  const balance = async () => (await pool.query(
    "SELECT requests_left, agents_left, microusd_left::int AS usd, active FROM lukas_research.nimble_grant")).rows[0];
  const send = async () => Response.json({results:[{url:page, title:"Wetter Essen", description:"Regen"}]});
  await pool.query(schema);

  await t.test("missing row, unconfirmed stop, zero cost, expiry buffer and unknown operation all deny", async () => {
    assert.equal(await m.reserveNimble(pool,"search"),"denied");
    const broken = {query: async () => { throw Error("database down"); }};
    assert.equal(await m.reserveNimble(broken,"search"),"unknown");
    let attempted = 0;
    const unsafe = m.nimbleResearch(broken,env,async () => { attempted++; return send(); });
    assert.equal(await unsafe.search("weather",aim,true),undefined);
    assert.equal(attempted,0);
    await pool.query(`INSERT INTO lukas_research.nimble_grant
      (active, expires_at, requests_left, agents_left, microusd_left, search_max_microusd, agent_max_microusd)
      VALUES (true, now()+interval '2 hours', 1, 1, 6, 2, 4)`);
    assert.equal(await m.reserveNimble(pool,"search"),"denied");
    await pool.query("UPDATE lukas_research.nimble_grant SET hard_stop_confirmed=true, expires_at=now()+interval '29 minutes'");
    assert.equal(await m.reserveNimble(pool,"search"),"denied");
    await pool.query("UPDATE lukas_research.nimble_grant SET expires_at=now()+interval '2 hours'");
    for (const kind of ["template","extract","social"]) assert.equal(await m.reserveNimble(pool,kind),"denied");
    assert.deepEqual(await balance(),{requests_left:1,agents_left:1,usd:6,active:true});
  });

  await t.test("two workers compete for one request and one run without replenishment on restart", async () => {
    const wins = await Promise.all(Array.from({length:16},(_,i) => m.reserveNimble(pool,i%2 ? "search" : "agent")));
    assert.equal(wins.filter(r => r === "reserved").length,2);
    await pool.query(schema);
    assert.deepEqual(await balance(),{requests_left:0,agents_left:0,usd:0,active:true});
    await pool.query("UPDATE lukas_research.nimble_grant SET requests_left=10, agents_left=10, microusd_left=3");
    assert.equal(await m.reserveNimble(pool,"agent"),"denied");
    assert.equal(await m.reserveNimble(pool,"search"),"reserved");
    assert.equal(await m.reserveNimble(pool,"search"),"denied");
  });

  await t.test("all plans use the grant, shared helpers debit once, individual limits and permission stay in force", async sub => {
    const accounts = [await signIn("nimble-free@example.com"), await pro("nimble-pro@example.com"),
      await pro("nimble-max@example.com","digital.hareb.lukas.max.month"), await signIn("nimble-guest@example.com")];
    await pool.query("UPDATE accounts SET guest_left=2 WHERE id=$1",[accounts[3].id]);
    await pool.query("UPDATE lukas_research.nimble_grant SET requests_left=10, microusd_left=100");
    const calls = [], others = [];
    sub.mock.method(globalThis,"fetch",async url => { others.push(url); return new Response("",{status:403}); });
    const adapter = m.nimbleResearch(pool,env,async (url,options) => {
      calls.push({url,redirect:options.redirect,body:JSON.parse(options.body)});
      return send();
    });
    const web = m.outside("unused-brave",adapter);
    for (const [i,account] of accounts.entries()) {
      const admitSearch = () => m.countSponsoredSearch(pool, account.id, config.grants, false);
      const box = new m.Toolbox(pool,account.id,"private-context",web,"de",false,undefined,undefined,false,
        async () => { throw Error("No cash hold"); },undefined,{ providers:i===1, zone:"Europe/Berlin", admitSearch });
      const look = helper => helper.run("web_search",{ query:"Wetter Essen",kind:"news",age:"day" },signal);
      const pair = await Promise.all([look(box),look(box.helper())]);
      assert.ok(pair.every(r => r.ok && r.micros === 0 && r.text.includes(page)));
      const fees = await pool.query("SELECT micros::int,paid FROM charges WHERE account_id=$1 AND pot='search'",[account.id]);
      assert.deepEqual(fees.rows,[{micros:0,paid:false}]);
    }
    assert.equal(calls.length,4);
    assert.equal((await balance()).requests_left,6);
    assert.deepEqual(others,[]);
    for (const {url,redirect,body} of calls) {
      assert.equal(url,"https://api.nimbleway.com/v2/search");
      assert.equal(redirect,"error");
      assert.deepEqual(body,{query:"Wetter Essen",search_depth:"lite",full_content:false,max_results:8,
        country:"DE",locale:"de",time_range:"day",focus:"news"});
    }
    const hosted = { ...config, store:true, otherAI:"Fixture", nimble:true, braveKey:"never" };
    const scope = m.scope(hosted,"openai");
    assert.match(scope,/search-nimble-v1/);
    assert.doesNotMatch(scope,/search-brave|fixture-only-secret/);
    assert.equal(await m.allowed(pool,hosted,accounts[0].id),false);
    const id = accounts[1].id;
    await pool.query(`INSERT INTO charges(account_id,plan,model,micros,paid,input,cached,output,pot,quota_id)
      SELECT $1,'pro','web_search',0,false,0,0,0,'search',(SELECT max(id) FROM quotas WHERE account_id=$1)
      FROM generate_series(1,299)`,[id]);
    assert.equal(await m.countSponsoredSearch(pool,id,config.grants,false),false);
    await pool.query("UPDATE accounts SET stopped_at=now() WHERE id=$1",[id]);
    await assert.rejects(m.countSponsoredSearch(pool,id,config.grants,false),m.Halted);
  });

  await t.test("an agent is stateless and its citations retain the right numbering", async () => {
    const calls = [];
    const adapter = m.nimbleResearch(pool,env,async (url,init) => {
      calls.push({url,method:init.method,body:init.body && JSON.parse(init.body)});
      if (init.method==="POST") return Response.json({status:"completed",id:"task_run_a",web_search_agent_id:"wsa_b"});
      return Response.json({output:{content:"First [7], second [8]",trust:{claims:[
        {callout:7,citations:[{url:page}]},{callout:8,citations:[{url:page},{url:"https://other.example/"}]}]}}});
    });
    const before = await balance(), answer = await adapter.search("Compare public sources",aim,true);
    assert.equal(answer.text,"First [1], second [1][2]");
    assert.equal(calls.length,2);
    assert.equal(calls[0].body.effort,"medium");
    assert.equal(calls[0].body.agent_name,undefined);
    assert.ok(calls[1].url.endsWith("/agents/wsa_b/runs/task_run_a/result"));
    assert.deepEqual(await balance(),{...before,agents_left:before.agents_left-1,usd:before.usd-4});
  });

  await t.test("approved URL templates, base extraction and refused private inputs", async () => {
    const rule = m.nimbleTemplates('{"https://shop.example/item/":"product"}');
    assert.equal(rule(new URL(page)),"product");
    assert.equal(rule(new URL("https://shop.example.evil/item/1")),undefined);
    assert.throws(() => m.nimbleTemplates('{"https://shop.example/":"social_feed"}'));
    for (const kind of ["template","extract"]) {
      const posted = [];
      const result = await m.requestNimble({kind,url:page,template:"product"},env.NIMBLE_API_KEY,signal,async (url,init) => {
        posted.push([url,JSON.parse(init.body)]);
        return Response.json({url:page,status:"success",data:{markdown:"page text",parsing:{status:"success",entities:{price:10}}}});
      });
      assert.equal(result.text,kind==="template" ? '{"price":10}' : "page text");
      assert.deepEqual(posted,kind==="template"
        ? [["https://api.nimbleway.com/v2/extract/templates/run",{template:"product",params:{url:page}}]]
        : [["https://api.nimbleway.com/v2/extract",{url:page,formats:["markdown"],driver:"vx6"}]]);
    }
    const before = await balance(), blocked = m.nimbleResearch(pool,env,send);
    for (const address of ["http://localhost/","https://127.0.0.1/","https://a.example/?token=secret","https://user:pass@shop.example/"])
      assert.equal(await blocked.page(address,signal),undefined);
    await assert.rejects(blocked.search("api_key=SECRET",aim,false),/public/);
    await assert.rejects(blocked.search("example",{...aim,signal:AbortSignal.abort()},false));
    await assert.rejects(m.nimbleResearch(pool,{...env,LUKAS_MODEL_PRIVACY:"local"},send).search("weather",aim,false));
    assert.deepEqual(await balance(),before);
  });

  await t.test("no retry on an uncertain debit, persistent provider stop and only a public fallback", async sub => {
    const before = await balance(), calls = [];
    const failed = m.nimbleResearch(pool,env,async url => { calls.push(url); throw Error(env.NIMBLE_API_KEY); });
    assert.equal(await failed.search("weather",aim,true),undefined);
    assert.equal(calls.length,1);
    assert.equal((await balance()).usd,before.usd-4);
    const refused = m.nimbleResearch(pool,env,async () => new Response("denied",{status:402}));
    await refused.search("weather",aim,false);
    assert.equal((await balance()).active,false);
    const hosts = [];
    m.forgetSearches();
    sub.mock.method(globalThis,"fetch",async url => {
      hosts.push(new URL(url).hostname);
      return new Response('<a class="result__a" href="https://public.example/">Weather</a>');
    });
    const service = m.outside("brave-key",m.nimbleResearch(pool,env,send));
    const reply = await service.search("weather",signal,{providers:true});
    assert.equal(reply.micros,0);
    assert.match(reply.text,/public\.example/);
    assert.deepEqual(hosts,["html.duckduckgo.com"]);
    m.forgetSearches();
  });
}

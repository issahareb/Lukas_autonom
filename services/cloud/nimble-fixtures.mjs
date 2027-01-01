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
      for (const result of pair) {
        assert.equal(result.ok,true);
        assert.equal(result.micros,0);
        const sources = result.text.split("\n").map(line => line.trim())
          .filter(line => /^https?:\/\//.test(line));
        assert.deepEqual(sources,[page],"both readers see the exact, complete source URL once");
      }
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

  await t.test("public references reuse one debit and preserve independent results and freshness scopes", async () => {
    await pool.query("UPDATE lukas_research.nimble_grant SET requests_left=20, agents_left=8, microusd_left=100");
    const query = "JavaScript Array map", reference = {...aim,purpose:"reference"};
    const base = "https://developer.mozilla.org/en-US/docs/Web/JavaScript/";
    const results = [
      ["Reference/Global_Objects/Array/map","JavaScript Array map creates a new array from the return values of a callback applied to each element."],
      ["Reference/Global_Objects/Array","JavaScript Array methods include map, which skips empty slots and passes the current index to the callback."],
      ["Guide/Indexed_collections","JavaScript Array examples show how to map a collection of values to a separate collection of transformed elements."],
    ].map(([path,description]) => ({url:base+path,title:"JavaScript Array map — "+path,description}));
    let calls = 0;
    const adapter = m.nimbleResearch(pool,env,async () => { calls++; return Response.json({results}); });
    const first = await adapter.search(query,reference,false);
    first.results[0].title = "local edit";
    const next = await adapter.search(query,reference,false);
    assert.equal(next.results[0].title,results[0].title);
    assert.equal(calls,1);
    assert.equal((await balance()).requests_left,19);
    for (const change of [{place:{country:"US",language:"en"}},{age:"day"},{kind:"news"},{purpose:"fresh"}])
      await adapter.search(query,{...reference,...change},false);
    assert.equal(calls,5);
    assert.equal((await balance()).requests_left,15);
  });

  await t.test("corroboration escalates once on thin evidence, never on an uncertain submission", async () => {
    const calls = [], verify = {...aim,purpose:"corroborate"};
    const adapter = m.nimbleResearch(pool,env,async (url,init) => {
      if (init.method === "GET") return Response.json({output:{content:"Sources [1]",trust:{
        claims:[{callout:1,citations:[{url:page},{url:"https://other.example/"}]}]}}});
      if (url.endsWith("/search")) { calls.push("lite"); return send(); }
      calls.push(JSON.parse(init.body).effort);
      return Response.json({status:"completed",id:"task_run_a",web_search_agent_id:"wsa_b"});
    });
    const before = await balance();
    const answer = await adapter.search("Compare public sources",verify,false);
    assert.equal(answer.text,"Sources [1][2]");
    assert.deepEqual(calls,["lite","medium"]);
    await adapter.search("Compare public sources",verify,true);
    assert.deepEqual(calls,["lite","medium","medium"]);
    const failed = m.nimbleResearch(pool,env,async () => { calls.push("timeout"); throw Error("timeout"); });
    assert.equal(await failed.search("Compare public sources",verify,false),undefined);
    assert.deepEqual(calls,["lite","medium","medium","timeout"]);
    assert.deepEqual(await balance(),{...before,requests_left:before.requests_left-2,
      agents_left:before.agents_left-2,usd:before.usd-12});
  });

  await t.test("two relevant independent listings spare a run and a third-party mirror cannot qualify", async () => {
    const calls = [];
    const listings = [
      { url:"https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/map",
        title:"JavaScript Array map", description:"JavaScript Array map passes each assigned element through a callback to form a new array." },
      { url:"https://www.w3schools.com/jsref/jsref_map.asp",
        title:"JavaScript Array map", description:"The JavaScript Array map method returns the result of applying a function to each item." },
    ];
    const subject = m.nimbleResearch(pool,env,async url => {
      if (url.endsWith("/search")) { calls.push("lite"); return Response.json({results:listings}); }
      calls.push("agent");
      return new Response("",{status:503});
    });
    const query = "JavaScript Array map", opts = {...aim,purpose:"corroborate"};
    const before = await balance();
    assert.equal((await subject.search(query,opts,false)).results.length,2);
    assert.deepEqual(calls,["lite"]);
    assert.equal((await balance()).agents_left,before.agents_left);
    listings[1].description = listings[0].description;
    assert.equal((await subject.search(query,opts,false)).results.length,2);
    assert.deepEqual(calls,["lite","lite","agent"]);
  });

  await t.test("a public cache hit still requires the caller's own search allowance", async () => {
    const run = async (id, admitSearch) => {
      const box = new m.Toolbox(pool,id,"",web,"en",false,undefined,undefined,false,
        undefined,undefined,{ admitSearch });
      return box.run("web_search",{ query:"JavaScript Array map",purpose:"reference" },signal);
    };
    const results = ["Array/map","Array"].map(path => ({
      url:"https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/"+path,
      title:"JavaScript Array map",description:"The JavaScript Array map method makes a new array from the results of a supplied function."
    }));
    let submissions = 0, admissions = 0;
    const adapter = m.nimbleResearch(pool,env,async () => { submissions++; return Response.json({results}); });
    const web = m.outside(undefined,adapter);
    const admit = async () => { admissions++; return true; };
    const before = await balance();
    assert.equal((await run("one",admit)).ok,true);
    assert.equal((await run("two",async () => false)).ok,false);
    assert.match((await run("three",admit)).text,/developer\.mozilla\.org/);
    assert.equal(admissions,2);
    assert.equal(submissions,1);
    assert.equal((await balance()).requests_left,before.requests_left-1);
    results[1].url += "?private=identifier";
    await adapter.search("JavaScript Array map",{kind:"general",place:{},purpose:"fresh"},false);
    for (let i=0;i<2;i++)
      await adapter.search("JavaScript Array map",{kind:"general",place:{},purpose:"reference"},false);
    assert.equal(submissions,4);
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

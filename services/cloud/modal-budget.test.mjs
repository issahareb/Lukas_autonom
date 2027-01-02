// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Disposable PostgreSQL only. No Modal account, model, provider DNS or input data.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { bundle, service } from "./build.mjs";

test("one free Modal allowance across operations, users, replicas and account deletion", async t => {
  const admin = new URL(process.env.ADMIN_DATABASE_URL);
  const name = "modal_credits_" + randomUUID().replaceAll("-", "");
  const client = new pg.Client({ connectionString: admin.toString() });
  const dir = mkdtempSync(path.join(service, ".modal-budget-"));
  const env = {
    LUKAS_POOL_MODE: "off", LUKAS_MODAL_MODE: "credits-only", LUKAS_MODAL_SOURCE: "synthetic",
    LUKAS_MODAL_ZERO_SPEND_SOURCE: "synthetic",
    LUKAS_MODAL_KEY: "fake-key-only", LUKAS_MODAL_SECRET: "mock-secret-never-send",
  };
  const old = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  const calls = [];
  let respond = () => Response.json({ bits: ["0".repeat(384)] });
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, options });
    return respond();
  });
  let first, second, created = false;
  try {
    Object.assign(process.env, env);
    const outfile = path.join(dir, "bundle.mjs");
    await bundle({ outfile, outExtension: undefined, plugins: [],
      external: ["pg", "pg-native", "pino", "pino-pretty", "undici", "ws", "playwright"],
      stdin: { resolveDir: service, loader: "ts", contents: `
        export * from "./src/modal";
        export * from "./src/modal-budget";
        export { budgetSummary } from "./src/portfolio";
        export { openDb } from "./src/db";` } });
    const m = await import(pathToFileURL(outfile).href);
    await client.connect();
    await client.query("CREATE DATABASE " + name);
    created = true;
    admin.pathname = "/" + name;
    first = await m.openDb(admin.toString());
    second = await m.openDb(admin.toString());
    const account = randomUUID(), b = randomUUID(), owner = "owner@example.test";
    const config = { owners: new Set([owner]), grants: new Map([[owner, "pro"]]), store: false };
    for (const pool of [first, second]) m.configureModal(pool, config);
    await first.query("INSERT INTO accounts(id) VALUES ($1),($2)", [account,b]);
    await first.query("INSERT INTO identities(account_id,provider,subject) VALUES($1,'email',$2)", [account,owner]);
    const consent = (user, operation, enabled = true) => m.changeModalPermission(first, user,
      { operation, revision:"modal-eu-v1", enabled });
    const embed = (pool, user, requestId = randomUUID()) => m.modalCompute(pool,
      { operation:"embed", account:user, requestId, input:{texts:["Example"]} });
    const gpu = m.modalBound("benchmark"), cpu = m.modalBound("embed");
    for (const [at, start, end, closing] of [
      ["2028-02-29T23:56:00Z","2028-02-01","2028-03-01",true],
      ["2028-03-01T00:00:00Z","2028-03-01","2028-04-01",false],
      ["2027-12-31T23:55:59Z","2027-12-01","2028-01-01",false],
      ["2027-12-31T19:00:00-05:00","2028-01-01","2028-02-01",false],
    ]) {
      assert.deepEqual(m.modalMonth(new Date(at)),{starts:new Date(start),ends:new Date(end),closing});
    }
    const now = (await first.query("SELECT clock_timestamp() AS at")).rows[0].at;
    const { starts, ends, closing } = m.modalMonth(now);
    const previous = m.modalMonth(new Date(starts.getTime()-1));
    const grant = (usage, spend, credit) => first.query(
      `INSERT INTO modal_cycles(starts,ends,source,usage_limit_micros,spend_limit_micros,allowance_micros)
        VALUES($4,$5,'synthetic',$1,$2,$3)`,[usage,spend,credit,starts,ends]);
    await assert.rejects(grant(30_000_001,0,100));
    await assert.rejects(grant(30_000_000,1,100));
    await assert.rejects(grant(30_000_000,0,30_000_001));
    // Simulate a fully exhausted prior month. No current grant is inserted.
    await first.query(`INSERT INTO modal_cycles(starts,ends,source,opened_at,usage_limit_micros,
      spend_limit_micros,allowance_micros,exhausted_at)
      VALUES($1,$2,'synthetic',$1,30000000,0,30000000,$1)`,[previous.starts,starts]);
    await first.query(`INSERT INTO modal_receipts(id,cycle,created_at,operation,bound_micros)
      VALUES(gen_random_uuid(),$1,$1,'whisper',30000000)`,[previous.starts]);
    delete process.env.LUKAS_MODAL_ZERO_SPEND_SOURCE;
    assert.equal(m.modalSettings(),undefined);
    assert.equal(await m.modalSummary(first),undefined);
    process.env.LUKAS_MODAL_ZERO_SPEND_SOURCE = env.LUKAS_MODAL_ZERO_SPEND_SOURCE;
    const preview = await m.modalSummary(first);
    assert.equal(preview.allowanceMicros,30_000_000);
    assert.equal(preview.boundMicros,0);
    assert.equal(preview.leftMicros,closing ? 0 : 30_000_000);
    assert.equal((await first.query("SELECT FROM modal_cycles WHERE starts=$1",[starts])).rowCount,0);
    await first.query("UPDATE modal_cycles SET revoked_at=now() WHERE starts=$1",[previous.starts]);
    assert.equal((await m.modalSummary(second)).active,false);
    await first.query("UPDATE modal_cycles SET revoked_at=NULL WHERE starts=$1",[previous.starts]);
    if (closing) {
      assert.equal((await m.modalSummary(first)).active,false);
      return;
    }
    assert.equal(await embed(first,account), undefined);
    await consent(account,"embed");
    assert.equal(await embed(first,b), undefined);
    assert.equal(await m.modalAllowed(first,account,"ocr"), false);
    await first.query("UPDATE accounts SET stopped_at=now() WHERE id=$1",[account]);
    assert.equal(await embed(first,account), undefined);
    await first.query("UPDATE accounts SET stopped_at=NULL WHERE id=$1",[account]);
    await first.query("INSERT INTO own_keys(id,account_id,provider,sealed,hint) VALUES(gen_random_uuid(),$1,'openai','fixture','fake')",[account]);
    assert.equal(await embed(first,account), undefined);
    await first.query("DELETE FROM own_keys");
    await consent(account, "embed", false);
    assert.equal(await embed(first,account), undefined);
    await consent(account,"embed");
    await consent(b,"embed");
    process.env.LUKAS_MODAL_SOURCE = "another";
    assert.equal(await embed(first, account), undefined);
    process.env.LUKAS_MODAL_SOURCE = env.LUKAS_MODAL_SOURCE;
    const bench = { operation:"benchmark", input:{}, requestId:randomUUID(), account };
    assert.equal(await m.modalCompute(first,{...bench,account:b}),undefined);
    assert.equal(calls.length,0);

    const same = randomUUID();
    await Promise.all([embed(first,account,same),embed(second,account,same)]);
    assert.equal(calls.length,1);
    assert.equal((await first.query("SELECT FROM modal_cycles WHERE starts=$1 AND ends=$2",[starts,ends])).rowCount,1);
    await assert.rejects(grant(30_000_000,0,1000)); // No second issuance.
    const used = 30_000_000 - gpu - 3*cpu;
    await first.query(`INSERT INTO modal_receipts(id,cycle,operation,bound_micros)
      VALUES(gen_random_uuid(),$1,'whisper',$2)`,[starts,used]);
    assert.equal(calls[0].url, "https://synthetic--lukas-embed.modal.run");
    assert.equal(calls[0].options.redirect,"error");
    assert.deepEqual(JSON.parse(calls[0].options.body),{operation:"embed",input:{texts:["Example"]}});
    respond = () => { throw Error("acknowledgement lost"); };
    assert.equal(await embed(second,b), undefined);
    respond = () => Response.json({bits:["invalid"]});
    assert.equal(await embed(first,b), undefined);
    await first.query("DELETE FROM accounts WHERE id=$1",[b]);
    const before = (await m.budgetSummary(first,account)).modal;
    assert.equal(before.boundMicros,used + 3*cpu);
    assert.equal(before.byOperation[0].unknown,2);
    assert.equal(before.leftMicros,gpu);

    const score = { total:7, correct:4, elapsedMs:50, model:"Qwen/Qwen2.5-1.5B-Instruct",
      comparison:{total:7, correct:3, elapsedMs:30, model:"Qwen/Qwen2.5-0.5B-Instruct"} };
    respond = () => Response.json(score);
    const jobs = Array.from({length:12},(_,i) => m.modalCompute(i%2 ? first : second,{...bench,requestId:randomUUID()}));
    assert.equal((await Promise.all(jobs)).filter(Boolean).length,1);
    assert.equal(calls.length,4);
    const after = await m.modalSummary(second);
    assert.deepEqual(after.lastBenchmark, score);
    assert.equal(after.leftMicros,0);
    assert.equal(after.paidPoolDebitMicros,0);
    assert.equal((await first.query("SELECT FROM charges")).rowCount,0);
    assert.equal((await first.query("SELECT FROM pool_draws")).rowCount,0);
    assert.equal(await embed(first,account), undefined);
    assert.equal(calls.length,4);
    // Simulate provider credit already consumed by builds.
    // Remove only the artificial load to leave room for a denied request.
    await first.query("DELETE FROM modal_receipts WHERE cycle=$1 AND operation='whisper'",[starts]);
    respond = () => new Response(null,{status:402});
    assert.equal(await embed(second,account),undefined);
    assert.equal((await m.modalSummary(first)).leftMicros,0);
    assert.equal(await embed(first,account),undefined);
    assert.equal(calls.length,5);
  } finally {
    for (const [key,value] of Object.entries(old)) {
      if (value === undefined) delete process.env[key];
      else process.env[key]=value;
    }
    await first?.end();
    await second?.end();
    if (created) await client.query("DROP DATABASE " + name);
    await client.end();
    rmSync(dir,{recursive:true,force:true});
  }
});

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import pg from "pg";
import { bundle, service } from "./build.mjs";

test("automatic pooling waits for production, serializes holds and stays closed after revocation", async () => {
  const admin = new URL(process.env.ADMIN_DATABASE_URL);
  const name = "auto_pool_" + randomUUID().replaceAll("-", "");
  const client = new pg.Client({connectionString: admin.toString()});
  const dir = mkdtempSync(path.join(service, ".pool-test-"));
  const previous = [process.env.LUKAS_POOL_MODE, process.env.LUKAS_POOL_USD_PER_EUR,process.env.LUKAS_POOL_PRELAUNCH_MICROS];
  let ledger, created = false;
  try {
    const outfile = path.join(dir, "bundle.mjs");
    await bundle({outfile, outExtension: undefined, plugins: [], external: ["pg","pg-native"],
      stdin: {resolveDir: service, loader:"ts", contents:
        'export * from "./src/db"; export * from "./src/plans"; export * from "./src/portfolio";'}});
    const m = await import(pathToFileURL(outfile).href);
    process.env.LUKAS_POOL_MODE = "auto";
    delete process.env.LUKAS_POOL_USD_PER_EUR;
    assert.throws(() => m.pooling(), /USD_PER_EUR/);
    process.env.LUKAS_POOL_USD_PER_EUR = "1";
    await client.connect();
    await client.query("CREATE DATABASE " + name);
    created = true;
    admin.pathname = "/" + name;
    ledger = await m.openDb(admin.toString());
    const account = randomUUID();
    await ledger.query("INSERT INTO accounts(id) VALUES($1)", [account]);
    await ledger.query(`INSERT INTO purchases(account_id,original_id,product,plan,environment,expires_at,signed_at,first_paid_at)
      VALUES($1,'100','test','pro','Sandbox',now()+interval '1 month',now(),now())`, [account]);
    const status = () => m.budgetSummary(ledger,account);
    const take = micros => m.hold(ledger,account,new Map(),1,{model:"fixed",pot:"instant",micros});
    const latch = async () => (await ledger.query("SELECT FROM pool_activation")).rowCount;
    assert.equal((await status()).waitingForBuyer,true);
    delete process.env.LUKAS_POOL_PRELAUNCH_MICROS;
    assert.equal(await take(1),undefined);
    process.env.LUKAS_POOL_PRELAUNCH_MICROS="50000";
    const prelaunch = await take(50000);
    assert.ok(prelaunch);
    await prelaunch.settle(50000);
    assert.equal(await take(1),undefined);
    assert.equal(await latch(),0);
    await ledger.query("UPDATE purchases SET environment='Production',first_paid_at=NULL");
    assert.equal((await status()).customers,0);
    await ledger.query("UPDATE purchases SET first_paid_at=now()");
    assert.equal((await status()).customers,0,"a historic payment alone is insufficient");
    await ledger.query("UPDATE purchases SET paid_from=now(),paid_until=expires_at,paid_transaction='100'");
    assert.equal((await status()).spendableEUR,7.2);
    assert.equal(await latch(),1);
    assert.equal((await status()).left,7.15);
    const holds = (await Promise.all([take(4000000),take(4000000)])).filter(Boolean);
    assert.equal(holds.length,1);
    assert.equal(await latch(),1);
    const [cost] = await m.costBreakdown(ledger);
    assert.equal(cost.booked,0.05);
    assert.equal(cost.pending,4);
    assert.equal(cost.estimated,0);
    assert.equal(cost.activity,"other");
    await holds[0].settle(0);
    await ledger.query("UPDATE charges SET estimated=true");
    assert.equal((await m.costBreakdown(ledger))[0].estimated,0.05);
    await ledger.query("UPDATE purchases SET revoked_at=now()");
    await ledger.query("UPDATE pool_activation SET activated_at=now()-interval '2 months'");
    assert.equal((await status()).mode,"enforce");
    assert.equal((await status()).customers,0);
    assert.equal(await take(1),undefined);
    process.env.LUKAS_POOL_MODE = "shadow";
    assert.ok(await take(1));
  } finally {
    for (const [i,key] of ["LUKAS_POOL_MODE","LUKAS_POOL_USD_PER_EUR","LUKAS_POOL_PRELAUNCH_MICROS"].entries()) {
      if (previous[i] === undefined) delete process.env[key];
      else process.env[key] = previous[i];
    }
    await ledger?.end();
    if (created) await client.query("DROP DATABASE " + name);
    await client.end();
    rmSync(dir,{recursive:true,force:true});
  }
});

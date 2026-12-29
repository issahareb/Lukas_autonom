// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createEngine, reviewedTotal } from './engine.mjs';
import { startServer } from './server.mjs';

test('strict checkout totals reject ambiguity, unsupported currency and rounding', () => {
  for (const [line, code] of [['Gesamt 24,95 €','EUR'],['Amount due: USD 24.95','USD'],['Total £24.95','GBP'],['Endbetrag 24.95 CHF','CHF']])
    assert.equal(reviewedTotal(line,2495,code), true);
  for (const line of ['Total 24.95','Gesamt 24,95 USD','Subtotal 24.95 EUR','Total -24.95 EUR',
    'Gesamt 24,95 EUR\nTotal 24.95 EUR','Gesamt 24,95 EUR\n49,90 €','Total 24.950 EUR','Total 124.95 EUR'])
    assert.equal(reviewedTotal(line,2495,'EUR'), false);
  assert.equal(reviewedTotal('Total 0.00 EUR',0,'EUR'),false);
  assert.equal(reviewedTotal('Total 24.95 JPY',2495,'JPY'),false);
});

test('RPC blocks stale clients and unlisted merchants before the engine runs', async t => {
  const dir = await mkdtemp(join(tmpdir(),'wallet-rpc-'));
  const token = randomUUID();
  let calls = 0;
  const server = await startServer({ dataDir:dir, port:0, token, engine: {
    ready:async()=>{}, close:async()=>{}, run:async()=>{ calls++; return {ok:true}; }
  }});
  const old = process.env.LUKAS_WALLET_MERCHANTS;
  t.after(async () => {
    if (old === undefined) delete process.env.LUKAS_WALLET_MERCHANTS;
    else process.env.LUKAS_WALLET_MERCHANTS = old;
    await server.close(); await rm(dir,{recursive:true,force:true});
  });
  const base = 'http://localhost:' + server.server.address().port;
  const post = async (path, name='KARTE_NUMMER') => {
    const res = await fetch(base + path,{method:'POST',headers:{Authorization:'Bearer '+token},
      body:JSON.stringify({tresor:{[name]:{domain:'shop.example',wert:'synthetic',cent:2495,waehrung:'EUR'}}})});
    await res.arrayBuffer(); return res.status;
  };
  delete process.env.LUKAS_WALLET_MERCHANTS;
  assert.equal((await (await fetch(base+'/healthz')).json()).walletProtocol,2);
  assert.equal(await post('/operate'),400);
  assert.equal(await post('/wallet/v2/operate'),403);
  process.env.LUKAS_WALLET_MERCHANTS = 'shop.example';
  assert.equal(await post('/wallet/v2/operate','KARTE_PRUEFZIFFER'),403);
  assert.equal(calls,0);
  assert.equal(await post('/wallet/v2/operate'),200);
  assert.equal(calls,1);
});

test('profile restrictions survive restart and reject a different subdomain', async t => {
  const dir = await mkdtemp(join(tmpdir(),'wallet-restart-'));
  const fresh = () => createEngine(1,dir,ctx => ctx.route('**/*',r => r.fulfill({
    contentType:'text/html',body:'<p>Total 24.95 EUR</p><input type="password" id="f">'
  })), async url => assert.ok(['https://shop.example','https://other.shop.example'].includes(url)));
  let engine = fresh();
  t.after(async()=>{ await engine.close(); await rm(dir,{recursive:true,force:true}); });
  const open = {art:'oeffne',url:'https://shop.example'};
  const fill = name => ({art:'tippe',wahl:'#f',text:'{{'+ name +'}}'});
  const login = {PASSWORT:{domain:'shop.example',passwort:true,wert:'synthetic'}};
  const run = (sitzung,tresor,...schritte) => engine.run('operate',{sitzung,tresor,schritte});
  assert.equal((await run('login',login,{...open,url:'https://other.shop.example'},fill('PASSWORT'))).ok,false);
  assert.equal((await run('login',login,open,fill('PASSWORT'))).ok,true);
  const card = {KARTE_NUMMER:{domain:'shop.example',wert:'synthetic',cent:2495,waehrung:'EUR'}};
  assert.equal((await run('order',card,open,fill('KARTE_NUMMER'))).ok,true);
  await engine.close(); engine=fresh();
  const result = await run('login',{},open);
  assert.equal(result.ok,true);
  assert.equal(result.bild,null); assert.equal(result.text,'[geschützt]'); assert.equal(result.url,'');
  const refused = await run('order',{},{art:'taste',taste:'Enter'});
  assert.equal(refused.ok,false); assert.match(refused.fehler,/manuell/);
});

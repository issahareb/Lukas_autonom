// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { publicTarget, startProxy } from './proxy.mjs';
import { createEngine, extractSearchResults, searchFit, searchProviders, showsAmount } from './engine.mjs';
import { chromium } from 'playwright';
import { humanCheck } from './live-form.mjs';
import { startServer } from './server.mjs';

test('independent search only uses alternate providers',()=>{
  const text='sample &next=1';
  const independent=searchProviders('search-independent', text);
  assert.deepEqual(independent.map(x=>new URL(x.url).hostname),['www.bing.com','www.google.com']);
  for(const provider of independent)assert.equal(new URL(provider.url).searchParams.get('q'),text);
  assert.deepEqual(searchProviders('search',text).map(x=>x.kind),['bing','google','ddg']);
});

test('hits that only share one common word do not fit',()=>{
  const bible=[{title:'Lukas 1 - Bibel',url:'https://bible.example/lukas',snippet:'Das Evangelium nach Lukas'},{title:'Lukas (Name)',url:'https://names.example/',snippet:'Vorname'}];
  const right=[{title:'L.U.K.A.S.',url:'https://hareb.digital/lukas/',snippet:'KI-Agent von Issa Hareb'},...bible];
  assert.ok(searchFit('L.U.K.A.S. Issa Hareb KI-Agent',bible)<0.4);
  assert.ok(searchFit('L.U.K.A.S. Issa Hareb KI-Agent',right)>0.4);
  assert.equal(searchFit('Lukas',bible),1);assert.equal(searchFit('新能源汽车',bible),1);
});

test('network validation rejects internal, mapped, rebinding and non-web destinations',async()=>{
  for(const url of ['http://127.0.0.1','http://2130706433','http://10.0.0.1','http://169.254.169.254','http://[::1]','http://[::ffff:7f00:1]','http://[fd00::1]','http://[2002:7f00:1::]','file:///etc/passwd','https://user:password@example.com','https://example.com:22']) await assert.rejects(()=>publicTarget(url));
  await assert.rejects(()=>publicTarget('https://mixed.example',async()=>[{address:'93.184.216.34'},{address:'127.0.0.1'}]));
  let calls=0;const target=await publicTarget('https://public.example',async()=>{calls++;return[{address:'93.184.216.34'}];});
  assert.equal(target.address,'93.184.216.34');assert.equal(calls,1);
});

test('RPC requires authentication and does not execute malformed requests',async()=>{
  const dir=await mkdtemp(tmpdir()+'/lukas-rpc-');let calls=0, last;
  const app=await startServer({token:'x'.repeat(40),port:0,dataDir:dir,engine:{ready:async()=>{},close:async()=>{},run:async(op)=>{calls++;last=op;return{ok:true};}}});
  try{
    const url=`http://localhost:${app.server.address().port}`;
    assert.equal((await fetch(url+'/operate',{method:'POST',body:'{}'})).status,401);
    assert.equal((await fetch(url+'/healthz')).status,200);
    assert.equal((await fetch(url+'/operate',{method:'POST',headers:{authorization:'Bearer '+'x'.repeat(40)},body:'[]'})).status,400);
    assert.equal(calls,0);
    assert.equal((await fetch(url+'/render',{method:'POST',headers:{authorization:'Bearer '+'x'.repeat(40)},body:'{}'})).status,200);
    assert.equal(calls,1);
    assert.equal((await fetch(url+'/search-independent',{method:'POST',body:'{}'})).status,401);
    assert.equal(calls,1);
    assert.equal((await fetch(url+'/search-independent',{method:'POST',headers:{authorization:'Bearer '+'x'.repeat(40)},body:'{}'})).status,200);
    assert.equal(last,'search-independent');
  }finally{await app.close();await rm(dir,{recursive:true,force:true});}
});

test('real Chromium: JS, multi-call state, secret redaction, persistence and isolated sessions',async()=>{
  const dir=await mkdtemp(tmpdir()+'/lukas-engine-');const proxy=await startProxy();
  const fixture=async ctx=>ctx.route('https://93.184.216.34/**',route=>route.fulfill({contentType:'text/html',body:`<html><body><input id="name"><input id="password" type="password"><button id="save" onclick="localStorage.setItem('saved',document.querySelector('#name').value);document.querySelector('#result').textContent=document.querySelector('#name').value;document.cookie='login=yes;max-age=3600'">Save</button><div id="result"></div><script>document.querySelector('#result').textContent=localStorage.getItem('saved')||'JS READY'</script></body></html>`}));
  let engine=createEngine(proxy.address().port,dir,fixture);
  try{
    await engine.ready();
    const render=await engine.run('render',{url:'https://93.184.216.34/',scrolls:0});assert.equal(render.ok,true);assert.match(render.text,/JS READY/);
    let r=await engine.run('operate',{sitzung:'first',schritte:[{art:'oeffne',url:'https://93.184.216.34/'},{art:'tippe',wahl:'#name',text:'kept across calls'}]});assert.equal(r.ok,true);assert.ok(r.bild);
    r=await engine.run('operate',{sitzung:'first',schritte:[{art:'klicke',wahl:'#save'}]});assert.equal(r.ok,true);assert.match(r.text,/kept across calls/);
    const detached=await engine.run('render',{url:'https://93.184.216.34/',scrolls:1,sitzung:'first'});
    assert.equal(detached.ok,true);assert.match(detached.text,/JS READY/);assert.doesNotMatch(detached.text,/kept across calls/);
    r=await engine.run('operate',{sitzung:'second',schritte:[{art:'oeffne',url:'https://93.184.216.34/'}]});assert.doesNotMatch(r.text,/kept across calls/);
    r=await engine.run('operate',{sitzung:'secret',zugang:{PASSWORT:'never-expose-this-secret'},schritte:[{art:'oeffne',url:'https://93.184.216.34/'},{art:'tippe',wahl:'#name',text:'{{PASSWORT}}'},{art:'klicke',wahl:'#save'}]});assert.equal(r.ok,true);assert.equal(r.bild,null);assert.doesNotMatch(JSON.stringify(r),/never-expose-this-secret/);
    r=await engine.run('operate',{sitzung:'first',schritte:[{art:'klicke',wahl:'#missing'},{art:'tippe',wahl:'#name',text:'must not run'}]});assert.equal(r.ok,false);assert.equal(r.schritte.length,1);
    r=await engine.run('render',{url:'http://127.0.0.1/',scrolls:0});assert.equal(r.ok,false);
    await engine.close();engine=createEngine(proxy.address().port,dir,fixture);
    r=await engine.run('operate',{sitzung:'first',schritte:[{art:'warte',ms:1}]});assert.equal(r.ok,true);assert.match(r.text,/kept across calls/);
  }finally{await engine.close();await new Promise(resolve=>proxy.close(resolve));await rm(dir,{recursive:true,force:true});}
});


test('real Chromium extracts source links from all fallback providers',async()=>{
  const browser=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE_PATH || undefined,args:['--disable-dev-shm-usage']});
  try {
    const page=await browser.newPage();
    for(const [kind,html] of [
      ['bing','<li class="b_algo"><h2><a href="https://example.com/news">Source title</a></h2><p>Source snippet</p></li>'],
      ['google','<a href="https://www.google.com/url?q=https%3A%2F%2Fexample.com%2Fnews"><h3>Source title</h3></a>'],
      ['ddg','<div class="result"><a class="result__a" href="https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fnews">Source title</a><a class="result__snippet">Source snippet</a></div>']]) {
      await page.setContent(html);const results=await extractSearchResults(page,kind);
      assert.equal(results.length,1);assert.equal(results[0].url,'https://example.com/news');assert.equal(results[0].title,'Source title');
    }
    await page.setContent('<h1>Verify you are human</h1>');assert.deepEqual(await extractSearchResults(page,'bing'),[]);
  }finally{await browser.close();}
});

test('ambiguous targets stop the plan before any click or fill in either DOM order', async () => {
  const dir = await mkdtemp(tmpdir() + '/lukas-unique-');
  let context;
  const engine = createEngine(1, dir, async c => {
    context = c;
    await c.route('**/*', route => route.abort());
  });
  const run = (...schritte) => engine.run('operate', { sitzung: 'local', schritte });
  try {
    assert.equal((await run({ art: 'warte', ms: 1 })).ok, true);
    const page = context.pages().at(-1);
    const click = wahl => ({ art: 'klicke', wahl });
    for (const ids of [['A', 'B'], ['B', 'A']]) {
      await page.setContent(ids.map(id =>
        `<input><button id="${id}" onclick="document.title=this.id">Details</button>`).join(''));
      for (const step of [click('Details'), click('text=Details'), click('button'),
                          { art: 'tippe', wahl: 'input', text: 'sample' }]) {
        const result = await run(step, click('#B'));
        assert.equal(result.ok, false);
        assert.equal(result.schritte.length, 1);
        assert.match(result.schritte[0].info, /Mehrere Treffer/);
        assert.equal(result.schritte[0].reason, 'ambiguous_target');
        assert.equal(await page.title(), '');
        assert.deepEqual(await page.locator('input').evaluateAll(nodes => nodes.map(n => n.value)), ['', '']);
      }
    }
    assert.equal((await run(click('#B'))).ok, true);
    assert.equal(await page.title(), 'B');
  } finally {
    await engine.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('the operator watches, takes over, signs in and hands back without exposing what was typed', async () => {
  const dir = await mkdtemp(tmpdir() + '/lukas-takeover-');
  const login = `<html><head><meta name="viewport" content="width=device-width"></head><body style="margin:0"><script>let n=0;const show=()=>document.title=innerWidth+" "+n;addEventListener("load",show);addEventListener("resize",()=>{if(innerWidth===last)n++;last=innerWidth;show()});let last=innerWidth</script><form onsubmit="event.preventDefault();document.querySelector('#out').textContent='Hello '+mail.value+' '+pw.value;this.hidden=true">
    <label>E-Mail<input id="mail" style="display:block;width:100%;height:80px"></label><input id="pw" type="password" autocomplete="current-password" style="display:block;width:100%;height:80px"><select id="land" style="display:block;width:100%;height:80px"><option>DE</option><option>AT</option></select><button>Go</button></form>
    <button id="pop" onclick="window.open('https://93.184.216.34/popup')">Window</button><div id="out"></div></body></html>`;
  const proxy = await startProxy();
  const engine = createEngine(proxy.address().port, dir, c => c.route('https://93.184.216.34/**', r => r.fulfill({ contentType: 'text/html', body: r.request().url().endsWith('popup') ? '<title>Popup</title><button onclick="window.close()" style="width:100%;height:300px">Done</button>' : login })));
  const s = { sitzung: 'shop' }, control = (...eingaben) => engine.run('control', { ...s, eingaben });
  const operate = (...schritte) => engine.run('operate', { ...s, schritte });
  try {
    assert.deepEqual(await engine.run('watch', s), { ok: true, offen: false }, 'Watching never opens a session');
    assert.equal((await operate({ art: 'oeffne', url: 'https://93.184.216.34/' })).ok, true);
    let v = await engine.run('watch', s);
    assert.equal(v.breite, 1440); assert.ok(v.bild); assert.equal(v.uebernommen, false); assert.equal(v.feld, null);
    assert.equal((await engine.run('watch', { ...s, stand: v.stand })).gleich, true);
    assert.deepEqual(await control({ art: 'klick', x: .5, y: .5 }), { ok: false, abgelaufen: true }, 'No input without a takeover');

    v = await engine.run('takeover', { ...s, an: true, breite: 390, hoehe: 600 });
    assert.equal(v.breite, 390); assert.equal(v.uebernommen, true);
    // Looking must not disturb the page: phone width stays, and no picture makes it lay itself out again.
    await Promise.all(Array.from({ length: 6 }, () => engine.run('watch', s)));
    v = await engine.run('watch', s); const jpeg = Buffer.from(v.bild, 'base64'); let at = 2; while (jpeg[at + 1] < 0xc0 || jpeg[at + 1] > 0xc2) at += 2 + jpeg.readUInt16BE(at + 2);
    assert.equal(jpeg.readUInt16BE(at + 7), 780, 'Twice the pixels for a phone');
    v = await engine.run('watch', s); assert.match(v.titel, /^390 [01]$/);
    assert.deepEqual(await operate({ art: 'klicke', wahl: '#pop' }), { ok: false, uebernommen: true }, 'Lukas waits');

    v = await control({ art: 'klick', x: .5, y: 50 / 600 }); assert.equal(v.feld.name, 'E-Mail'); assert.equal(v.feld.geheim, false);
    await Promise.all(['me@', 'example', '.com'].map(text => control({ art: 'text', text })));
    v = await control({ art: 'taste', taste: 'Tab' }); assert.equal(v.feld.geheim, true);
    await control({ art: 'text', text: 'typed-' }); await control({ art: 'text', text: '"secret-77' });
    v = await control({ art: 'taste', taste: 'Tab' }); assert.deepEqual(v.feld.optionen, ['DE', 'AT']);
    v = await control({ art: 'waehle', index: 1 }); assert.equal(v.feld.gewaehlt, 1);
    assert.equal((await control({ art: 'taste', taste: 'F12' })).fehler, 'Eingabe nicht ausgeführt.');
    await control({ art: 'taste', taste: 'Shift+Tab' }, { art: 'taste', taste: 'Enter' });
    v = await control({ art: 'klick', x: .1, y: 10 / 600 }); assert.equal(v.titel, 'Popup', 'The operator follows a sign-in window');
    v = await control({ art: 'klick', x: .5, y: .2 }); await new Promise(r => setTimeout(r, 200));
    assert.notEqual((await engine.run('watch', s)).titel, 'Popup');
    assert.equal((await control({ art: 'gehe', url: 'http://127.0.0.1/' })).fehler, 'Eingabe nicht ausgeführt.');

    assert.equal((await engine.run('takeover', { ...s, an: false })).ok, true);
    const after = await operate({ art: 'warte', ms: 1 });
    assert.equal(after.ok, true); assert.match(after.text, /Hello me@example\.com \[geschützt\]/);
    assert.equal(after.bild, null); assert.doesNotMatch(JSON.stringify(after), /secret-77/);
    assert.equal((await engine.run('watch', s)).breite, 1440);

    // Taking over in the middle of a plan stops it before the next step.
    const plan = operate({ art: 'warte', ms: 1200 }, { art: 'klicke', wahl: '#pop' });
    await new Promise(r => setTimeout(r, 300)); await engine.run('takeover', { ...s, an: true });
    const stopped = await plan; assert.equal(stopped.ok, false); assert.equal(stopped.schritte.length, 2); assert.match(stopped.schritte[1].info, /übernommen/);
    assert.equal(stopped.bild, undefined);
    assert.equal(stopped.text, undefined);
    await engine.run('takeover', { ...s, an: false });
    const quick = operate({ art: 'warte', ms: 1200 }, { art: 'klicke', wahl: '#pop' });
    await new Promise(r => setTimeout(r, 200));
    await engine.run('takeover', { ...s, an: true });
    await engine.run('takeover', { ...s, an: false });
    const interrupted = await quick;
    assert.equal(interrupted.uebernommen, true);
    assert.equal(interrupted.schritte[1].ok, false);
    assert.equal(interrupted.text, undefined);
    await engine.run('takeover', { ...s, an: true });
    const pending = control({ art: 'scroll', dx: 0, dy: 1 }, { art: 'scroll', dx: 0, dy: 2 });
    await engine.run('takeover', { ...s, an: false });
    await pending;
    assert.equal((await engine.run('watch', s)).uebernommen, false, 'Queued inputs cannot reclaim control');
  } finally { await engine.close(); await new Promise(resolve => proxy.close(resolve)); await rm(dir, { recursive: true, force: true }); }
});

test('amounts match in every common notation and only as a whole', () => {
  for (const text of ['Gesamt 1.234,50 €', '$1,234.50', "CHF 1'234.50", '1 234,50 €', '1234,50']) assert.equal(showsAmount(text, 123450), true, text);
  for (const text of ['24,95 €', 'EUR 24.95.', '(24,95)']) assert.equal(showsAmount(text, 2495), true, text);
  for (const text of ['124,95 €', '24,955', '24,9', '1.024,95', '2495']) assert.equal(showsAmount(text, 2495), false, text);
  for (const text of ['25 €', '25,00', '25,-']) assert.equal(showsAmount(text, 2500), true, text);
  for (const text of ['25,50', '1.25', '325 €', '250']) assert.equal(showsAmount(text, 2500), false, text);
});
test('wallet values only reach their own website, and a card only the approved shop and amount', async () => {
  const dir = await mkdtemp(tmpdir() + '/lukas-wallet-'), secret = 'pa"ss\\word-9', card = '4242424242424242';
  const login = '<input id="user"><input id="pw" type="password"><select id="land"><option value="DE">Deutschland</option><option value="AT">Österreich</option></select><button onclick="out.textContent=user.value+\' \'+pw.value+\' \'+land.value">Go</button><div id="out"></div>';
  const checkout = amount => `<p>Gesamt ${amount} €</p><iframe src="https://pay.example.net/card" style="width:400px;height:200px"></iframe><button id="pay" onclick="done.textContent='Bezahlt'">Kaufen</button><div id="done"></div>`;
  const pages = { 'www.reddit.example/': login, 'reddit.example.evil.example/': login, 'shop.example/kasse': checkout('24,95'), 'shop.example/teurer': checkout('249,50'), 'other.example/kasse': checkout('24,95'),
    'pay.example.net/card': '<input id="number" oninput="echo.textContent=value.replace(/(.{4})/g,\'$1 \')"><input id="cvc"><div id="echo"></div>' };
  const proxy = await startProxy();
  const originalProviders = process.env.LUKAS_WALLET_PAYMENT_FRAMES;
  process.env.LUKAS_WALLET_PAYMENT_FRAMES = JSON.stringify({ 'shop.example': ['https://pay.example.net'] });
  let active;
  const engine = createEngine(proxy.address().port, dir, c => (active = c, c.route('**/*', r => { const u = new URL(r.request().url()); const body = pages[u.host + u.pathname]; return body ? r.fulfill({ contentType: 'text/html; charset=utf-8', body: '<meta charset="utf-8">' + body }) : r.abort(); })), async () => {});
  const run = (sitzung, tresor, ...schritte) => engine.run('operate', { sitzung, tresor, schritte });
  const account = { BENUTZER: { wert: 'issa', domain: 'www.reddit.example', offen: true }, PASSWORT: { wert: secret, domain: 'www.reddit.example', passwort: true } };
  const visa = domain => ({ KARTE_1_NUMMER: { wert: card, domain, rahmen: true, cent: 2495, waehrung: 'EUR' }, KARTE_1_PRUEFZIFFER: { wert: '123', domain, rahmen: true, cent: 2495, waehrung: 'EUR' } });
  const open = url => ({ art: 'oeffne', url }), type = (wahl, text) => ({ art: 'tippe', wahl, text }), pay = [type('#number', '{{KARTE_1_NUMMER}}'), type('#cvc', '{{KARTE_1_PRUEFZIFFER}}'), { art: 'klicke', wahl: '#pay' }];
  try {
    let r = await run('a', account, open('https://www.reddit.example/'), type('#user', '{{BENUTZER}}'), type('#pw', '{{PASSWORT}}'), { art: 'waehle', wahl: '#land', wert: 'Österreich' }, { art: 'klicke', wahl: 'button' });
    assert.equal(r.ok, true); assert.ok((await active.pages().at(-1).locator('#out').textContent()) === 'issa ' + secret + ' AT');
    assert.equal(r.text, '[geschützt]'); assert.equal(r.bild, null); assert.ok(!r.text.includes('word-9'));
    r = await run('b', account, open('https://reddit.example.evil.example/'), type('#pw', '{{PASSWORT}}'));
    assert.equal(r.ok, false); assert.match(r.schritte[1].info, /gehören zu www\.reddit\.example/);
    r = await run('b', account, open('https://www.reddit.example/'), type('#user', '{{PASSWORT}}')); assert.match(r.schritte[1].info, /nur in ein Passwortfeld/);
    r = await run('c', account, open('https://www.reddit.example/?q={{PASSWORT}}'));
    assert.equal(r.ok, false); assert.equal(r.schritte, undefined, 'Nothing ran');

    r = await run('d', visa('shop.example'), open('https://shop.example/kasse'), ...pay);
    assert.equal(r.ok, false);
    assert.deepEqual(r.schritte.map(step => step.ok), [true,true,true,false]);
    assert.match(r.schritte.at(-1).info, /Nutzer/);
    const page = active.pages().at(-1);
    const provider = page.frame({ url: 'https://pay.example.net/card' });
    assert.ok((await provider.locator('#number').inputValue()) === card);
    assert.ok((await provider.locator('#cvc').inputValue()) === '123');
    assert.equal(await page.locator('#done').textContent(), '');
    assert.equal(r.text, '[geschützt]');
    assert.equal(r.bild, null);
    assert.doesNotMatch(JSON.stringify(r), /4242/);
    r = await run('higher', visa('shop.example'), open('https://shop.example/teurer'), ...pay);
    assert.equal(r.ok, false); assert.match(r.schritte[1].info, /Betrag steht nicht/); assert.doesNotMatch(r.text, /Bezahlt/);
    r = await run('foreign', visa('shop.example'), open('https://other.example/kasse'), ...pay);
    assert.equal(r.ok, false); assert.match(r.schritte[1].info, /nur für shop\.example/);

    await engine.run('operate', { sitzung: 'e', schritte: [open('https://www.reddit.example/')] });
    await engine.run('takeover', { sitzung: 'e', an: true }); const put = (domain, wert = secret) => engine.run('control', { sitzung: 'e', eingaben: [{ art: 'klick', x: .15, y: .025 }, { art: 'einsetzen', wert, domain, passwort: true }] });
    assert.match((await put('other.example')).fehler, /gehören nicht zu dieser Seite/); assert.equal((await put('www.reddit.example')).fehler, undefined);
    await engine.run('takeover', { sitzung: 'e', an: false }); r = await run('e', {}, { art: 'klicke', wahl: 'button' }); assert.equal(r.text, '[geschützt]');
    assert.ok((await active.pages().at(-1).locator('#out').textContent()).includes(secret)); assert.ok(!JSON.stringify(r).includes('word-9'));
  } finally {
    if (originalProviders === undefined) delete process.env.LUKAS_WALLET_PAYMENT_FRAMES;
    else process.env.LUKAS_WALLET_PAYMENT_FRAMES = originalProviders;
    await engine.close(); await new Promise(resolve => proxy.close(resolve)); await rm(dir, { recursive: true, force: true }); }
});
test('read-only pages work even if the persistent profile store is unavailable', async () => {
  const dir = await mkdtemp(tmpdir() + '/lukas-read-');
  const proxy = await startProxy();
  const url = 'https://93.184.216.34/';
  const engine = createEngine(proxy.address().port, dir, ctx => ctx.route(url, route =>
    route.fulfill({ contentType: 'text/html', body: '<body><script>document.body.textContent=localStorage.visited || "first visit"; localStorage.visited="seen";</script></body>' })));
  try {
    await writeFile(dir + '/profiles', 'unavailable');
    for (let i = 0; i < 2; i++) {
      const result = await engine.run('render', { url });
      assert.equal(result.ok, true);
      assert.match(result.text, /first visit/);
    }
    assert.deepEqual(await readdir(dir), ['profiles']);
    // Never silently downgrade a named login session to a temporary one.
    assert.equal((await engine.run('operate', { sitzung: 'user', schritte: [{art:'oeffne', url}] })).ok, false);
  } finally {
    await engine.close();
    await new Promise(resolve => proxy.close(resolve));
    await rm(dir, {recursive:true, force:true});
  }
});

test('a verification prompt needs a person, without reading any response or interacting',async()=>{
  const page=(count,title)=>({locator:()=>({count:async()=>count}),title:async()=>title});
  assert.equal(await humanCheck(page(1,'Apply')),true);
  assert.equal(await humanCheck(page(0,'Verify you are human')),true);
  assert.equal(await humanCheck(page(0,'Apply')),false);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { publicTarget, startProxy } from './proxy.mjs';
import { createEngine, extractSearchResults } from './engine.mjs';
import { chromium } from 'playwright';
import { startServer } from './server.mjs';

test('network validation rejects internal, mapped, rebinding and non-web destinations',async()=>{
  for(const url of ['http://127.0.0.1','http://2130706433','http://10.0.0.1','http://169.254.169.254','http://[::1]','http://[::ffff:7f00:1]','http://[fd00::1]','http://[2002:7f00:1::]','file:///etc/passwd','https://user:password@example.com','https://example.com:22']) await assert.rejects(()=>publicTarget(url));
  await assert.rejects(()=>publicTarget('https://mixed.example',async()=>[{address:'93.184.216.34'},{address:'127.0.0.1'}]));
  let calls=0;const target=await publicTarget('https://public.example',async()=>{calls++;return[{address:'93.184.216.34'}];});
  assert.equal(target.address,'93.184.216.34');assert.equal(calls,1);
});

test('RPC requires authentication and does not execute malformed requests',async()=>{
  const dir=await mkdtemp(tmpdir()+'/lukas-rpc-');let calls=0;
  const app=await startServer({token:'x'.repeat(40),port:0,dataDir:dir,engine:{ready:async()=>{},close:async()=>{},run:async()=>{calls++;return{ok:true};}}});
  try{
    const url=`http://localhost:${app.server.address().port}`;
    assert.equal((await fetch(url+'/operate',{method:'POST',body:'{}'})).status,401);
    assert.equal((await fetch(url+'/healthz')).status,200);
    assert.equal((await fetch(url+'/operate',{method:'POST',headers:{authorization:'Bearer '+'x'.repeat(40)},body:'[]'})).status,400);
    assert.equal(calls,0);
    assert.equal((await fetch(url+'/render',{method:'POST',headers:{authorization:'Bearer '+'x'.repeat(40)},body:'{}'})).status,200);
    assert.equal(calls,1);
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

test('restricted Chromium submits only the approved fields to an owned form and refuses redirects',async()=>{
 const {restrictedPage}=await import('./restricted.mjs');
 const {createServer}=await import('node:http');
 const received=[];
 const site=createServer(async(req,res)=>{
   res.setHeader('content-type','text/html');
   if(req.url==='/moved'){res.writeHead(307,{Location:'/unapproved'});return res.end();}
   if(req.url==='/unapproved')received.push('redirect');
   if(req.method==='POST'){
    let data='';for await(const chunk of req)data+=chunk;
    received.push(data);return res.end('<body><strong>Gespeichert</strong></body>');
   }
   res.end('<form action="/receipt" method="post"><input name="report"><button type="submit">OK</button></form>');
 });
 await new Promise(resolve=>site.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE_PATH||undefined});
 const url='http://127.0.0.1:'+site.address().port+'/';
 const form={endpoint:url+'receipt',values:{report:'pr38-verification.md'},success:'Gespeichert'};
 try{
   const next=()=>browser.newPage({javaScriptEnabled:false,serviceWorkers:'block'});
   const page=await next();
   assert.deepEqual(await restrictedPage(page,{url,form}),{status:200,confirmed:true});
   const screenshot=await page.screenshot({type:'jpeg'});
   assert.ok(screenshot.length>1000);
   if(process.env.LUKAS_FORM_EVIDENCE)await (await import('node:fs/promises')).writeFile(process.env.LUKAS_FORM_EVIDENCE,screenshot);
   await assert.rejects(restrictedPage(await next(),{url,form:{...form,endpoint:url+'other'}}));
   await assert.rejects(restrictedPage(await next(),{url:url+'moved'}));
   assert.deepEqual(received,['report=pr38-verification.md']);
 }finally{await browser.close();site.close();}
});

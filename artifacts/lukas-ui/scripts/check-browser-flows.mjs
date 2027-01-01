// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import http from 'node:http';
import {readFile,mkdir} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {chromium} from 'playwright';
const root=resolve('artifacts/lukas-ui/dist/public');
const server=http.createServer(async(req,res)=>{
  try{let file=resolve(root,'.'+decodeURIComponent(new URL(req.url,'http://localhost').pathname));if(!file.startsWith(root+'/'))file=resolve(root,'index.html');if(!extname(file))file=resolve(root,'index.html');
    const data=await readFile(file);res.setHeader('Content-Type',({'.js':'text/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml','.gif':'image/gif','.png':'image/png','.woff2':'font/woff2'})[extname(file)]??'application/octet-stream');res.end(data);
  }catch{res.writeHead(404);res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let browser;
try{
  browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXECUTABLE_PATH || undefined});
  const page=await browser.newPage({locale:'de-DE',viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>localStorage.setItem('lukas_token','local-browser-fixture'));
  let next=40,creates=0;const convos=[];const sent=[];let exportsRequested=0,stops=0;
  await page.route('**/api/**',async route=>{
    const req=route.request(),u=new URL(req.url());let body={};
    if(/\/healthz?$/.test(u.pathname))body={status:'ok'};
    if(u.pathname.endsWith('/stop'))stops++;
    if(u.pathname.endsWith('/conversations')){
      if(req.method()==='POST'){creates++;body={id:++next,title:'Browsergespräch '+next,createdAt:new Date().toISOString(),messages:[]};convos.push(body);}
      else body=convos;
    }
    const match=u.pathname.match(/\/conversations\/(\d+)(\/messages)?$/);
    if(match){const c=convos.find(c=>c.id===Number(match[1]));if(!c)return route.fulfill({status:404,json:{error:'missing'}});
      if(match[2]){
        const content=req.postDataJSON().content;sent.push({id:c.id,content});
        if(content==='fixture offline')return route.fulfill({status:503,json:{error:'Senden im Test abgewiesen'}});
        c.messages.push({id:sent.length*2,role:'user',content,createdAt:new Date().toISOString()});
        if(content==='fixture reconnect'){
          // The server accepted the prompt, then the SSE stream ended without done.
          c.laeuft=true;
          return route.fulfill({contentType:'text/event-stream',
            body:'data: '+JSON.stringify({savedMessageId:c.messages.at(-1).id})+'\n\n'});
        }
        const steps=content==='fixture frage'?[{tool:'frage_betreiber',input:'{}',ok:true,ms:1,result:JSON.stringify({surface:'lukas-rueckfrage',id:'fixture-question',conversationId:c.id,fragen:[{frage:'Welche Variante?',optionen:['Erste','Zweite']}]})}]:[];
        const answer={id:sent.length*2+1,role:'assistant',content:steps.length?'Welche Variante?':'Gespeicherte Testantwort',createdAt:new Date().toISOString(),steps};c.messages.push(answer);
        return route.fulfill({contentType:'text/event-stream',body:`${steps.map(step=>'data: '+JSON.stringify({step})+'\n\n').join('')}data: ${JSON.stringify({content:answer.content})}\n\ndata: {"done":true}\n\n`});
      }body=c;
    }
    if(u.pathname.endsWith('/media/export')) {
      exportsRequested++;
      if(req.postDataJSON().url==="https://youtu.be/abcdefghijk?si=test") return route.fulfill({status:422,json:{code:"NO_DIRECT_TRACK"}});
      assert.deepEqual(req.postDataJSON(),{format:"mp3",url:"https://youtu.be/abcdefghijk",authorized:true});
      return route.fulfill({headers:{"content-type":"audio/mpeg","content-disposition":'attachment; filename="lukas-media.mp3"',"content-length":"3"},body:Buffer.from([1,2,3])});
    }
    const review=u.pathname.match(/^\/api\/lukas\/aktionen\/chat\/(\d+)$/);
    if(review) {
      assert.equal(req.method(),'GET');
      assert.ok(convos.some(c=>c.id===Number(review[1])));
      body=[];
    }
    if(u.pathname.includes('/attachments/'))body=[];
    if(u.pathname.endsWith('/wartet'))body={meldungen:[],freigaben:[],gesamt:{meldungen:0,freigaben:0}};
    return route.fulfill({json:body});
  });
  const base=`http://127.0.0.1:${server.address().port}`;
  await page.route(url=>new URL(url).origin!==base,route=>route.abort());
  await page.goto(base);await page.getByRole('textbox',{name:'Frage an Lukas'}).fill('Hero-Anfrage vollständig');await page.getByRole('button',{name:'Senden',exact:true}).click();
  await page.getByRole('textbox',{name:'Nachricht an Lukas'}).waitFor();await page.getByText('Gespeicherte Testantwort',{exact:true}).waitFor();
  assert.equal(creates,1);assert.equal(sent.length,1);assert.equal(sent[0].content,'Hero-Anfrage vollständig');
  const composer=page.getByRole('textbox',{name:'Nachricht an Lukas'});
  await composer.fill('https://youtu.be/abcdefghijk Kannst du das Video downloaden und in MP3 konvertieren?');
  const media=page.getByRole('region',{name:'Medienexport'});
  await media.waitFor();
  assert.equal(exportsRequested,0);
  for (const [width,height] of [[390,844],[320,520],[1280,790]]) {
    await page.setViewportSize({width,height});
    await page.waitForTimeout(100);
    const box=await media.boundingBox();
    assert.ok(box && box.x>=0 && box.x+box.width<=width+1 && box.y>=0 && box.y+box.height<=height,'Media controls stay in view');
    assert.equal(await media.evaluate(el=>el.scrollWidth>el.clientWidth+1),false);
  }
  await page.setViewportSize({width:390,height:844});
  await composer.fill('https://youtu.be/abcdefghijk probier nochmal');
  await media.waitFor();
  assert.equal(await media.locator('select').inputValue(), 'original');
  assert.equal(exportsRequested,0);
  await media.locator('select').selectOption('mp3');
  await media.getByRole('button',{name:'MP3 erstellen'}).tap();
  const link=media.getByRole('link',{name:/Datei sichern/});
  await link.waitFor();
  const downloaded=page.waitForEvent('download');
  await link.tap();
  assert.equal((await downloaded).suggestedFilename(),'lukas-media.mp3');
  assert.equal(exportsRequested,1);
  assert.equal(sent.length,1);
  await media.getByRole('button',{name:'Export schließen'}).tap();
  assert.equal(await composer.inputValue(),'');
  console.log('PASS mobile media export: one click, no model, private file download and no horizontal overflow');
  await page.setViewportSize({width:320,height:520});
  await composer.fill("https://youtu.be/abcdefghijk?si=test MP3");
  await media.getByRole('button',{name:'MP3 erstellen'}).tap();
  await media.getByText('Eigenes Video auswählen').waitFor();
  assert.equal(await media.evaluate(el=>el.scrollWidth>el.clientWidth+1),false);
  const picked=page.waitForEvent('filechooser');
  await media.getByText('Eigenes Video auswählen').tap();
  await (await picked).setFiles([]);
  assert.equal(sent.length,1);
  assert.equal(exportsRequested,2);
  assert.equal(await composer.inputValue(),"https://youtu.be/abcdefghijk?si=test MP3");
  await composer.fill('');
  await page.setViewportSize({width:390,height:844});
  console.log("PASS missing track opens the mobile video picker and preserves the draft on cancel");
  const home=()=>page.getByRole('navigation',{name:'Schnellnavigation'}).getByRole('link',{name:'Home',exact:true}).click();
  const tool=async label=>{await page.getByRole('button',{name:/^Werkzeuge/}).click();await page.getByRole('dialog').getByRole('link',{name:label,exact:true}).click();await page.getByRole('dialog').waitFor({state:'hidden'});assert.notEqual(await page.evaluate(()=>document.body.style.pointerEvents),'none');};
  // Home leads back to the open conversation, and from there to the start page.
  for(let i=0;i<5;i++){await tool('Einstellungen');await home();await page.getByRole('textbox',{name:'Nachricht an Lukas'}).waitFor();}
  await page.getByRole('textbox',{name:'Nachricht an Lukas'}).fill('Entwurf bleibt');await home();await page.getByRole('textbox',{name:'Frage an Lukas'}).waitFor();await home();
  assert.equal(await page.getByRole('textbox',{name:'Nachricht an Lukas'}).inputValue(),'Entwurf bleibt');
  await page.getByRole('textbox',{name:'Nachricht an Lukas'}).fill('fixture frage');await page.getByRole('button',{name:'Senden',exact:true}).click();
  const card=page.getByRole('region',{name:'Lukas hat eine Rückfrage'});
  await card.waitFor();
  const choice=card.getByRole('radiogroup',{name:'Welche Variante?'}).getByRole('radio',{name:/Zweite/});
  await mkdir(resolve('artifacts/lukas-ui/ui-preview'),{recursive:true});
  const questionImage=await page.screenshot({path:resolve('artifacts/lukas-ui/ui-preview/rueckfrage-mobil.png')});
  console.log('UI_QUESTION_IMAGE:'+questionImage.toString('base64'));
  await page.setViewportSize({width:390,height:500});
  // Inline questions scroll with the conversation. The choice must be reachable on a short screen.
  await choice.scrollIntoViewIfNeeded();
  const box=await choice.boundingBox();
  assert.ok(box && box.x>=0 && box.x+box.width<=391 && box.y>=0 && box.y+box.height<=501,'Mobile option fits the viewport');
  const before=sent.length;
  const questionResponse=page.waitForResponse(r=>r.url().endsWith('/messages')&&r.request().method()==='POST');
  await choice.tap();
  assert.ok((await questionResponse).ok());
  await card.waitFor({state:'hidden'});
  await page.setViewportSize({width:390,height:844});
  assert.equal(sent.length,before+1);
  assert.equal(sent.at(-1).id,sent[0].id);
  assert.equal(sent.at(-1).content,'Antwort auf deine Rückfrage:\n1. Antwort: Zweite');
  await page.getByRole('textbox',{name:'Nachricht an Lukas'}).fill('fixture offline');await page.getByRole('button',{name:'Senden',exact:true}).click();await page.getByText('Senden im Test abgewiesen',{exact:true}).waitFor();
  assert.equal(await page.getByRole('textbox',{name:'Nachricht an Lukas'}).inputValue(),'fixture offline');assert.deepEqual(errors,[]);
  const beforeReconnect=sent.length;
  await composer.fill('fixture reconnect');
  await page.getByRole('button',{name:'Senden',exact:true}).tap();
  const waiting=page.getByText('Verbindung war weg',{exact:true});
  await waiting.waitFor();
  await page.context().setOffline(true);
  await page.waitForFunction(()=>!navigator.onLine);
  const chat=convos.find(c=>c.id===sent.at(-1).id);
  chat.messages.push({id:chat.messages.at(-1).id+1,role:'assistant',content:'Antwort nach Netzwechsel',createdAt:new Date().toISOString()});
  chat.laeuft=false;
  await page.context().setOffline(false);
  const recovered=page.getByText('Antwort nach Netzwechsel',{exact:true});
  await recovered.waitFor();
  await waiting.waitFor({state:'hidden'});
  assert.equal(await recovered.count(),1);
  assert.equal(sent.length,beforeReconnect+1);
  assert.equal(stops,0);
  assert.deepEqual(errors,[]);
  console.log('PASS mobile reconnect: truncated SSE, offline/online, one stored reply, no replay or stop.');
  console.log('PASS mobile browser: Hero creates/sends once, same-route menu closes, navigation unlocks, drafts survive routes, structured answers reach same chat and rejected sends preserve input. No model calls.');
}finally{await browser?.close();await new Promise(r=>server.close(r));}

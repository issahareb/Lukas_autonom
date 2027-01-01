// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import http from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {chromium} from 'playwright';

// Runs only against a loopback static build with intercepted synthetic API data.
// No provider, production API, real credentials, emails, calls or media requests.
const root=resolve('artifacts/lukas-ui/dist/public'),stamp='2026-11-10T12:00:00Z';
const results=[],unexpected=new Set();
const server=http.createServer(async(req,res)=>{
  try{let file=resolve(root,'.'+decodeURIComponent(new URL(req.url,'http://localhost').pathname));
    if(!file.startsWith(root+'/')||!extname(file))file=resolve(root,'index.html');
    res.setHeader('Content-Type',({'.js':'text/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml','.png':'image/png','.gif':'image/gif','.woff2':'font/woff2'})[extname(file)]??'application/octet-stream');res.end(await readFile(file));
  }catch{res.writeHead(404);res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base=`http://127.0.0.1:${server.address().port}`;
let browser;
const check=async(name,fn)=>{const start=Date.now();try{await fn();results.push({name,ok:true,ms:Date.now()-start});console.log('PASS '+name);}catch(e){results.push({name,ok:false,ms:Date.now()-start,error:String(e.message).slice(0,1500)});console.log('FAIL '+name+': '+String(e.message).split('\n').slice(0,8).join('\n    '));}};
const status={mood:'focused',energy:'normal',obsession:'Synthetic audit',note:'',activeGoalsCount:0,memoriesCount:0,lastActive:stamp};
async function fixture(viewport,fail=[],locale='de-DE'){
  const context=await browser.newContext({viewport,locale});
  await context.addInitScript(()=>localStorage.setItem('lukas_token','synthetic-local-audit'));
  const page=await context.newPage(),errors=[],writes=[];
  page.on('pageerror',e=>errors.push(e.message));
  const memories=[],goals=[];let next=100;
  await page.route('**/api/**',async route=>{
    const req=route.request(),u=new URL(req.url()),path=u.pathname,method=req.method();let data;
    if(method!=='GET')writes.push({path,method,body:req.postDataJSON()});
    if(fail.some(s=>path.endsWith(s)))return route.fulfill({status:503,json:{error:'Synthetic service unavailable'}});
    if(path==='/api/healthz'||path==='/api/readyz')data={status:'ok'};
    else if(path==='/api/lukas/status')data=status;
    else if(path==='/api/lukas/dashboard')data={status,recentDiary:[],recentMemories:[],activeGoals:[],mediaJobs:[],recentEmotions:[],character:null};
    else if(path==='/api/lukas/memories'){
      if(method==='POST'){data={...req.postDataJSON(),id:++next,createdAt:stamp};memories.push(data);}
      else data=memories.filter(m=>!u.searchParams.get('search')||m.content.includes(u.searchParams.get('search')));
    }else if(/^\/api\/lukas\/memories\/\d+$/.test(path)){const i=memories.findIndex(m=>m.id===Number(path.split('/').at(-1)));if(method==='DELETE'&&i>=0)memories.splice(i,1);return route.fulfill({status:204});}
    else if(path==='/api/lukas/goals'){
      if(method==='POST'){data={...req.postDataJSON(),id:++next,status:'active',progress:'',origin:'operator',steps:[],questions:[],createdAt:stamp,updatedAt:stamp,doneWhen:'',evidence:'',planText:null,nextRun:null,lastRun:null,running:false};goals.push(data);}else data=goals;
    }else if(/^\/api\/lukas\/goals\/\d+$/.test(path)){const i=goals.findIndex(g=>g.id===Number(path.split('/').at(-1)));if(method==='DELETE'){goals.splice(i,1);return route.fulfill({status:204});}data=Object.assign(goals[i],req.postDataJSON());}
    else if(/^\/api\/lukas\/goals\/\d+\/reports$/.test(path)||['/api/lukas/agents','/api/lukas/groups'].includes(path))data=[];
    else if(path==='/api/lukas/diary')data=[{id:1,content:'Synthetic diary entry',mood:'focused',energy:'normal',createdAt:stamp}];
    else if(['/api/lukas/approvals','/api/lukas/proposals','/api/lukas/meldungen','/api/lukas/debug-log','/api/higgsfield/jobs','/api/anthropic/conversations'].includes(path))data=[];
    else if(path==='/api/lukas/skills')data=[];
    else if(path==='/api/lukas/firmenwissen/quellen')data={quellen:[
      {url:'https://example.org/leistungen/'+'webentwicklung-'.repeat(8),kind:'site',text:'Webentwicklung und Suchmaschinenoptimierung.',checkedAt:Date.parse(stamp),loadedAt:Date.parse(stamp),changedAt:Date.parse(stamp),error:null},
      {url:'https://github.com/example',kind:'github',text:'',checkedAt:Date.parse(stamp),loadedAt:null,changedAt:null,error:'HTTP 503'},
    ]};
    else if(path==='/api/lukas/firmenwissen')data={eintraege:[]};
    else if(path==='/api/lukas/modelle')data={anbieter:[],plaetze:[],wahl:{}};
    else if(path==='/api/lukas/ki/zugaenge')data={zugaenge:[],vorlagen:[],tresor:false};
    else if(path==='/api/lukas/betrieb')data={
      betrieb:{herzschlagMin:30,ruhetaktMin:0,premium:"fragen"},
      herzschlag:{minuten:30,quelle:'dashboard'},ruhetakt:{minuten:0,quelle:'dashboard'},premiumKandidaten:{}
    };
    else if(path==='/api/lukas/work-budget')data={status:'available',separateAccount:false,monthlyUsd:20,dailyUsd:2,suggestedUsd:20,spentUsd:4.2,heldUsd:.35,todayUsd:.8,remainingUsd:15.45,limitedBy:null,resetsAt:'2027-01-01T00:00:00.000Z',waitingJobs:0,pricesChecked:'2026-12-22',rates:{},models:[{id:'openai:synthetic-model-with-a-long-name-2026-12-22',basis:'fallback',inputUsd:10,outputUsd:50}]};
    else if(path==='/api/lukas/notstopp')data={aktiv:false,grund:'',geaendertAt:null,startsperre:null};
    else if(path==='/api/lukas/aktionen')data=[];
    else if(path==='/api/lukas/wartet')data={meldungen:[],freigaben:[],gesamt:{meldungen:0,freigaben:0}};
    else if(path==='/api/lukas/mcp')data={servers:[],callbackUrl:''};
    else if(path==='/api/plugins')data={setup:{google:{source:'missing',revision:0},'google-ads':{source:'missing',revision:0},'meta-ads':{source:'missing',revision:0},callback:base+'/api/plugins/google/callback'},registry:true,servers:[],plugins:['gmail','drive','google-ads','meta-ads','higgsfield'].map(id=>({id,ready:false,connected:false,revision:0,lastRead:null,pending:null,rule:null})),vault:true,studioTools:[],studioEnv:false,writes:false,watching:false,cap:null,actions:[]};
    else if(path==='/api/lukas/plugin-use')data={plugins:[{id:'notion',reason:'used',count:4},{id:'calendar',reason:'mentioned',count:3},{id:'canva',reason:'goal',count:1}],ready:['mail','phone']};
    else if(path==='/api/lukas/wallet')data={bereit:true,code:false,browser:true,eintraege:[]};
    else if(path==='/api/lukas/zugaenge')data={bereit:true,zugaenge:[]};
    else if(path==='/api/lukas/telefon')data={nummern:[],anrufe:[],anbieter:'telnyx',bereit:{webhook:true,anrufen:true}};
    else if(path==='/api/telefon/anfragen')data={rows:[],total:0,limit:20,offset:0};
    else if(path.includes('rueckruf'))data=[];
    else if(path==='/api/lukas/gehirn')data={stand:stamp,zahlen:{},knoten:[],kanten:[]};
    else if(path==='/api/lukas/kennzahlen')data={reihe:[],auffaelligkeiten:[],jetzt:{freigabenOffen:0,meldungenOffen:0},schlechtesteWerkzeuge:[]};
    else if(path==='/api/lukas/prompt-suggestions')data={pending:false,suggestions:[{kind:'pulls',subject:'beispiel/ein-besonders-langer-name-fuer-ein-repository-mit-vielen-worten',count:2},{kind:'connection',subject:'Kalender',purpose:'calendar'}]};
    else if(path==='/api/lukas/verbrauch')data={stand:stamp,tageswerte:[],modelle:[],liveModelle:[]};
    else if(path==='/api/lukas/limits')data={now:stamp,plan:null,credits:[{id:'openai',name:'OpenAI',leftUsd:18.33,leftPercent:91,totalUsd:20,spentUsd:1.67,basis:'entered',asOf:stamp},{id:'anthropic',name:'Anthropic (Claude)',leftUsd:null,leftPercent:null,totalUsd:null,spentUsd:null,basis:null,asOf:null}],today:{usd:1.24,tokens:1600000,cachedPercent:43,calls:12,unpriced:0,since:stamp},running:[]};
    else if(path==='/api/lukas/einrichtung')data={eingerichtet:true,profil:{name:'Anna Beispiel',art:'privat',eingerichtet:true},urheber:{name:'Urheber',portfolio:'https://example.org',portfolioKurz:'example.org',zeile:'Entwickelt von Urheber'},anbieter:[],bereiche:[],firmenwissen:0,telefon:{eingerichtet:false}};
    else if(path==='/api/lukas/websites')data={websites:[{domain:'beispiel.de',art:'eigen'}]};
    else if(path==='/api/lukas/websites/analytics')data={site:'beispiel.de',days:7,fetchedAt:stamp,summary:{active:0,sessions:0,views:0,seconds:0,depth:0},pages:[],clicks:[],sections:[],scroll:[],forms:[],devices:[],referrers:[],exits:[],recent:[]};
    else if(path==='/api/lukas/websites/stream')return route.fulfill({status:503,json:{error:'Synthetic stream unavailable'}});
    else if(path.includes('/verbrauch/fallstudie')||path.includes('/websites/extern/analytics'))return route.fulfill({status:503,json:{error:'Synthetic analytics unavailable'}});
    else if(path==='/api/higgsfield/models')data={image:[],video:[]};
    else {unexpected.add(path);return route.fulfill({status:404,json:{error:'Unspecified audit fixture'}});}
    return route.fulfill({json:data});
  });
  // Block any external requests even if a component tries an unexpected service.
  await page.route(url=>new URL(url).origin!==base,route=>route.abort());
  return {context,page,errors,writes};
}
// Explicit expected headings are independent of the translation dictionary.
const routes=[
  ['/','Was bewegen wir heute?','What shall we work on today?'],
  ['/chat','Gespräche','Conversations'],
  ['/memory','Gedächtnis','Memory'],
  ['/goals','Ziele','Goals'],
  ['/agents','Agenten','Agents'],
  ['/diary','Tagebuch','Journal'],
  ['/studio','Studio','Studio'],
  ['/approvals','Freigaben','Approvals'],
  ['/meldungen','Meldungen','Notifications'],
  ['/proposals','Vorschläge','Suggestions'],
  ['/mcp','Verbindungen','Connections'],
  ['/plugins','Plugins','Plugins'],
  ['/telefon','Telefon','Phone'],
  ['/telefonanfragen','Telefonanfragen','Phone inquiries'],
  ['/gehirn','Gehirn','Brain'],
  ['/kennzahlen','Kennzahlen','Metrics'],
  ['/websites','Websites','Websites'],
  ['/wallet','Wallet','Wallet'],
  ['/diagnostics','Diagnose','Diagnostics'],
  ['/skills','Skills','Skills'],
  ['/firmenwissen','Firmenwissen','Company knowledge'],
  ['/einstellungen','Einstellungen','Settings'],
];
try{
  // Keep the software renderer for WebGL only. Compositing the entire
  // desktop in SwiftShader can stall ordinary form interactions on CI.
  browser=await chromium.launch({headless:true,executablePath:process.env.AUDIT_CHROMIUM||undefined,
    args:['--no-sandbox','--use-angle=swiftshader-webgl','--enable-unsafe-swiftshader']});
  await check("Home widgets wrap long text inside the scrollable phone viewport and desktop columns", async () => {
    const {page,context,errors}=await fixture({width:390,height:844});
    try {
      const focus = "Die vollständige Projektliste mit allen Prüfergebnissen und der jeweiligen Herkunft der Dokumente überprüfen. " + "Projektplan".repeat(12);
      const note = "Anfrage zum Liefertermin und zu den voraussichtlichen Kosten. ".repeat(9);
      await page.route("**/api/lukas/dashboard", route => route.fulfill({ json: {
        status:{...status, obsession:focus}, recentDiary:[],recentMemories:[],
        activeGoals:[{id:7,title:"Project".repeat(36),progress:focus}],mediaJobs:[],recentEmotions:[],character:null
      } }));
      await page.route("**/api/lukas/status", route => route.fulfill({json:{...status,obsession:focus}}));
      await page.route("**/api/telefon/anfragen**", route => route.fulfill({ json:{
        rows:[{zusammenfassung:note, created_at:stamp}],total:33,limit:20,offset:0
      }}));
      // The deck of suggestions is an optional widget; long text must fit there too.
      await page.addInitScript(() => localStorage.setItem("lukas.home.widgets.v1", JSON.stringify(["suggestions","focus","phone","website","usage","goals","memory"])));
      await page.goto(base);
      await page.locator(".home-focus h3").filter({hasText:focus}).waitFor({timeout:6000});
      await page.locator(".kachel-zitat").waitFor({timeout:5000});
      await page.evaluate(()=>document.fonts.ready);
      const assertLayout = async (width, columns) => {
        await page.setViewportSize({width,height:844});
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
        const layout = await page.evaluate(() => {
          const grid = document.querySelector(".personal-grid");
          const scroll = grid.closest(".app-scroll");
          const bounds = scroll.getBoundingClientRect();
          const cards = [...grid.children];
          const elements = [document.documentElement,scroll,grid,...cards,...grid.querySelectorAll(".home-focus h3,.home-goal-copy,.home-goal-copy > *")];
          const overflow = elements.filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.className || el.tagName);
          const displaced = cards.filter(el=>{
            const rect=el.getBoundingClientRect();
            return rect.left < bounds.left - 1 || rect.right > bounds.right + 1;
          }).map(el=>el.className);
          return {overflow,displaced,columns:getComputedStyle(grid).gridTemplateColumns.split(" ").length};
        });
        assert.deepEqual(layout,{overflow:[],displaced:[],columns},`Home at ${width}px: ${JSON.stringify(layout)}`);
      };
      for (const width of [390,320,430,1440]) await assertLayout(width,width>720?2:1);
      await page.locator(".ideas-toggle").click();
      await page.locator(".home-controls button").click();
      await page.locator(".home-editor").waitFor();
      await assertLayout(320,1);
      assert.deepEqual(errors,[]);
    } finally { await context.close(); }
  });
  await check("WebGL 2 draws and reads a known pixel", async () => {
    const page=await browser.newPage();
    try {
      const result=await page.evaluate(()=>{
        const canvas=document.createElement("canvas");
        canvas.width=canvas.height=8;
        const gl=canvas.getContext("webgl2");
        if(!gl)return null;
        gl.clearColor(1,0,0,1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        const pixel=new Uint8Array(4);
        gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
        return gl.getError()===gl.NO_ERROR ? Array.from(pixel) : null;
      });
      assert.deepEqual(result,[255,0,0,255]);
    } finally { await page.close(); }
  });
  for (const [width, height, locale] of [[390,844,"de-DE"],[1440,1000,"en-US"]]) {
    for (const screen of ["/", "/meldungen"]) await check(`Daily report ${screen} ${locale} ${width}px`, async () => {
      const f = await fixture({width,height},[],locale);
      try {
        const {page} = f;
        const de = locale === "de-DE";
        page.setDefaultTimeout(5000);
        const title = de ? "Tagesbericht 17.12.2026" : "Daily report 2026-12-17";
        const text = de ? "Tagesbericht für 17.12.2026\n\nKUNDENKONTAKT\nWebsite-Antworten 12 · Anrufe eingehend 2 · ausgehend 1 · Telefonanfragen 1\n\nZAHLENPRÜFUNG\nKeine Zahlen zur Prüfung markiert\n\nMODELLAUFRUFE: 2 (1.500 Token rein, 300 raus)\n\nErzeugt aus der Datenbank, ohne Modell. Details im Dashboard."
          : "Daily report for 2026-12-17\n\nCustomer contact\n12 website replies · incoming calls 2 · outgoing calls 1 · phone requests 1\n\nNumeric claims\nNo numeric claims flagged\n\nModel calls · 2 (1,500 input tokens, 300 output tokens)\n\nGenerated from database records without a model call. See the dashboard for details.";
        const notice = {id: 42,betreff:title,text,dringend:false,status:"offen",createdAt:stamp,antwort:null,erledigtAt:null};
        const requests=[];
        await page.route(/\/api\/lukas\/(meldungen|wartet)(?:\/.*|\?.*)?$/, async route => {
          const req = route.request();
          const path = new URL(req.url()).pathname;
          if(req.method() !== "GET") {
            requests.push([path,req.method(),req.postData()]);
            if(requests.length === 1) return route.fulfill({status:503,json:{error:"unavailable"}});
            return route.fulfill({json:{ok:true}});
          }
          const rows = requests.length > 1 ? [] : [notice];
          return route.fulfill({json:path.endsWith("/wartet") ? {meldungen:rows,freigaben:[],gesamt:{meldungen:rows.length,freigaben:0}} : rows});
        });
        await page.goto(base+screen);
        const button = page.getByRole("button",{name:de ? "Als gelesen markieren" : "Mark as read",exact:true});
        await button.waitFor();
        await button.scrollIntoViewIfNeeded();
        const rect = await button.boundingBox();
        assert(rect && rect.x >= 0 && rect.x + rect.width <= width);
        assert.equal(await page.getByPlaceholder(de ? "Deine Antwort — ein Satz reicht meistens." : "Your reply. One sentence is usually enough.").count(),0);
        await page.getByText(de ? "Automatischer Bericht. Keine Antwort nötig." : "Automatic report. No reply needed.",{exact:true}).waitFor();
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
        if(process.env.REPORT_SCREENSHOT && screen === "/meldungen")
          await page.screenshot({path:process.env.REPORT_SCREENSHOT+"-"+width+".png"});
        await button.click();
        await page.getByText(de ? "Bericht konnte nicht als gelesen markiert werden." : "Could not mark report as read.",{exact:true}).waitFor();
        await button.click();
        await button.waitFor({state:"detached"});
        assert.deepEqual(requests,[1,2].map(()=>["/api/lukas/meldungen/42/read","POST",null]));
        assert.deepEqual(f.errors,[]);
      } finally { await f.context.close(); }
    });
    for (const screen of ["/", "/meldungen"]) await check(`SMS alert ${screen} ${locale} ${width}px`, async () => {
      const f = await fixture({width,height},[],locale);
      try {
        const {page} = f;
        const de = locale === "de-DE";
        page.setDefaultTimeout(6000);
        const notice = {id:93,betreff:"SMS #41",smsId:41,smsStatus:"failed",dringend:true,status:"offen",createdAt:stamp,antwort:null,erledigtAt:null,
          text: de ? "Bitte prüfe den SMS-Status unter Telefon. Sende die Nachricht erst erneut, wenn der Ausgang geklärt ist."
            : "Check the SMS status under Phone. Wait until the outcome is clear before sending again."};
        const requests=[];
        await page.route(/\/api\/lukas\/(meldungen|wartet|sms)(?:\/.*|\?.*)?$/, async route => {
          const req = route.request(), address = new URL(req.url()), path = address.pathname;
          if(req.method() !== "GET") {
            requests.push([path, req.method(), req.postData()]);
            return route.fulfill({json:{result:"unchanged"}});
          }
          if(path.endsWith("/sms")) {
            const row={id:41,richtung:"raus",status:"SUCCESS",anbieterId:"demo-41",nummer:"+493023125041",
              text:de ? "Der Termin am Freitag um 10 Uhr ist für Sie reserviert." : "We reserved your appointment on Friday at 10 am.",
              createdAt:stamp,quelle:"dashboard",deliveryAt:stamp,deliveryCheckedAt:stamp,deliveryState:"failed",deliveryCode:301};
            return route.fulfill({json:{bereit:true, deliveryWebhookConfigured:true, nachrichten:address.searchParams.get("id")==="41"
              ? [row] : [{...row,id:42,deliveryState:"delivered",deliveryCode:201, text:"a".repeat(155)}]}});
          }
          return route.fulfill({json:path.endsWith("/wartet") ? {meldungen:[notice],freigaben:[],gesamt:{meldungen:1,freigaben:0}} : [notice]});
        });
        // A notification opens a new document. Pause its entrance before
        // the application mounts so both endpoints are checked at any speed.
        await page.addInitScript(()=>{
          document.addEventListener("readystatechange",()=>{
            const style=document.createElement("style");
            style.id="audit-first-frame";
            style.textContent='[role="dialog"][data-state="open"] { animation-play-state: paused !important; }';
            document.head.append(style);
          },{once:true});
        });
        await page.goto(base+screen);
        const link=page.getByRole("link",{name:de ? "SMS prüfen" : "Review SMS", exact:true});
        await link.waitFor();
        await page.getByText(de ? "Zustellung fehlgeschlagen" : "Delivery failed", {exact:true}).waitFor();
        await link.click();
        await page.waitForURL(base+"/telefon?sms=41");
        const dialog=page.getByRole("dialog");
        await dialog.getByText(de ? "Zustellung fehlgeschlagen" : "Delivery failed", {exact:true}).waitFor();
        assert.equal(await dialog.getByRole("textbox").count(),0);
        const button=dialog.getByRole("button",{name:de ? "Zustellung prüfen" : "Check delivery",exact:true});
        const within=async()=>{
          await button.scrollIntoViewIfNeeded();
          const rect=await button.boundingBox();
          assert(rect && rect.x>=0 && rect.x+rect.width<=width);
          assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
          assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
        };
        await within();
        await page.locator("#audit-first-frame").evaluate(el=>el.remove());
        await dialog.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)));
        await within();
        await button.click();
        await dialog.getByText(de ? /Status unverändert/ : /Status unchanged/).waitFor();
        await within();
        assert.deepEqual(requests,[["/api/lukas/sms/41/delivery","POST",null]]);
        if(process.env.SMS_SCREENSHOT && screen==="/meldungen")
          await page.screenshot({path:process.env.SMS_SCREENSHOT+"-"+width+".png",animations:"disabled"});
        await dialog.getByRole("button",{name:de ? "Neueste Nachrichten anzeigen" : "Show recent messages"}).click();
        await dialog.getByText(de ? "Zustellung ans Gerät bestätigt" : "Delivery to handset confirmed",{exact:true}).waitFor();
        assert.ok(!page.url().includes("sms="));
        await dialog.getByRole("textbox",{name:de ? "SMS-Text" : "SMS text",exact:true}).fill("a".repeat(159)+"€");
        await dialog.getByText("2 SMS",{exact:true}).waitFor();
        assert.equal(await dialog.getByText("SUCCESS",{exact:true}).count(),0);
        assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
        assert.deepEqual(requests,[["/api/lukas/sms/41/delivery","POST",null]]);
        assert.deepEqual(f.errors,[]);
      } finally { await f.context.close(); }
    });
    await check(`SMS historical timeout and alert mismatch ${locale} ${width}px`, async () => {
      const f = await fixture({width,height},[],locale);
      try {
        const {page} = f;
        const de = locale === "de-DE";
        page.setDefaultTimeout(6000);
        const requests=[];
        const legacy={id:81,richtung:"raus",status:"fehlgeschlagen",anbieterId:null,
          nummer:"+493023125041",text:"Legacy message",createdAt:stamp,quelle:"dashboard"};
        await page.route(/\/api\/lukas\/sms(?:\/.*|\?.*)?$/, async route => {
          const req=route.request(), address=new URL(req.url());
          requests.push([address.search,req.method()]);
          return route.fulfill({json:{bereit:true,nachrichten:[legacy]}});
        });
        await page.goto(base+"/telefon?sms=81");
        const dialog=page.getByRole("dialog");
        await dialog.getByText("Legacy message",{exact:true}).waitFor();
        const text=await dialog.innerText();
        assert.match(text,de ? /Versand unklar/ : /Submission uncertain/);
        assert.doesNotMatch(text,/Versand abgelehnt|Submission rejected/);
        assert.equal(await dialog.getByRole("button",{name:de ? "Zustellung prüfen" : "Check delivery",exact:true}).count(),0);
        assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
        await page.goto(base+"/telefon?sms=82");
        await dialog.getByText(de ? /SMS-Verlauf nicht aktuell/ : /Could not refresh SMS history/).waitFor();
        assert.doesNotMatch(await dialog.innerText(),/Legacy message|493023125041/);
        assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
        assert.deepEqual(requests,[["?id=81","GET"],["?id=82","GET"]]);
        assert.deepEqual(f.errors,[]);
      } finally { await f.context.close(); }
    });
    for (const screen of ["/", "/meldungen"]) await check(`Incoming SMS ${screen} ${locale} ${width}px`, async () => {
      const f = await fixture({width,height},[],locale);
      try {
        const {page} = f;
        const de = locale === "de-DE";
        page.setDefaultTimeout(6000);
        const title = de ? "Eingegangene SMS" : "Incoming SMS";
        const requests = [];
        const number = "+493023125041";
        const short = de ? "Danke, Freitag um 10 Uhr passt mir. Ist der Eingang im Innenhof?"
          : "Thank you, Friday at 10 am works for me. Is the entrance in the courtyard?";
        let body = short;
        await page.route(/\/api\/lukas\/(meldungen|wartet|sms)(?:\/.*|\?.*)?$/, async route => {
          const req = route.request(), address = new URL(req.url()), path = address.pathname;
          if(req.method() !== "GET") {
            requests.push([path, req.method(), req.postData()]);
            return route.fulfill({json:{ok:true}});
          }
          if(path.endsWith("/sms")) {
            const row = {id:88,richtung:"rein",status:"empfangen",anbieterId:null,nummer:number,
              text:body,createdAt:stamp,quelle:"antwort",deliveryState:null};
            return route.fulfill({json:{bereit:true,deliveryWebhookConfigured:true,
              nachrichten:address.searchParams.get("id")==="88" ? [row] : []}});
          }
          const notice = {id:101,betreff:"SMS #88",smsId:88,smsStatus:"incoming",dringend:false,
            status:"offen",createdAt:stamp,antwort:null,erledigtAt:null,text:number + "\n" + body};
          const rows = requests.length ? [] : [notice];
          return route.fulfill({json:path.endsWith("/wartet")
            ? {meldungen:rows,freigaben:[],gesamt:{meldungen:rows.length,freigaben:0}} : rows});
        });
        await page.goto(base+screen);
        const link = page.getByRole("link",{name:de ? "SMS prüfen" : "Review SMS",exact:true});
        await link.waitFor();
        await page.getByText(title,{exact:true}).waitFor();
        assert.equal(await page.getByPlaceholder(de ? "Deine Antwort — ein Satz reicht meistens." : "Your reply. One sentence is usually enough.").count(),0);
        if(process.env.INCOMING_SMS_SCREENSHOT && screen === "/meldungen")
          await page.screenshot({path:process.env.INCOMING_SMS_SCREENSHOT+"-"+width+".png",animations:"disabled"});
        body = "<b>SMS</b> " + "x".repeat(650);
        await page.reload();
        const text = page.getByText(body,{exact:false});
        await text.waitFor();
        assert.equal(await text.locator("b").count(),0);
        assert.ok(await text.evaluate(el=>el.scrollWidth<=el.clientWidth+1), "the message must wrap");
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
        await link.click();
        await page.waitForURL(base+"/telefon?sms=88");
        const dialog = page.getByRole("dialog");
        await dialog.getByText(title,{exact:true}).waitFor();
        await dialog.getByText(body,{exact:true}).waitFor();
        assert.equal(await dialog.getByRole("textbox").count(),0);
        assert.equal(await dialog.getByRole("button",{name:de ? "Zustellung prüfen" : "Check delivery",exact:true}).count(),0);
        assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
        assert.deepEqual(requests,[]);
        await page.goto(base+screen);
        const read = page.getByRole("button",{name:de ? "Als gelesen markieren" : "Mark as read",exact:true});
        await read.click();
        await link.waitFor({state:"detached"});
        assert.deepEqual(requests,[["/api/lukas/meldungen/101/read","POST",null]]);
        assert.deepEqual(f.errors,[]);
      } finally { await f.context.close(); }
    });
    await check(`SMS hold review ${locale} ${width}px`, async () => {
      const f = await fixture({width,height},[],locale);
      try {
        const {page}=f, de=locale==="de-DE", requests=[];
        page.setDefaultTimeout(6000);
        const row = {id:93,werkzeug:"send_sms",status:"unklar",smsId:41,createdAt:stamp,ergebnis:"private-text"};
        const other = {...row,id:95,smsId:42};
        await page.route(/\/api\/lukas\/aktionen(?:\/.*|\?.*)?$/, async route => {
          const req=route.request(), address = new URL(req.url());
          if(req.method()==="GET")return route.fulfill({json:[row,other]});
          requests.push([address.pathname,req.method(),req.postDataJSON()]);
          if(requests.length===1)return route.fulfill({status:409,json:{error:"out of date"}});
          return route.fulfill({json:{ok:true}});
        });
        await page.goto(base+"/");
        const sms=page.getByRole("link",{name:"SMS #41",exact:true});
        await sms.waitFor();
        assert.equal(await sms.getAttribute("href"),"/telefon?sms=41");
        assert.doesNotMatch(await page.locator("body").innerText(),/private-text|send_sms/);
        const review=page.getByRole("button",{name:de ? "Sperre für SMS #41 prüfen" : "Review hold for SMS #41",exact:true});
        await review.click();
        const dialog=page.getByRole("alertdialog");
        await dialog.waitFor();
        assert.match(await dialog.innerText(),/ClickSend/);
        assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.getBoundingClientRect().right<=innerWidth));
        const cancel = dialog.getByRole("button",{name:de ? "Abbrechen" : "Cancel",exact:true});
        assert.ok(await cancel.evaluate(el=>document.activeElement===el));
        if(process.env.SMS_HOLD_SCREENSHOT)
          await page.screenshot({path:process.env.SMS_HOLD_SCREENSHOT+"-"+width+".png",animations:"disabled"});
        await cancel.click();
        assert.deepEqual(requests,[]);
        await review.click();
        const release=dialog.getByRole("button",{name:de ? "Sperre aufheben" : "Release hold",exact:true});
        await release.click();
        await page.getByText(de?"Prüfung konnte nicht gespeichert werden.":"Could not save the review.",{exact:true}).waitFor();
        await review.click();
        await release.click();
        await sms.waitFor({state:"detached"});
        await page.getByRole("link",{name:"SMS #42",exact:true}).waitFor();
        await page.getByText(de?"SMS-Sperre aufgehoben. Keine SMS versendet.":"SMS hold released. No SMS sent.",{exact:true}).waitFor();
        assert.deepEqual(requests,[1,2].map(()=>["/api/lukas/aktionen/93/review-sms","POST",{reviewedSmsId:41}]));
        assert.deepEqual(f.errors,[]);
      } finally { await f.context.close(); }
    });
    await check(`Proposal decisions ${locale} ${width}px`, async () => {
      const f=await fixture({width,height},[],locale);
      try {
        const {page}=f, de=locale==="de-DE", requests=[];
        page.setDefaultTimeout(6000);
        const row = {id:21,repo:"example/project",title:"Example validation",targetBranch:"main",
          summary:"Validate a new field",reasoning:"Avoid typos",files:[{path:"src/validate.ts",content:"export {}"}],
          createdAt:stamp,status:"pending"};
        const branch="lukas/vorschlag-21", url="https://github.com/example/project/pull/42";
        await page.route(/\/api\/lukas\/proposals(?:\/.*|\?.*)?$/,async route=>{
          const request=route.request(), path=new URL(request.url()).pathname;
          if(request.method()==="GET")return route.fulfill({json:[row]});
          requests.push([request.method(),path,request.postDataJSON()]);
          if(path.endsWith("/accept")){
            row.submission={repository:row.repo,branch,commit:"f".repeat(40),target:row.targetBranch};
            row.status="uncertain";
          } else if(path.endsWith("/check")){
            if(requests.length===2)return route.fulfill({status:409,json:{error:"Review proposal status."}});
            Object.assign(row,{status:"accepted",pullRequestUrl:url,branchName:branch});
          }
          return route.fulfill({json:row});
        });
        await page.goto(base+"/proposals");
        await page.getByText(de ? /eigenen Branch/ : /separate branch/).waitFor();
        const accept=page.getByRole("button",{name:de ? "Annehmen":"Accept",exact:true});
        await accept.click();
        const review=page.getByRole("button",{name:de?"Branch prüfen":"Check branch",exact:true});
        await review.waitFor();
        await accept.waitFor({state:"detached"});
        await review.scrollIntoViewIfNeeded();
        const rect=await review.boundingBox();
        assert(rect && rect.x>=0 && rect.x+rect.width<=width);
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
        await review.click();
        await page.getByRole("alert").filter({hasText:de?/Status des Vorschlags/:/proposal status/}).waitFor();
        if(process.env.PROPOSAL_SCREENSHOT)await page.screenshot({path:`${process.env.PROPOSAL_SCREENSHOT}-${width}.png`});
        await review.click();
        const link=page.getByRole("link",{name:de?"Pull Request ansehen":"View pull request",exact:true});
        assert.equal(await link.getAttribute("href"),url);
        assert.deepEqual(requests,[["POST","/api/lukas/proposals/21/accept",{targetBranch:"main"}],
          ["POST","/api/lukas/proposals/21/check",{}],["POST","/api/lukas/proposals/21/check",{}]]);
        assert.deepEqual(f.errors,[]);
      } finally {await f.context.close();}
    });
    await check(`Phone inbox ${locale} ${width}px`, async () => {
      const f = await fixture({width,height},[],locale);
      try {
        const {page} = f;
        const de = locale === "de-DE";
        page.setDefaultTimeout(6000);
        const requests=[];
        const rows=[7,8,9].map(id=>({id,nummer:"491510000000"+id,status:"neu",kategorie:"anfrage",
          zusammenfassung:"Please check the opening hours. ".repeat(18),details:{name:"Example "+id},weitergabe:"offen",
          auswertung:"fertig",notiz:"",email_status:"ausstehend",beendet_am:stamp,created_at:stamp,updated_at:stamp}));
        await page.route(base+"/api/telefon/anfragen**", async route=>{
          const req=route.request();
          if(req.method()!=="GET") requests.push(req.postDataJSON());
          const path=new URL(req.url()).pathname;
          if(path.endsWith("personal-number"))return route.fulfill({json:{number:req.method()==="GET"?null:"+4915100000001"}});
          if(path.endsWith("/batch"))return route.fulfill({json:{changed:1}});
          return route.fulfill({json:{rows,total:rows.length}});
        });
        await page.goto(base+"/telefonanfragen");
        await page.getByText(de?"Persönliche Rufnummer":"Personal phone number",{exact:true}).click();
        await page.locator("#personal-number").fill("0151 00000001");
        await page.getByRole("button",{name:de?"Speichern":"Save",exact:true}).click();
        await page.getByText(de?"Nummer entfernen":"Remove number",{exact:true}).waitFor();
        await page.getByText(de?"Persönliche Rufnummer":"Personal phone number",{exact:true}).click();
        await page.getByRole("checkbox",{name:de?"Anfrage 9 auswählen":"Select inquiry 9"}).check();
        const remove=page.getByRole("button",{name:de?"Löschen":"Delete",exact:true});
        await remove.waitFor();
        const rect=await remove.boundingBox();
        assert.ok(rect && rect.y>0 && rect.y+rect.height<=height && rect.x+rect.width<=width,"delete action in viewport");
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
        if(process.env.PHONE_SCREENSHOT)await page.screenshot({path:process.env.PHONE_SCREENSHOT+"-"+width+".png"});
        page.once("dialog", dialog=>dialog.dismiss());
        await remove.click();
        assert.deepEqual(requests,[{number:"0151 00000001"}]);
        page.once("dialog", dialog=>dialog.accept());
        await remove.click();
        await page.getByText(de?"Anfragen gelöscht.":"Inquiries deleted.").waitFor();
        await page.getByRole("checkbox",{name:de?"Anfrage 7 auswählen":"Select inquiry 7"}).check();
        await page.getByRole("button",{name:de?"Als bearbeitet markieren":"Mark as handled"}).click();
        await page.getByText(de?"Anfragen als bearbeitet markiert.":"Inquiries marked as handled.").waitFor();
        assert.deepEqual(requests.slice(1),[{ids:[9],action:"delete"},{ids:[7],action:"complete"}]);
        assert.deepEqual(f.errors,[]);
      } finally {await f.context.close();}
    });
  }
  for (const viewport of [{width:390,height:844},{width:1440,height:1000}])
    for (const locale of ['de-DE','en-US'])
      for (const [path,de,en] of routes){
    await check(`${locale} ${viewport.width}px ${path}`,async()=>{
      const f=await fixture(viewport,[],locale);
      try {
        await f.page.goto(base+path);
        const title=locale==='en-US'?en:de;
        if(path==='/kennzahlen') {
          // Check the completed API response. The initial heading can appear
          // before an empty series reaches the chart components.
          const label=locale==='en-US'?'No daily measurements are available yet.':'Noch keine Tageswerte vorhanden.';
          await f.page.getByText(label,{exact:true}).waitFor({timeout:10000});
        }
        await f.page.getByRole('heading',{level:1,name:title,exact:true}).waitFor({timeout:10000});
        await f.page.waitForTimeout(250);
        assert.equal(await f.page.locator('html').getAttribute('lang'),locale.slice(0,2));
        if(locale==='en-US'){
          const labels=await f.page.evaluate(()=>[document.body.innerText,...Array.from(
            document.querySelectorAll('[aria-label],[placeholder],[title]'),
            node=>['aria-label','placeholder','title'].map(attr=>node.getAttribute(attr)).join(' ')
          )].join('\n'));
          assert.doesNotMatch(labels,/\b(?:Einstellungen|Freigaben|Zugänge|Meldungen|Gespräche|Wissen|Tagebuch|Hauptmodell|Berechtigungen|Erinnerungen|Anmelden|Verbinden|Lädt|Energie|Beenden|Abbrechen|Profil|Zurück|Speichern|deine|deinen|keine|oder|wird|nicht|Gerät|Anruf|bearbeiten|Erstellen|konnte|gesperrt|Warteschlange)\b/i);
        }
        assert.deepEqual(f.errors,[],'No uncaught browser errors');
        assert.ok(await f.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'No horizontal document overflow');
      } finally {await f.context.close();}
    });
  }
  for(const [viewport,locale,prompt] of [
    [{width:390,height:844},'de-DE','Welche Aufgaben sind in Notion offen, und womit sollte ich anfangen?'],
    [{width:1440,height:900},'en-US','Which tasks are open in Notion, and where should I start?'],
  ])await check(`${locale} ${viewport.width}px a plugin suggestion opens a new chat, filled in and not sent`,async()=>{
    const {page,context,errors,writes}=await fixture(viewport,[],locale);
    const chat={id:9,title:'Chat 09:00',createdAt:stamp,updatedAt:stamp};
    await page.route('**/api/anthropic/conversations',route=>route.request().method()==='POST'?route.fulfill({status:201,json:chat}):route.fallback());
    await page.route('**/api/attachments/9',route=>route.fulfill({json:[]}));
    await page.route('**/api/lukas/aktionen/chat/9',route=>route.request().method()==='GET'?route.fulfill({json:[]}):route.fallback());
    await page.route('**/api/anthropic/conversations/9',route=>route.fulfill({json:{...chat,messages:[],laeuft:false}}));
    try{
      await page.goto(base+'/plugins');
      await page.locator('.plugin-pick',{hasText:'Notion'}).click();
      const view=page.getByRole('dialog');
      await view.getByRole('heading',{name:'Notion',exact:true}).waitFor();
      // The window fits the screen, and nothing lies under the connect button at the end of the scroll.
      const fit=await view.evaluate(async el=>{
        await Promise.all(el.getAnimations().map(animation=>animation.finished));
        const box=el.getBoundingClientRect(),inner=el.querySelector('.plugin-window-inner'),foot=el.querySelector('footer');
        inner.scrollTo(0,inner.scrollHeight);
        const last=[...inner.querySelectorAll('section,.plugin-access')].at(-1).getBoundingClientRect();
        return {inside:box.left>=0&&box.right<=innerWidth+1&&box.top>=0&&box.bottom<=innerHeight+1,wide:inner.scrollWidth>inner.clientWidth+1,covered:last.bottom>foot.getBoundingClientRect().top+1};
      });
      assert.deepEqual(fit,{inside:true,wide:false,covered:false});
      await view.getByText(prompt).click();
      const field=page.getByRole('textbox',{name:/^(Nachricht an Lukas|Message to Lukas)$/});
      await field.waitFor();
      await page.waitForFunction(text=>[...document.querySelectorAll('textarea')].some(area=>area.value===text),prompt,{timeout:5000});
      assert.equal(new URL(page.url()).pathname,'/chat');
      assert.deepEqual(writes,[],'Nothing was sent');
      assert.deepEqual(errors,[]);
    }finally{await context.close();}
  });
  await check('switch language with unsaved edits and use translated navigation',async()=>{
    const f=await fixture({width:390,height:844},[],'en-US');
    const page=f.page;
    page.setDefaultTimeout(5000);
    try{
      await page.goto(base+'/einstellungen');
      await page.getByRole('heading',{name:'Settings',level:1}).waitFor();
      const company=page.getByRole('textbox',{name:'Company',exact:true});
      await company.fill('Gespräche & Ziele');
      await page.getByRole('combobox',{name:'Language'}).selectOption('de');
      await page.getByRole('heading',{name:'Einstellungen',level:1}).waitFor();
      assert.equal(await page.getByRole('textbox',{name:'Firma',exact:true}).inputValue(),'Gespräche & Ziele');
      assert.equal(await page.evaluate(()=>localStorage.getItem('lukas_sprache')),'de');
      await page.getByRole('combobox',{name:'Sprache'}).selectOption('auto');
      await page.getByRole('heading',{name:'Settings',level:1}).waitFor();
      assert.equal(await company.inputValue(),'Gespräche & Ziele');
      assert.equal(await page.evaluate(()=>localStorage.getItem('lukas_sprache')),null);
      await page.getByRole('button',{name:/^Tools/}).click();
      const menu=page.getByRole('dialog');
      await menu.getByRole('searchbox',{name:'Search sections'}).fill('walle');
      await menu.getByRole('link',{name:'Wallet'}).click();
      await page.getByRole('heading',{name:'Wallet',level:1}).waitFor();
      assert.deepEqual(f.writes,[]);
      assert.deepEqual(f.errors,[]);
    }finally{await f.context.close();}
  });
  for (const locale of ['de-DE', 'en-US']) {
    const label=(de,en)=>locale==='en-US'?en:de;
    await check(`${locale} memory create/search/delete (synthetic)`,async()=>{
      const f=await fixture({width:390,height:844},[],locale);
      const page=f.page;
      try{
        await page.goto(base+'/memory');
        await page.getByRole('button',{name:label('Neue Erinnerung','New memory')}).click();
        const dialog=page.locator('[role="dialog"]');
        await dialog.getByPlaceholder(label('Was soll Lukas wissen?','What should Lukas remember?')).fill('AUDIT synthetic memory');
        await dialog.getByRole('button',{name:label('Speichern','Save'),exact:true}).click();
        // Wait for removal of the editor and its focus trap before searching.
        await dialog.waitFor({state:'detached'});
        const saved=page.getByText('AUDIT synthetic memory',{exact:true});
        await saved.waitFor();
        const search=page.getByLabel(label('Erinnerungen durchsuchen','Search memories'),{exact:true});
        const filtered=page.waitForResponse(r=>{
          const u=new URL(r.url());
          return u.pathname==='/api/lukas/memories' && u.searchParams.get('search')==='unmatched';
        });
        await search.fill('unmatched');
        assert.equal((await filtered).status(),200);
        await page.getByText(label('Nichts gefunden','No matches'),{exact:true}).waitFor();
        assert.equal(await saved.count(),0);
        await search.fill('');
        await saved.waitFor();
        await page.getByRole('button',{name:label('Erinnerung löschen','Delete memory')}).click();
        await saved.waitFor({state:'hidden'});
        assert.equal(f.writes.filter(w=>w.method==='POST').length,1);
        assert.equal(f.writes.filter(w=>w.method==='DELETE').length,1);
        assert.deepEqual(f.errors,[]);
      }finally{await f.context.close();}
    });
    await check(`${locale} goal create/complete/delete (synthetic)`,async()=>{
      const f=await fixture({width:1440,height:1000},[],locale);
      const page=f.page;
      try{
        await page.goto(base+'/goals');
        await page.getByRole('button',{name:label('Neues Ziel','New goal')}).click();
        await page.getByPlaceholder(label('Worum geht es?','What is it about?')).fill('AUDIT synthetic goal');
        await page.getByPlaceholder(label('Was genau ist das Ziel? Warum ist es wichtig?','What is the goal? Why does it matter?')).fill('Only fixture data');
        await page.getByRole('button',{name:label('Ziel setzen','Set goal'),exact:true}).click();
        const row=page.getByRole('button',{name:/^AUDIT synthetic goal/});
        await row.click();
        const changed=page.waitForResponse(r=>r.url().includes('/goals/')&&r.request().method()!=='GET');
        await page.getByRole('button',{name:label('Als erreicht markieren','Mark as reached'),exact:true}).click();
        await changed;
        assert.ok(f.writes.some(w=>w.body?.status==='completed'));
        await page.getByRole('button',{name:label('Ziel „AUDIT synthetic goal“ löschen','Delete goal “AUDIT synthetic goal”')}).click();
        await page.getByRole('button',{name:label('Wirklich löschen','Really delete'),exact:true}).click();
        await row.waitFor({state:'hidden'});
        assert.deepEqual(f.errors,[]);
      }finally{await f.context.close();}
    });
    for(const [path,suffix,de,en] of [
      ['/memory','/memories','Die Erinnerungen konnten nicht geladen werden.','Could not load all memories.'],
      ['/goals','/goals','Die Ziele konnten nicht geladen werden.','Could not load goals.'],
      ['/diary','/diary','Das Tagebuch konnte nicht geladen werden.','Could not load the journal.'],
      ['/studio','/jobs','Die Medienaufträge konnten nicht geladen werden.','Could not load media jobs.'],
      ['/wallet','/wallet','Die Wallet konnte nicht geladen werden.','Could not load the wallet.'],
    ]){
      await check(`${locale} 503 is visible ${path}`,async()=>{
        const f=await fixture({width:390,height:844},[suffix],locale);
        try{
          await f.page.goto(base+path);
          await f.page.getByText(label(de,en),{exact:true}).waitFor({timeout:12000});
          assert.deepEqual(f.errors,[]);
        }finally{await f.context.close();}
      });
    }
  }

}finally{
  await browser?.close();await new Promise(r=>server.close(r));
  const output=process.env.AUDIT_REPORT??'/tmp/lukas-dashboard-audit.json';await writeFile(output,JSON.stringify({mode:'isolated-browser-fixtures',production:false,modelCalls:0,results,unexpectedApiPaths:[...unexpected]},null,2));
  console.log(JSON.stringify({passed:results.filter(r=>r.ok).length,failed:results.filter(r=>!r.ok).length,unexpected:[...unexpected],output}));
  if(results.some(r=>!r.ok)||unexpected.size)process.exitCode=1;
}

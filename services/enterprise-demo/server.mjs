import http from 'node:http';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
const users = Array.from({length:10},(_,i)=>({id:'demo-'+i,name:i===0?'Geschäftsführung':i===1?'Administration':'Mitarbeiter '+i,role:i===0?'owner':i===1?'admin':'employee'}));
const agents={knowledge:{title:'Company Brain',roles:['owner','admin','employee'],data:'Demo-Handbuch: Projektstatus wird jeden Freitag aktualisiert.'},project:{title:'Projekt-Agent',roles:['owner','admin','employee'],data:'ClickUp-Beispieldaten: Drei Aufgaben offen, eine abgeschlossen.'},mail:{title:'E-Mail-Agent',roles:['owner'],data:'Fiktives Postfach: Anfrage zur Projektbesprechung am Montag.'},meeting:{title:'Meeting-Agent',roles:['owner','admin'],data:'Fathom-Beispieldaten: Nächster Schritt ist die Freigabe des Konzepts.'}};
const audit=[], usage=new Map(), seen=new Map();
const key=process.env.DEMO_ACCESS_KEY;
const slackSecret=process.env.SLACK_SIGNING_SECRET;
const slackTeam=process.env.SLACK_TEAM_ID;
const slackMap=JSON.parse(process.env.SLACK_USER_MAP||'{}');
const equal=(a,b)=>{const x=Buffer.from(a||''),y=Buffer.from(b||'');return x.length===y.length&&crypto.timingSafeEqual(x,y)};
const json=(res,status,data)=>{res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});res.end(JSON.stringify(data))};
function run(user,agent,query,source){
 const a=Object.hasOwn(agents,agent)?agents[agent]:null;
 const allowed=!!(user&&a&&a.roles.includes(user.role));
 const entry={at:new Date().toISOString(),user:user?.id||'unknown',agent,source,allowed};audit.push(entry);if(audit.length>200)audit.shift();
 if(!allowed)return {error:'Zugriff verweigert'};
 const count=usage.get(user.id)||0;if(count>=30)return {error:'Demo-Aufgabenbudget erreicht'};
 usage.set(user.id,count+1);
 return {agent:a.title,answer:a.data,mode:'fixture',query:String(query).slice(0,300),model:'Keine LLM-Ausführung – Beispieldaten',tokens:0};
}
async function body(req){let b='';for await(const c of req){b+=c;if(Buffer.byteLength(b)>16384)throw Error('body too large')}return b}
const server=http.createServer(async(req,res)=>{try{
 const path=new URL(req.url,'http://localhost').pathname;
 if(path==='/health')return json(res,200,{ok:true,mode:'isolated-fixture-demo'});
 if(path==='/slack/commands'&&req.method==='POST'){
  const raw=await body(req),ts=req.headers['x-slack-request-timestamp'],sig=req.headers['x-slack-signature'];
  if(!slackSecret||!slackTeam||typeof ts!=='string'||!/^\d+$/.test(ts)||Math.abs(Date.now()/1000-Number(ts))>300||!equal(sig,'v0='+crypto.createHmac('sha256',slackSecret).update('v0:'+ts+':'+raw).digest('hex')))return json(res,401,{error:'Unauthorized'});
  const p=new URLSearchParams(raw);if(p.get('team_id')!==slackTeam||p.get('command')!=='/lukas')return json(res,403,{error:'Unauthorized workspace'});
  for(const [k,v] of seen)if(v<Date.now()-300000)seen.delete(k);
  if(seen.has(sig))return json(res,200,{response_type:'ephemeral',text:'Bereits verarbeitet'});seen.set(sig,Date.now());
  const user=users.find(u=>u.id===slackMap[p.get('user_id')]);const [agent,...q]=(p.get('text')||'').trim().split(/\s+/);
  const result=run(user,agent,q.join(' '),'slack');
  return json(res,200,{response_type:'ephemeral',text:result.error||result.answer+' (Demo-Beispieldaten)'});
 }
 if(path==='/'&&req.method==='GET'){res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'});return res.end(readFileSync(new URL('./index.html',import.meta.url)))}
 if(!key||!equal(req.headers.authorization,'Bearer '+key))return json(res,401,{error:'Demo-Zugang erforderlich'});
 if(path==='/api/state'&&req.method==='GET')return json(res,200,{users,agents:Object.entries(agents).map(([id,a])=>({id,title:a.title,roles:a.roles})),audit,usage:Object.fromEntries(usage)});
 if(path==='/api/run'&&req.method==='POST'){const p=JSON.parse(await body(req));return json(res,200,run(users.find(u=>u.id===p.user),p.agent,p.query,'dashboard-simulation'))}
 return json(res,404,{error:'Not found'});
 }catch{return json(res,400,{error:'Invalid request'})}});
server.listen(Number(process.env.PORT||8080),'0.0.0.0');

// Read-only enterprise connectors. Credentials are supplied by the operator,
// never by the model. The registry imports only role prompts, never private tool grants.
import { specialists } from "./dist/enterprise-runtime.mjs";
import { createHash, randomUUID } from "node:crypto";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";

export const AGENTS = Object.freeze({
  ...Object.fromEntries(Object.entries(specialists).map(([id,a])=>[id,{...a,tool:"search_knowledge",description:"Freigegebene Dokumente durchsuchen"}])),
  orchestrator:{title:"Orchestrator",tool:"delegate",description:"Teilauftrag an einen freigegebenen Spezialisten delegieren",instruction:"Delegiere an geeignete Agenten und fasse ihre Ergebnisse mit Quellen zusammen."},
  computer:{title:"Computer",tool:"read_page",description:"Freigegebene öffentliche HTTPS-Adresse im Browser öffnen. query ist die vollständige URL.",instruction:"Lies die gewünschte öffentliche Seite mit read_page. Keine externen Änderungen."},
  knowledge:{title:"Company Brain",tool:"search_knowledge",description:"Obsidian, Markdown, Skills und freigegebenes Unternehmenswissen",instruction:"Beantworte Fragen zum freigegebenen Wissen. Zitiere Dokumenttitel und Quellen-IDs."},
  mail:{title:"E-Mail",tool:"search_mail",description:"Lesen und auswerten eines autorisierten Testpostfachs",instruction:"Suche im freigegebenen Postfach, fasse zusammen und verfasse bei Bedarf Entwürfe. Du kannst keine Mail verschicken."},
  project:{title:"Projektmanagement",tool:"search_projects",description:"Freigegebene ClickUp-Listen",instruction:"Analysiere die tatsächlichen Aufgaben, Status und Fristen. Ändere keine Projekte."},
  meeting:{title:"Meeting Intelligence",tool:"search_meetings",description:"Freigegebene Fathom-Meetings",instruction:"Extrahiere Entscheidungen und Aufgaben aus autorisierten Meetings. Erfinde keine Besprechungen."},
  analyst:{title:"Analyse & Strategie",tool:"search_knowledge",description:"Analysen auf Basis freigegebenen Wissens",instruction:"Analysiere, prüfe Annahmen und trenne Fakten von Empfehlungen."},
  writer:{title:"Texter",tool:"search_knowledge",description:"Entwürfe mit freigegebenem Kontext",instruction:"Schreibe Entwürfe. Führe keine externen Aktionen aus."}
});
export const AGENT_IDS=Object.keys(AGENTS);
export const allowed=(user,agent)=>!!user&&user.active===true&&Object.hasOwn(AGENTS,agent)&&Array.isArray(user.agents)&&user.agents.includes(agent);
const env=process.env;
const ids=(x)=>String(x||"").split(",").map(x=>x.trim()).filter(Boolean);
const text=(x,n=1200)=>String(x??"").slice(0,n);
export function connectionStatus(){
  return {
    knowledge:true,computer:!!(env.ENTERPRISE_BROWSER_URL&&env.ENTERPRISE_BROWSER_TOKEN&&env.ENTERPRISE_BROWSER_HOSTS),
    mail:!!(env.ENTERPRISE_IMAP_HOST&&env.ENTERPRISE_IMAP_USER&&env.ENTERPRISE_IMAP_PASSWORD),
    project:!!(env.ENTERPRISE_CLICKUP_TOKEN&&ids(env.ENTERPRISE_CLICKUP_LIST_IDS).length),
    meeting:!!(env.ENTERPRISE_FATHOM_KEY&&ids(env.ENTERPRISE_FATHOM_MEETING_IDS).length)
  };
}
async function requestJson(url,headers){
  const res=await fetch(url,{headers,redirect:"error",signal:AbortSignal.timeout(10000)});
  if(!res.ok)throw Error("Quelle nicht erreichbar (HTTP "+res.status+")");
  const reader=res.body.getReader();let total=0;const chunks=[];
  try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>2_000_000)throw Error("Quellantwort zu groß");chunks.push(value);}}
  finally{await reader.cancel().catch(()=>{});}
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
function ranked(records,query,limit=5){
  const terms=String(query).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(t=>t.length>2).slice(0,20);
  return records.map((r,i)=>({r,i,score:terms.reduce((s,t)=>s+(JSON.stringify(r).toLowerCase().includes(t)?1:0),0)}))
    .sort((a,b)=>b.score-a.score||a.i-b.i).slice(0,limit).map(x=>x.r);
}
async function searchMail(query){
  if(!connectionStatus().mail)return {status:"not_connected",records:[]};
  const client=new ImapFlow({host:env.ENTERPRISE_IMAP_HOST,port:993,secure:true,auth:{user:env.ENTERPRISE_IMAP_USER,pass:env.ENTERPRISE_IMAP_PASSWORD},logger:false,connectionTimeout:8000,greetingTimeout:8000,socketTimeout:10000});
  let connected=false,lock;
  try{
    await client.connect();connected=true;lock=await client.getMailboxLock("INBOX",{readOnly:true});
    const count=client.mailbox?.exists??0;if(!count)return {status:"connected",records:[]};
    const matches=await client.search({or:[{subject:query.slice(0,150)},{body:query.slice(0,150)}]},{uid:true});
    const selected=(Array.isArray(matches)?matches:[]).slice(-8).reverse();const out=[];
    for(const uid of selected){
      // Envelope and a bounded preview only; no attachment or write action.
      const msg=await client.fetchOne(uid,{envelope:true,source:{start:0,maxLength:16000}},{uid:true});
      if(!msg)continue;
      let body="";if(msg.source){const parsed=await simpleParser(msg.source,{skipHtmlToText:false,skipTextToHtml:true});body=text(parsed.text,2000);}
      out.push({id:"mail:"+uid,subject:text(msg.envelope?.subject,200),from:text(msg.envelope?.from?.map(a=>a.address).join(", "),200),date:msg.envelope?.date,body});
    }
    return {status:"connected",records:out};
  }finally{lock?.release();if(connected)await client.logout().catch(()=>{});else client.close();}
}
async function searchProjects(query){
  if(!connectionStatus().project)return {status:"not_connected",records:[]};
  const out=[];
  for(const id of ids(env.ENTERPRISE_CLICKUP_LIST_IDS).slice(0,5)){
    if(!/^[0-9]+$/.test(id))throw Error("Ungültige konfigurierte ClickUp-Liste");
    const data=await requestJson("https://api.clickup.com/api/v2/list/"+id+"/task?include_closed=true&page=0",{Authorization:env.ENTERPRISE_CLICKUP_TOKEN});
    for(const t of (data.tasks??[]).slice(0,100))out.push({id:"clickup:"+text(t.id,100),title:text(t.name,250),status:text(t.status?.status,100),due:t.due_date?new Date(Number(t.due_date)).toISOString():null,description:text(t.description,1500),url:text(t.url,300)});
  }
  return {status:"connected",records:ranked(out,query),scope:"Konfigurierte Listen, jeweils erste Seite"};
}
async function searchMeetings(query){
  if(!connectionStatus().meeting)return {status:"not_connected",records:[]};
  const permitted=ids(env.ENTERPRISE_FATHOM_MEETING_IDS);const out=[];
  const data=await requestJson("https://api.fathom.ai/external/v1/meetings?include_summary=true&include_action_items=true",{"X-Api-Key":env.ENTERPRISE_FATHOM_KEY});
  for(const m of (data.items??[])){
    if(!permitted.includes(String(m.recording_id)))continue;
    out.push({id:"fathom:"+m.recording_id,title:text(m.title??m.meeting_title,250),date:m.created_at,summary:text(m.default_summary?.markdown_formatted??m.summary,2200),actions:(m.action_items??[]).slice(0,8).map(x=>text(x.description??x,250))});
  }
  return {status:"connected",records:ranked(out,query),scope:"Freigegebene Recording-IDs auf der ersten Ergebnisseite"};
}
export async function executeSource({pool,user,agent,tool,query,tenant,runId,version}){
  if(!allowed(user,agent)||AGENTS[agent].tool!==tool)throw Error("Zugriff verweigert");
  if(typeof query!=="string"||!query.trim()||query.length>500)throw Error("Ungültige Suchanfrage");
  switch(tool){
    case "search_knowledge":{
      // Authorisation BEFORE retrieval; no unfiltered document content in model prompts.
      const terms=[...new Set(query.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu))].slice(0,20);
      if(!terms.length)return {status:"connected",records:[]};
      const {rows}=await pool.query(`SELECT d.id,d.title,d.source,d.version,c.body FROM enterprise_docs d
        JOIN enterprise_chunks c ON c.doc_id=d.id, to_tsquery('simple',$3) term
        WHERE ($1=ANY(d.roles) OR $2=ANY(d.user_ids)) AND to_tsvector('simple',c.body) @@ term
        ORDER BY ts_rank_cd(to_tsvector('simple',c.body),term) DESC,c.id LIMIT 4`,[user.role,user.id,terms.join(" | ")]);
      return {status:"connected",records:rows.map(r=>({...r,id:"doc:"+r.id}))};
    }
    case "read_page":{
      if(!connectionStatus().computer)return {status:"not_connected",records:[]};
      const url=new URL(query);
      if(url.protocol!=="https:"||url.username||url.password||url.port||!ids(env.ENTERPRISE_BROWSER_HOSTS).includes(url.hostname))throw Error("Destination denied");
      const sitzung=createHash("sha256").update(JSON.stringify([tenant,user.id,version])).digest("hex");
      const r=await requestBrowser({sitzung,schritte:[{art:"oeffne",url:url.href}]});
      if(!r.ok||!r.bild)throw Error("Browser failed");
      const id=randomUUID();
      await pool.query("INSERT INTO enterprise_artifacts VALUES($1,$2,$3,$4,'image/jpeg',$5)",[id,user.id,runId,version,r.bild]);
      return {status:"connected",records:[{id,url:r.url,title:r.titel,text:r.text?.slice(0,6000)}]};
    }
    case "search_mail":return searchMail(query);
    case "search_projects":return searchProjects(query);
    case "search_meetings":return searchMeetings(query);
    default:throw Error("Zugriff verweigert");
  }
}

async function requestBrowser(payload){
 const res=await fetch(new URL("/operate",env.ENTERPRISE_BROWSER_URL),{method:"POST",headers:{authorization:"Bearer "+env.ENTERPRISE_BROWSER_TOKEN,"content-type":"application/json"},body:JSON.stringify(payload),redirect:"error",signal:AbortSignal.timeout(60000)});
 if(!res.ok)throw Error("Browser RPC");
 return res.json();
}

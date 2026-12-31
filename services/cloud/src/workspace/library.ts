// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { MAX_FACTS } from "../fact-limit";
import type { PoolClient } from "pg";
import { randomUUID } from "node:crypto";
import { changed,line,uuid,number,Rejected,type Data } from "./rooms";

// Only declarative steps. Credentials, commands and external network addresses are not connectors.
const allowed=["draft","branch","skill","calendar","mail","web","table","video","code","translate","files","report","reminder"];
export function graph(input:unknown) {
  if(!Array.isArray(input)||!input.length||input.length>30) throw new Rejected();
  return input.map((v,i)=>{
    const kind=line(v?.kind,12),text=line(v?.text,400);
    if(!allowed.includes(kind)||/https?:\/\/|bearer\s|sk-[\w-]{8,}|password\s*[:=]/i.test(text)) throw new Rejected();
    const jump=kind==="branch" ? number(v.jump,input.length+1) : i+2;
    if(jump<=i+1)throw new Rejected();
    return {kind,text,jump};
  });
}
export async function flows(db:PoolClient,a:string,owner:boolean) {
  return (await db.query(`SELECT f.id,f.title,f.graph,f.version,f.published, f.person=$1 mine,
    d.nickname AS author,d.profile_key AS profile,
    (SELECT count(*)::int FROM desk_flags WHERE flow=f.id AND $2) reports
    FROM desk_flows f LEFT JOIN desk_options d ON d.person=f.person
    WHERE f.person=$1 OR ($2 AND f.published<>'private') OR (f.published='listed'
      AND NOT EXISTS(SELECT FROM skill_suspensions WHERE creator=f.person)
      AND NOT EXISTS(SELECT FROM skill_blocks WHERE creator=f.person AND viewer=$1)
      AND NOT EXISTS(SELECT FROM desk_flags WHERE person=$1 AND flow=f.id))
    ORDER BY (f.person=$1) DESC,f.updated DESC LIMIT 200`,[a,owner])).rows;
}
export async function libraryAction(db:PoolClient,a:string,b:Data,owner:boolean){
  switch(b.action){
    case "flow": {
      const title=line(b.title,80), nodes=JSON.stringify(graph(b.graph));
      if(!b.id) changed((await db.query(`INSERT INTO desk_flows(id,person,title,graph)
        SELECT $1,$2,$3,$4::jsonb WHERE (SELECT count(*) FROM desk_flows WHERE person=$2)<80`,
        [randomUUID(),a,title,nodes])).rowCount);
      else changed((await db.query(`UPDATE desk_flows SET title=$3,graph=$4,version=version+1,published='private',updated=now()
        WHERE id=$1 AND person=$2 AND version=$5`,[uuid(b.id),a,title,nodes,number(b.version)])).rowCount);
      return;
    }
    case "eraseFlow":
      changed((await db.query("DELETE FROM desk_flows WHERE id=$1 AND person=$2 AND version=$3",[uuid(b.id),a,number(b.version)])).rowCount);return;
    case "submitFlow": case "withdrawFlow":
      changed((await db.query(`UPDATE desk_flows SET published=$4,version=version+1 WHERE id=$1 AND person=$2 AND version=$3
        AND ($4='private' OR NOT EXISTS(SELECT FROM skill_suspensions WHERE creator=$2))`,
        [uuid(b.id),a,number(b.version),b.action==="submitFlow"?"pending":"private"])).rowCount);return;
    case "allowFlow":case "rejectFlow":
      if(!owner) throw new Rejected(403);
      changed((await db.query(`UPDATE desk_flows SET published=$3,version=version+1 WHERE id=$1 AND version=$2
        AND published<>'private'`,[uuid(b.id),number(b.version),b.action==="allowFlow"?"listed":"private"])).rowCount);
      await db.query("DELETE FROM desk_flags WHERE flow=$1",[uuid(b.id)]);return;
    case "flagFlow":case "blockFlow":
      changed((await db.query(b.action==="flagFlow"?
        "INSERT INTO desk_flags SELECT $1,id FROM desk_flows WHERE id=$2 AND person<>$1 AND published='listed' ON CONFLICT DO NOTHING":
        "INSERT INTO skill_blocks SELECT $1,person FROM desk_flows WHERE id=$2 AND person<>$1 AND published='listed' ON CONFLICT DO NOTHING",
        [a,uuid(b.id)])).rowCount);return;
    case "publishNews":
      if(!owner)throw new Rejected(403);
      await db.query("INSERT INTO desk_feed(id,person,title,topic,summary) VALUES($1,$2,$3,$4,$5)",
        [randomUUID(),a,line(b.title,100),line(b.topic,60),line(b.summary,900)]);return;
    case "deleteNews":
      if(!owner)throw new Rejected(403);
      await db.query("DELETE FROM desk_feed WHERE id=$1",[uuid(b.id)]);return;
    case "restoreFact":
      changed((await db.query(`WITH saved AS (DELETE FROM desk_archive WHERE id=$1 AND person=$2 AND archived>=now()-interval '30 days' RETURNING text)
        INSERT INTO facts(account_id,text) SELECT $2,text FROM saved WHERE (SELECT count(*) FROM facts WHERE account_id=$2)<$3`,[uuid(b.id),a,MAX_FACTS])).rowCount);
      await db.query("UPDATE desk_options SET upkeep=false WHERE person=$1",[a]);return;
    case "forgetFact":
      changed((await db.query("DELETE FROM desk_archive WHERE id=$1 AND person=$2",[uuid(b.id),a])).rowCount);return;
    case "share":
      if(b.confirmed!==true)throw new Rejected();
      changed((await db.query(`INSERT INTO desk_links(id,person,title,body,expires)
        SELECT $1,$2,$3,$4,now()+interval '30 days' WHERE (SELECT count(*) FROM desk_links
        WHERE person=$2 AND expires>now())<25 AND NOT EXISTS(SELECT FROM skill_suspensions WHERE creator=$2)`,
        [randomUUID(),a,line(b.title,90),line(b.text,120000)])).rowCount);return;
    case "unshare":
      changed((await db.query("DELETE FROM desk_links WHERE id=$1 AND person=$2",[uuid(b.id),a])).rowCount);return;
    default:throw new Rejected();
  }
}

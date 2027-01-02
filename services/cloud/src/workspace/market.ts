// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { PoolClient } from "pg";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { changed, line, uuid, Rejected, type Data } from "./rooms";
import { minor } from "./pricing";
import { productID, storeMode } from "./store";

export const eligible=`o.active=e.id AND NOT o.hidden AND NOT o.author_hidden AND e.state='listed'
 AND NOT EXISTS(SELECT FROM skill_suspensions WHERE creator=o.creator)
 AND NOT EXISTS(SELECT FROM skill_blocks WHERE viewer=$1 AND creator=o.creator)
 AND NOT EXISTS(SELECT FROM desk_reports WHERE person=$1 AND offer=o.id)`;
// Removed from sale is different from suspended for safety. Previous buyers keep
// their approved downloads after the creator withdraws a product.
const previousBuyer=`o.paid AND NOT o.hidden AND o.active=e.id AND e.state='listed'
 AND (EXISTS(SELECT FROM desk_sales x WHERE x.buyer=$1 AND x.offer=o.id AND NOT x.revoked AND x.environment=$2)
   OR EXISTS(SELECT FROM desk_web_orders w WHERE w.buyer=$1 AND w.offer=o.id AND w.state='paid' AND w.environment=$2))
 AND NOT EXISTS(SELECT FROM skill_suspensions WHERE creator=o.creator)
 AND NOT EXISTS(SELECT FROM skill_blocks WHERE viewer=$1 AND creator=o.creator)
 AND NOT EXISTS(SELECT FROM desk_reports WHERE person=$1 AND offer=o.id)`;
const purchased=`(NOT o.paid OR EXISTS(SELECT FROM desk_sales s WHERE s.offer=o.id
  AND s.buyer=$1 AND NOT s.revoked AND s.environment=$2 AND $2<>'off') OR EXISTS(SELECT FROM desk_web_orders w WHERE w.offer=o.id AND w.buyer=$1 AND w.state='paid' AND w.environment=$2))`;

export async function offers(db:PoolClient,a:string,owner:boolean) {
  return (await db.query(`SELECT o.id,e.id AS edition,e.title,e.summary,o.paid,o.product,e.state,
    CASE WHEN o.creator=$1 OR $3 THEN e.target_eur END AS "targetEUR",
    coalesce(o.creator=$1,false) AS mine,o.hidden,o.author_hidden AS withdrawn,
    d.nickname AS author,d.profile_key AS profile,${purchased} AS entitled,
    CASE WHEN (${purchased} OR o.creator=$1 OR $3) THEN e.steps END steps,
    ARRAY(SELECT p.id FROM desk_photos p WHERE p.edition=e.id ORDER BY p.position) photos,
    i.copy AS installed,i.sync,i.edition AS installed_version,
    (SELECT count(*)::int FROM desk_reports WHERE offer=o.id AND $3) reports
    FROM desk_offers o JOIN desk_editions e ON e.offer=o.id
    LEFT JOIN desk_options d ON d.person=o.creator LEFT JOIN desk_installs i ON i.offer=o.id AND i.person=$1
    WHERE (${eligible}) OR (${previousBuyer}) OR ((o.creator=$1 OR $3) AND (o.active=e.id OR e.state='pending'
       OR (e.state='rejected' AND e.submitted>now()-interval '30 days')))
    ORDER BY (e.state='pending') DESC,e.submitted DESC LIMIT 200`,[a,storeMode(),owner])).rows;
}

export async function photo(db:PoolClient,a:string,id:string,owner:boolean) {
  return (await db.query(`SELECT p.photo FROM desk_photos p JOIN desk_editions e ON e.id=p.edition
    JOIN desk_offers o ON o.id=e.offer WHERE p.id=$2 AND (${eligible} OR o.creator=$1 OR $3)`,[a,uuid(id),owner])).rows[0]?.photo;
}
export async function reencode(raw:unknown) {
  if(typeof raw!=="string"||raw.length>218456||!/^[a-zA-Z0-9+/]+={0,2}$/.test(raw)) throw new Rejected();
  const data=Buffer.from(raw,"base64");
  if(data.length>163840||data[0]!==255||data[1]!==216) throw new Rejected();
  try {
    // Decode, bound pixel count and encode a fresh image without EXIF, GPS or XMP.
    // Use the Cloud container's existing decoder. One bounded JPEG frame,
    // no demuxer probing, network input, inherited metadata or shell.
    return await new Promise<Buffer>((resolve,reject)=>{
      const child=execFile("ffmpeg",[
        "-v","error","-xerror","-protocol_whitelist","pipe","-f","image2pipe","-c:v","mjpeg",
        "-threads","1","-max_pixels","4194304","-i","pipe:0","-frames:v","1","-an","-map_metadata","-1",
        "-vf","scale=w='min(iw,1200)':h='min(ih,1200)':force_original_aspect_ratio=decrease",
        "-threads","1","-q:v","4","-f","mjpeg","pipe:1"
      ],{encoding:"buffer",timeout:5000,killSignal:"SIGKILL",maxBuffer:1024*1024},
      (err,out)=>{ if(err||out.length<4||out[0]!==255||out[1]!==216)reject(new Rejected());else resolve(out); });
      child.stdin?.on("error",reject);
      child.stdin?.end(data);
    });
  } catch { throw new Rejected(400); }
}

export async function submit(db:PoolClient,a:string,b:Data) {
  if(b.confirmed!==true||typeof b.paid!=="boolean"||!Array.isArray(b.photos)||b.photos.length>4) throw new Rejected();
  const skill=(await db.query(`SELECT * FROM learned_skills WHERE account_id=$1 AND id=$2 AND NOT imported
    AND scope='private' AND NOT EXISTS(SELECT FROM skill_suspensions WHERE creator=$1) FOR UPDATE`,[a,uuid(b.skill)])).rows[0];
  if(!skill) throw new Rejected(403);
  if ((await db.query("SELECT FROM desk_offers WHERE creator=$1 AND source=$2 AND hidden",[a,skill.id])).rowCount)throw new Rejected(403);
  const title=line(skill.shared_title,80),summary=line(b.summary,400);
  if((await db.query("SELECT FROM desk_editions e JOIN desk_offers o ON o.id=e.offer WHERE o.creator=$1 AND e.submitted>now()-interval '1 day' OFFSET 19 LIMIT 1",[a])).rowCount)
    throw new Rejected(429);
  const existing=(await db.query("SELECT * FROM desk_offers WHERE source=$1 FOR UPDATE",[skill.id])).rows[0];
  if(existing && (existing.paid!==b.paid || existing.hidden || existing.creator!==a)) throw new Rejected(409);
  const id=existing?.id ?? randomUUID(), edition=randomUUID();
  if(!existing) changed((await db.query(`INSERT INTO desk_offers(id,creator,source,paid)
    SELECT $1,$2,$3,$4 WHERE (SELECT count(*) FROM desk_offers WHERE creator=$2)<100`,[id,a,skill.id,b.paid])).rowCount);
  if((await db.query("SELECT FROM desk_editions WHERE offer=$1 AND state='pending'",[id])).rowCount) throw new Rejected(409);
  const target=b.paid && b.targetEUR!=null ? minor(b.targetEUR) : null;
  await db.query("INSERT INTO desk_editions(id,offer,title,summary,steps,target_eur) VALUES($1,$2,$3,$4,$5,$6)",
    [edition,id,title,summary,skill.shared_items,target]);
  for(const [position,raw] of b.photos.entries()) {
    await db.query("INSERT INTO desk_photos(id,edition,position,photo) VALUES($1,$2,$3,$4)",
      [randomUUID(),edition,position,await reencode(raw)]);
  }
}

export async function moderate(db:PoolClient,b:Data) {
  const item=(await db.query(`SELECT o.*,e.id edition,e.state FROM desk_editions e JOIN desk_offers o ON e.offer=o.id
    WHERE e.id=$1 FOR UPDATE OF o,e`,[uuid(b.edition)])).rows[0];
  if(!item) throw new Rejected(409);
  if(b.action==="hide") {
    await db.query("UPDATE desk_offers SET hidden=true WHERE id=$1",[item.id]);
    await db.query("UPDATE desk_editions SET state='rejected' WHERE offer=$1 AND state='pending'",[item.id]);
  } else if(b.action==="reject") {
    changed((await db.query("UPDATE desk_editions SET state='rejected' WHERE id=$1 AND state='pending'",[item.edition])).rowCount);
  } else if(b.action==="clearReports") {
    await db.query("DELETE FROM desk_reports WHERE offer=$1",[item.id]);
  } else {
    if(item.state!=="pending"||item.hidden||!item.creator) throw new Rejected(409);
    const sku=item.paid ? item.product ?? line(b.product,160) : null;
    if(item.paid&&!productID.test(sku)) throw new Rejected();
    // Never let a second seller reuse another product.
    if(item.paid && (await db.query("SELECT FROM desk_offers WHERE product=$1 AND id<>$2",[sku,item.id])).rowCount)
      throw new Rejected(409);
    await db.query("UPDATE desk_editions SET state='old' WHERE offer=$1 AND state='listed'",[item.id]);
    await db.query("UPDATE desk_editions SET state='listed' WHERE id=$1",[item.edition]);
    await db.query("UPDATE desk_offers SET active=$2,product=$3,author_hidden=false WHERE id=$1",[item.id,item.edition,sku]);
    await db.query(`DELETE FROM desk_photos WHERE edition IN (SELECT id FROM desk_editions WHERE offer=$1 AND state='old')`,[item.id]);
  }
}

export async function install(db:PoolClient,a:string,edition:string,automatic=false) {
  const result=await db.query(`SELECT e.*,o.id listing FROM desk_editions e JOIN desk_offers o ON o.id=e.offer
    WHERE ((${eligible}) OR (${previousBuyer})) AND ${purchased} AND e.id=$3 AND o.creator IS DISTINCT FROM $1 FOR SHARE OF o`,[a,storeMode(),edition]);
  const e=result.rows[0];
  if(!e) { if(automatic)return; throw new Rejected(403); }
  const i=(await db.query("SELECT * FROM desk_installs WHERE person=$1 AND offer=$2 FOR UPDATE",[a,e.offer])).rows[0];
  if(automatic && (!i?.sync || i.edition===edition)) return;
  if(i && i.edition===edition) return;
  const copy=randomUUID();
  if(!i) {
    // A paid restore must also work if the account already owns a workflow with this name.
    const exists=await db.query("SELECT FROM learned_skills WHERE account_id=$1 AND lower(title)=lower($2)",[a,e.title]);
    const title=exists.rowCount ? e.title.slice(0,66)+" · "+copy.slice(0,8) : e.title;
    changed((await db.query(`INSERT INTO learned_skills(id,account_id,title,items,keywords,shared_title,shared_items,imported)
      VALUES($1,$2,$3,$4,ARRAY[$3::text],$5,$4,true) ON CONFLICT DO NOTHING`,[copy,a,title,e.steps,e.title])).rowCount);
    await db.query("INSERT INTO desk_installs(person,offer,edition,copy) VALUES($1,$2,$3,$4)",[a,e.offer,edition,copy]);
  } else {
    // An update can never grant auto-use, re-share the copy or overwrite a private workflow.
    changed((await db.query(`UPDATE learned_skills SET id=$3,items=$4,shared_items=$4,shared_title=$5,
      automatic=false,token=NULL,scope='private',saved_at=now() WHERE id=$1 AND account_id=$2 AND imported`,
      [i.copy,a,copy,e.steps,e.title])).rowCount);
    await db.query("UPDATE desk_installs SET edition=$3 WHERE person=$1 AND offer=$2",[a,e.offer,edition]);
  }
}

export async function marketAction(db:PoolClient,a:string,b:Data,owner:boolean) {
  switch(b.action){
    case "submit": return submit(db,a,b);
    case "approve": case "reject": case "hide": case "clearReports":
      if(!owner) throw new Rejected(403);
      return moderate(db,b);
    case "install": return install(db,a,uuid(b.edition));
    case "sync": case "manual":
      changed((await db.query("UPDATE desk_installs SET sync=$3 WHERE person=$1 AND offer=$2",[a,uuid(b.id),b.action==="sync"])).rowCount);return;
    case "withdraw":
      changed((await db.query("UPDATE desk_offers SET author_hidden=true WHERE id=$1 AND creator=$2",[uuid(b.id),a])).rowCount);
      await db.query("UPDATE desk_editions SET state='rejected' WHERE offer=$1 AND state='pending'",[uuid(b.id)]);return;
    case "report":
      changed((await db.query(`INSERT INTO desk_reports SELECT $1,id FROM desk_offers
        WHERE id=$2 AND creator<>$1 AND active IS NOT NULL ON CONFLICT DO NOTHING`,[a,uuid(b.id)])).rowCount);return;
    case "block":
      changed((await db.query(`INSERT INTO skill_blocks SELECT $1,creator FROM desk_offers
        WHERE id=$2 AND creator<>$1 AND active IS NOT NULL ON CONFLICT DO NOTHING`,[a,uuid(b.id)])).rowCount);return;
    default: throw new Rejected();
  }
}

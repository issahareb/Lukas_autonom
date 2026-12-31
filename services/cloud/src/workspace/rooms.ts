// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { PoolClient } from "pg";
import { randomUUID } from "node:crypto";

export class Rejected extends Error {
  constructor(public status=400) { super("Workspace request could not be completed"); }
}
export function uuid(value:unknown) {
  if(typeof value!=="string"||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)) throw new Rejected();
  return value.toLowerCase();
}
export function line(value:unknown,max:number,empty=false) {
  if(typeof value!=="string" || value.length>max || (!empty && !value.trim()) || value.includes("\0")) throw new Rejected();
  return value.trim();
}
export function number(value:unknown,max=2147483647) {
  if(typeof value!=="number"||!Number.isSafeInteger(value)||value<1||value>max) throw new Rejected();
  return value;
}
export function changed(count:number|null) { if(!count) throw new Rejected(409); }
export type Data=Record<string,unknown>;

export async function projects(db:PoolClient,person:string) {
  return (await db.query(`SELECT r.id,r.title,r.notes,r.version,r.target,r.creator=$1 AS owner,
    CASE WHEN r.creator=$1 AND r.expiry>now() THEN r.invite END invite,
    ARRAY(SELECT member_key FROM desk_members WHERE room=r.id AND person<>r.creator ORDER BY member_key) members,
    coalesce((SELECT json_agg(json_build_object('id',id,'text',text,'done',done) ORDER BY created,id)
      FROM desk_tasks WHERE room=r.id),'[]'::json) tasks
    FROM desk_rooms r JOIN desk_members m ON m.room=r.id WHERE m.person=$1 ORDER BY r.title`,[person])).rows;
}

export async function projectAction(db:PoolClient,a:string,b:Data) {
  const cmd=b.action;
  if(cmd==="create") {
    const id=randomUUID();
    changed((await db.query(`INSERT INTO desk_rooms(id,creator,title,target)
      SELECT $1,$2,$3,$4 WHERE (SELECT count(*) FROM desk_rooms WHERE creator=$2)<50`,
    [id,a,line(b.title,100),number(b.target,200)])).rowCount);
    await db.query("INSERT INTO desk_members VALUES($1,$2,$3)",[id,a,randomUUID()]);
    return;
  }
  if(cmd==="join"){
    const code=uuid(b.code);
    const r=(await db.query(`UPDATE desk_rooms SET invite=NULL,expiry=NULL,version=version+1
      WHERE invite=$1 AND expiry>now() AND creator<>$2
      AND NOT EXISTS(SELECT FROM desk_members WHERE room=desk_rooms.id AND person=$2)
      AND (SELECT count(*) FROM desk_members WHERE room=desk_rooms.id)<25
      AND NOT EXISTS(SELECT FROM skill_blocks WHERE (creator=desk_rooms.creator AND viewer=$2)
        OR (creator=$2 AND viewer=desk_rooms.creator)) RETURNING id`,[code,a])).rows[0];
    if(!r) throw new Rejected(409);
    await db.query("INSERT INTO desk_members VALUES($1,$2,$3)",[r.id,a,randomUUID()]);
    return;
  }
  const id=uuid(b.id);
  const r=(await db.query(`SELECT creator=$2 owner FROM desk_rooms WHERE id=$1 AND version=$3
    AND EXISTS(SELECT FROM desk_members WHERE room=$1 AND person=$2) FOR UPDATE`,
    [id,a,number(b.version)])).rows[0];
  if(!r) throw new Rejected(409);
  if(cmd==="notes") await db.query("UPDATE desk_rooms SET notes=$2 WHERE id=$1",[id,line(b.text,12000,true)]);
  else if(cmd==="task") changed((await db.query(`INSERT INTO desk_tasks(id,room,text)
    SELECT $1,$2,$3 WHERE (SELECT count(*) FROM desk_tasks WHERE room=$2)<200`,[randomUUID(),id,line(b.text,400)])).rowCount);
  else if(cmd==="toggle") changed((await db.query("UPDATE desk_tasks SET done=NOT done WHERE room=$1 AND id=$2",[id,uuid(b.task)])).rowCount);
  else if(cmd==="leave"&&!r.owner) await db.query("DELETE FROM desk_members WHERE room=$1 AND person=$2",[id,a]);
  else if(!r.owner) throw new Rejected(403);
  else if(cmd==="invite") await db.query("UPDATE desk_rooms SET invite=$2,expiry=now()+interval '1 day' WHERE id=$1",[id,randomUUID()]);
  else if(cmd==="revoke") await db.query("UPDATE desk_rooms SET invite=NULL,expiry=NULL WHERE id=$1",[id]);
  else if(cmd==="remove") changed((await db.query("DELETE FROM desk_members WHERE room=$1 AND member_key=$2 AND person<>$3",[id,uuid(b.member),a])).rowCount);
  else if(cmd==="destroy") await db.query("DELETE FROM desk_rooms WHERE id=$1",[id]);
  else throw new Rejected();
  await db.query("UPDATE desk_rooms SET version=version+1 WHERE id=$1",[id]);
}

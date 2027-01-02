// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type pg from "pg";
import {randomUUID} from "node:crypto";
import {inTransaction} from "./db";
import {usedStorage} from "./files";
import {planOf} from "./plans";
import {allowances,objectStore,PART,pack,unpack,digest} from "./vault-storage";
import type {Context} from "./projects";

export async function archive({pool,account,config}:Context,project:string,id:string,encoded:string,live:()=>Promise<boolean>){
  const store=objectStore(),bytes=Buffer.from(encoded,"base64");
  if(!store||!bytes.length||bytes.length>16*1024*1024||bytes.toString("base64")!==encoded.trim())throw Error("Invalid archive");
  const check=async(db:pg.PoolClient,extra:number)=>{
    if(!(await db.query("SELECT id FROM accounts WHERE id=$1 FOR UPDATE",[account])).rowCount)throw Error("Account unavailable");
    const policy=allowances[(await planOf(db,account,config.grants)).plan.name];
    if(bytes.length>policy.maxFile||await usedStorage(db,account)+extra>policy.total)throw Error("Storage limit");
  };
  await inTransaction(pool,async db=>{
    await check(db,bytes.length);
    const {rows:[n]}=await db.query("SELECT count(*)::int AS files,count(*) FILTER(WHERE NOT ready)::int AS pending FROM vault_files WHERE account_id=$1",[account]);
    if(n.files>=10000||n.pending>=8)throw Error("Vault full");
    await db.query("INSERT INTO vault_files(id,account_id,name,bytes) VALUES($1,$2,$3,$4)",[id,account,project+"-"+id+".tar.gz",bytes.length]);
  });
  try{
    for(let offset=0;offset<bytes.length;offset+=PART){
      if(!await live())throw Error("Revoked");
      const data=bytes.subarray(offset,offset+PART),key=randomUUID(),packed=await pack(data);
      await pool.query("INSERT INTO vault_garbage VALUES($1,now()+interval '1 hour')",[key]);
      await store.put(key,packed.bytes);
      await inTransaction(pool,async db=>{
        if(!(await db.query("DELETE FROM vault_garbage WHERE object_id=$1 AND due>now()",[key])).rowCount)throw Error("Expired upload");
        await db.query("INSERT INTO vault_parts(account_id,file_id,slot,object_id,hash,compressed) VALUES($1,$2,$3,$4,$5,$6)",
          [account,id,offset/PART,key,digest(data),packed.compressed]);
      });
    }
    await inTransaction(pool,async db=>{
      await check(db,0);
      if(!(await db.query("UPDATE vault_files SET ready=true,touched=now() WHERE account_id=$1 AND id=$2 AND NOT ready",[account,id])).rowCount)throw Error("Cancelled");
      await db.query("INSERT INTO project_backups(account_id,id,name) VALUES($1,$2,$3)",[account,id,project]);
    });
  }catch(error){
    await pool.query("DELETE FROM vault_files WHERE account_id=$1 AND id=$2 AND NOT ready",[account,id]);
    throw error;
  }
}
export async function readArchive(pool:pg.Pool,account:string,id:string){
  const store=objectStore();
  if(!store)throw Error("Storage not enabled");
  const {rows}=await pool.query(`SELECT p.*,f.bytes::float8 AS size FROM vault_parts p
    JOIN vault_files f ON f.id=p.file_id AND f.account_id=p.account_id
    JOIN project_backups b ON b.account_id=f.account_id AND b.id=f.id
    WHERE f.ready AND f.account_id=$1 AND f.id=$2 ORDER BY p.slot`,[account,id]);
  if(!rows.length||rows.length>4)throw Error("Missing archive");
  const data=Buffer.concat(await Promise.all(rows.map(async p=>unpack(await store.get(p.object_id),p.compressed,p.hash))));
  if(data.length!==rows[0].size)throw Error("Incomplete archive");
  return data;
}

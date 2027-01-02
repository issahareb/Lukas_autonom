// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { AwsClient } from "aws4fetch";
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import type pg from "pg";
import { inTransaction } from "./db";
import { objectStore, unpack } from "./vault-storage";
import { recordRead } from "./vault-cost";

type Source=NonNullable<ReturnType<typeof objectStore>>;
type Sink={write:(path:string,bytes:Buffer,cold:boolean)=>Promise<void>; remove:(path:string)=>Promise<void>};
const aad=(path:string)=>Buffer.from("lukas-vault-backup-v1/"+path);
export function sealVault(key:Buffer,path:string,plain:Buffer) {
  const nonce=randomBytes(12);
  const c=createCipheriv("aes-256-gcm",key,nonce);
  c.setAAD(aad(path));
  return Buffer.concat([nonce,c.update(plain),c.final(),c.getAuthTag()]);
}
export function openVaultCopy(key:Buffer,path:string,blob:Buffer) {
  const c=createDecipheriv("aes-256-gcm",key,blob.subarray(0,12));
  c.setAAD(aad(path));
  c.setAuthTag(blob.subarray(-16));
  return Buffer.concat([c.update(blob.subarray(12,-16)),c.final()]);
}

export function backupConfig(env=process.env) {
  const {LUKAS_FILES_BACKUP_BUCKET:bucket,LUKAS_FILES_BACKUP_KEY:accessKeyId,
    LUKAS_FILES_BACKUP_SECRET:secretAccessKey,LUKAS_FILES_BACKUP_AES:hex}=env;
  if (!bucket || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) || !accessKeyId ||
      !secretAccessKey || accessKeyId===env.LUKAS_FILES_KEY || secretAccessKey===env.LUKAS_FILES_SECRET ||
      !hex || !/^[a-f0-9]{64}$/i.test(hex)) throw Error("Separate backup credentials and a 32-byte key required");
  const client=new AwsClient({service:"s3",region:"fr-par",accessKeyId,secretAccessKey,retries:0});
  async function send(path:string,body?:Buffer,cold=false) {
    const r=await client.fetch("https://s3.fr-par.scw.cloud/"+bucket+"/vault-backup/v1/"+path,{
      method:body?"PUT":"DELETE",redirect:"error",signal:AbortSignal.timeout(45_000),
      headers:cold?{"x-amz-storage-class":"GLACIER"}:{},body:body?new Uint8Array(body):undefined,
    });
    await r.body?.cancel();
    if (!r.ok && !(r.status===404 && !body)) throw Error("Vault backup unavailable");
  }
  return {key:Buffer.from(hex,"hex"),sink:{write:send,remove:(path:string)=>send(path)}};
}

// Write immutable encrypted objects first. Never publish an incomplete manifest.
// A failed upload may be retried under the same opaque key. No user paths in S3.
export async function backupPass(pool:pg.Pool,source:Source,sink:Sink,key:Buffer,stop:()=>boolean) {
  const {rows:[last]}=await pool.query(`SELECT max(completed)>now()-interval '24 hours' recent FROM vault_snapshots`);
  if (last.recent) return;
  let after="00000000-0000-0000-0000-000000000000";
  do {
    const {rows:batch}=await pool.query(`SELECT i.object_id,p.hash,p.compressed
      FROM vault_inventory i CROSS JOIN LATERAL
        (SELECT hash,compressed FROM vault_parts a JOIN vault_files f ON a.file_id=f.id
         WHERE a.object_id=i.object_id AND f.ready LIMIT 1) p
      WHERE i.object_id>$1 AND NOT EXISTS(SELECT FROM vault_copies c WHERE c.object_id=i.object_id)
      ORDER BY i.object_id LIMIT 512`,[after]);
    for (let offset=0;offset<batch.length;offset+=4) {
      if (stop()) return;
      const results=await Promise.allSettled(batch.slice(offset,offset+4).map(copy));
      if (results.some(result=>result.status==="rejected")) throw Error("Incomplete backup batch");
    }
    if (batch.length<512) break;
    after=batch[batch.length-1].object_id;
  } while (!stop());
  if (stop()) return;
  async function copy(row:{object_id:string;compressed:boolean;hash:string}) {
    const id=row.object_id, path="blocks/"+id;
    const bytes=await source.get(id);
    await unpack(bytes,row.compressed,row.hash);
    const sealed=sealVault(key,path,bytes);
    await recordRead(pool,id,bytes.length,0,false,sealed.length);
    await sink.write(path,sealed,true);
    await pool.query("INSERT INTO vault_copies(object_id,bytes) VALUES($1,$2) ON CONFLICT DO NOTHING",[id,sealed.length]);
  }

  const id=randomUUID(), prefix="snapshots/"+id+"/";
  await pool.query("INSERT INTO vault_snapshots(id) VALUES($1)",[id]);
  const writePage=async(path:string,value:unknown)=>{
    const data=sealVault(key,path,Buffer.from(JSON.stringify(value)));
    await pool.query("SELECT vault_tick(0,0,0,0,0,$1,0,0,1,0,0)",[data.length]);
    await sink.write(path,data,false);
    await pool.query("UPDATE vault_snapshots SET manifest_bytes=manifest_bytes+$2 WHERE id=$1",[id,data.length]);
  };
  // Stream a consistent database image in bounded pages. Database rollbacks
  // cannot make uncommitted pages restorable: only 'complete' commits a set.
  const snapshot=await inTransaction(pool,async db=>{
    await db.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const {rows:[{asof}]}=await db.query("SELECT transaction_timestamp() AS asof");
    await db.query(`DECLARE vault_pages NO SCROLL CURSOR FOR
      SELECT f.account_id,f.id,f.name,f.bytes,f.archived,f.touched,p.slot,p.object_id,p.hash,p.compressed,
        c.object_id IS NOT NULL AND c.retired_at IS NULL AS backed
      FROM vault_files f LEFT JOIN vault_parts p ON f.id=p.file_id AND f.account_id=p.account_id
      LEFT JOIN vault_copies c ON c.object_id=p.object_id WHERE f.ready ORDER BY f.id,p.slot`);
    let pages=0;
    for (;;) {
      if (stop()) return;
      const {rows}=await db.query("FETCH FORWARD 2048 FROM vault_pages");
      if (!rows.length) break;
      // New arrivals between the pre-copy batch and the read snapshot
      // must not starve backups on a continuously busy service.
      for (const row of rows) {
        if (!row.object_id) throw Error("Incomplete vault file");
        if (!row.backed) {
          const saved=await pool.query("SELECT FROM vault_copies WHERE object_id=$1 AND retired_at IS NULL",[row.object_id]);
          if (!saved.rowCount) await copy(row);
          row.backed=true;
        }
      }
      await writePage(prefix+pages++,rows);
    }
    return {id,pages,asof,format:1};
  });
  if (!snapshot) return;
  await writePage(prefix+"complete",snapshot);
  await pool.query("UPDATE vault_snapshots SET pages=$2,completed=now() WHERE id=$1",[id,snapshot.pages]);
  // The bucket lifecycle retains manifests for 30 days. Start the longer
  // grace period only after a complete snapshot has stopped referencing a key.
  await pool.query(`UPDATE vault_copies c SET retired_at=now() WHERE retired_at IS NULL
    AND NOT EXISTS(SELECT FROM vault_inventory i WHERE i.object_id=c.object_id)`);
  await pool.query("DELETE FROM vault_snapshots WHERE started<now()-interval '35 days' AND id<>$1",[id]);
}

export async function pruneCopies(pool:pg.Pool,sink:Sink) {
  const {rows}=await pool.query(`SELECT c.object_id FROM vault_copies c
    WHERE retired_at<now()-interval '32 days'
    AND EXISTS(SELECT FROM vault_snapshots WHERE completed>now()-interval '48 hours')
    AND NOT EXISTS(SELECT FROM vault_inventory i WHERE i.object_id=c.object_id)
    AND NOT EXISTS(SELECT FROM vault_parts p WHERE p.object_id=c.object_id)
    ORDER BY retired_at LIMIT 256`);
  for (const {object_id} of rows) {
    await sink.remove("blocks/"+object_id);
    await pool.query("DELETE FROM vault_copies WHERE object_id=$1 AND retired_at IS NOT NULL",[object_id]);
  }
}

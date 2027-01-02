// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type pg from "pg";
import { inTransaction } from "./db";
import { pooling } from "./portfolio";
import { objectStore } from "./vault-storage";
import { pricedVault, syncVaultCost } from "./vault-cost";
import { backupConfig, backupPass, pruneCopies } from "./vault-backup";

type Source=NonNullable<ReturnType<typeof objectStore>>;
const inactive=`f.ready AND f.archived AND f.touched<now()-interval '90 days'`;

// The physical key stays readable by normal GET. The UI's archived flag
// alone is never evidence for billing a cheaper storage class.
export async function archiveOne(pool:pg.Pool,source:Source) {
  const {rows:[candidate]}=await pool.query(`SELECT i.object_id,p.account_id FROM vault_inventory i
    JOIN vault_copies c ON c.object_id=i.object_id AND c.retired_at IS NULL
    JOIN vault_parts p ON p.object_id=i.object_id JOIN vault_files f ON f.id=p.file_id
    WHERE i.cold_at IS NULL AND NOT i.approximate AND i.bytes>=131072 AND ${inactive}
    AND (i.retry_after IS NULL OR i.retry_after<now())
    AND NOT EXISTS (SELECT FROM vault_parts a JOIN vault_files b ON a.file_id=b.id
      WHERE a.object_id=i.object_id AND (NOT b.ready OR NOT b.archived OR b.touched>=now()-interval '90 days'))
    ORDER BY i.object_id LIMIT 1`);
  if (!candidate) return false;
  const id=candidate.object_id;
  // A crash between copy and commit is resolved by HEAD before another copy.
  await pool.query("UPDATE vault_inventory SET retry_after=now()+interval '1 hour' WHERE object_id=$1",[id]);
  return inTransaction(pool,async db=>{
    // Same lock order as attach(). Hold just this account, never the funding lock.
    await db.query("SELECT id FROM accounts WHERE id=$1 FOR UPDATE",[candidate.account_id]);
    const {rows:[item]}=await db.query(`SELECT bytes FROM vault_inventory WHERE object_id=$1
      AND cold_at IS NULL AND NOT approximate FOR UPDATE`,[id]);
    if (!item) return false;
    const refs=await db.query(`SELECT (${inactive} AND f.account_id=$2) eligible FROM vault_parts p
      JOIN vault_files f ON f.id=p.file_id WHERE p.object_id=$1 FOR UPDATE OF f,p`,[id,candidate.account_id]);
    if (!refs.rowCount || refs.rows.some(r=>!r.eligible)) return false;
    await source.archive(id,Number(item.bytes));
    await db.query("UPDATE vault_inventory SET cold_at=clock_timestamp(),retry_after=NULL WHERE object_id=$1",[id]);
    return true;
  });
}

// A single session-level lease across replicas. Release the physical connection
// on errors, so a failed run cannot leave an invisible lock in the pool.
async function exclusive(pool:pg.Pool,work:()=>Promise<void>) {
  const client=await pool.connect();
  let destroy=false;
  try {
    const {rows:[{ok}]}=await client.query("SELECT pg_try_advisory_lock(726513949) ok");
    if (ok) {
      try { await work(); }
      finally { await client.query("SELECT pg_advisory_unlock(726513949)"); }
    }
  } catch(e) { destroy=true; throw e; }
  finally {client.release(destroy);}
}

export function startVaultMaintenance(pool:pg.Pool,worker=false) {
  if (!pricedVault()) {
    if (worker) throw Error("Backup worker requires OVH profile");
    return async()=>{};
  }
  const source=objectStore(), policy=pooling();
  if (!source || !policy) throw Error("Storage profile incomplete");
  const remote=process.env.LUKAS_FILES_BACKUP_ROUTE==="worker";
  if (worker && !remote) throw Error("Worker not enabled");
  const copies=worker===remote ? backupConfig() : undefined;
  const archive=!worker && process.env.LUKAS_FILES_ARCHIVE==="active";
  let stopped=false;
  const schedule=(work:()=>Promise<void>,label:string)=>{
    let running:Promise<void>|undefined;
    const start=()=>{
      if (!stopped && !running) running=work()
        .catch(()=>console.warn("Vault "+label+" failed. Retry scheduled."))
        .finally(()=>{running=undefined;});
    };
    start();
    const timer=setInterval(start,60_000);
    return async()=>{clearInterval(timer);await running;};
  };
  const cancel:Array<()=>Promise<void>>=[];
  if (!worker) cancel.push(schedule(()=>inTransaction(pool,async db=>{
    await db.query("SELECT pg_advisory_xact_lock(726513912)");
    await syncVaultCost(db,policy.rate,true);
  }),"meter"));
  if (copies) cancel.push(schedule(()=>exclusive(pool,async()=>{
    await backupPass(pool,source,copies.sink,copies.key,()=>stopped);
    if (!stopped) await pruneCopies(pool,copies.sink);
  }),"backup"));
  if (archive) cancel.push(schedule(async()=>{
    for (let count=0;!stopped && count<64;count++) if (!await archiveOne(pool,source)) break;
  },"archive"));
  return async()=>{stopped=true;await Promise.all(cancel.map(fn=>fn()));};
}

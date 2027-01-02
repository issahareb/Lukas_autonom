// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import express, { type Request } from "express";
import type pg from "pg";
import { randomUUID } from "node:crypto";
import { Declined } from "./chat";
import { inTransaction } from "./db";
import { usedStorage } from "./files";
import { validId } from "./phone-requests";
import { planOf, type Plan } from "./plans";
import type { Config } from "./config";
import { vaultPage } from "./vault-list";
import { recordPut, recordRead } from "./vault-cost";
import { allowances, digest, objectStore, pack, PART, unpack } from "./vault-storage";

export function capacity(plan: Plan) {
  return objectStore() ? allowances[plan.name] : { total: plan.storage, maxFile: undefined };
}

export function partSize(bytes: number, slot: number) {
  return Number.isSafeInteger(slot) && slot >= 0 && slot < Math.ceil(bytes / PART)
    ? Math.min(PART, bytes - slot * PART) : 0;
}

export function vaultRoutes(app: express.Express, pool: pg.Pool, config: Pick<Config,"grants">, who: (req: Request) => string,
  store: Pick<NonNullable<ReturnType<typeof objectStore>>,"put"|"get"|"remove"> | undefined = objectStore(), edge=false) {
  if (!store) return;
  const backend = store;
  const root = "/api/cloud/vault", item = root + "/:id", chunk = item + "/:slot";
  const missing = () => new Declined(404, "File unavailable");
  const invalid = () => new Declined(400, "Invalid file or part");
  const full = () => new Declined(507, "Storage limit reached");
  const locked = <T>(account: string, fn: (db: pg.PoolClient) => Promise<T>) => inTransaction(pool, async db => {
    if (!(await db.query("SELECT id FROM accounts WHERE id=$1 FOR UPDATE",[account])).rowCount) throw missing();
    return fn(db);
  });
  const limits = async (db: pg.PoolClient, account: string) => allowances[(await planOf(db,account,config.grants)).plan.name];
  // Keep search strings and cursor data out of URL/access logs.
  app.post(root + "/list", async (req, res) => {
    res.json(await vaultPage(pool, who(req), req.body));
  });
  app.use(item, (req, _res, next) => next(validId(req.params.id) ? undefined : missing()));
  // Older apps expect a JSON array. Stream bounded batches with backpressure.
  app.get(root, async (req, res) => {
    const account = who(req);
    let cursor: string | undefined;
    res.type("application/json");
    do {
      const { files, next } = await vaultPage(pool, account, { cursor });
      if (res.destroyed) return;
      const chunk = (cursor ? (files.length ? "," : "") : "[") + JSON.stringify(files).slice(1, -1);
      if (!next) { res.end(chunk + "]"); return; }
      if (!res.write(chunk)) {
        await new Promise<void>(resolve => {
          const done = () => { res.off("drain", done); res.off("close", done); resolve(); };
          res.once("drain", done).once("close", done);
        });
      }
      cursor = next;
    } while (!res.destroyed);
  });
  app.post(root, async (req,res) => {
    const { name, bytes } = req.body ?? {}, account = who(req), id = randomUUID();
    if (typeof name !== "string" || !name.trim() || /^\.{1,2}$/.test(name) ||
        /[\/\\\x00-\x1f\x7f]/.test(name) || Buffer.byteLength(name)>255 || !Number.isSafeInteger(bytes) || bytes<=0) throw invalid();
    await locked(account, async db => {
      const policy = await limits(db,account);
      if (bytes > policy.total) throw new Declined(413, "File too large");
      if (await usedStorage(db,account) + bytes > policy.total) throw full();
      const pending = await db.query("SELECT 1 FROM vault_files WHERE account_id=$1 AND NOT ready LIMIT 8",[account]);
      if (pending.rows.length >= 8) throw new Declined(429, "Too many uploads in progress");
      await db.query("INSERT INTO vault_files(id,account_id,name,bytes) VALUES($1,$2,$3,$4)",[id,account,name,bytes]);
    });
    res.status(201).json({ id, partSize: PART });
  });

  // Bound memory independently of the size and number of personal libraries.
  let busy = 0;
  app.use(chunk, (req,res,next) => {
    if (busy>=8) return next(new Declined(429,"Retry transfer later"));
    busy++;
    res.once("close",()=>{ busy--; });
    next();
  });
  app.put(chunk, express.raw({ type:"application/octet-stream", limit:PART, inflate:false }), async (req,res) => {
    const account=who(req), { id,slot }=req.params;
    const body: unknown = req.body;
    if (typeof slot !== "string" || !/^(0|[1-9]\d{0,4})$/.test(slot) || !Buffer.isBuffer(body)) throw invalid();
    const index=Number(slot), data=Buffer.from(body);
    if (data.byteLength===0 || data.byteLength>PART) throw invalid();
    const hash=digest(data), key=randomUUID();
    // A second transaction after PUT rechecks ownership, cancellation and concurrent retries.
    const attach = (compressed?: boolean) => locked(account,async db => {
      const { rows:[file] }=await db.query("SELECT bytes::float8 AS bytes FROM vault_files WHERE account_id=$1 AND id=$2 AND NOT ready FOR UPDATE",[account,id]);
      if (!file) throw missing();
      if (partSize(file.bytes,index)!==data.byteLength) throw invalid();
      const { rows:[old] }=await db.query("SELECT hash FROM vault_parts WHERE account_id=$1 AND file_id=$2 AND slot=$3",[account,id,index]);
      if (old && old.hash!==hash) throw new Declined(409,"Part already uploaded");
      if (old) return true;
      const { rows:[shared] }=await db.query("SELECT object_id,compressed FROM vault_parts WHERE account_id=$1 AND hash=$2 LIMIT 1 FOR SHARE",[account,hash]);
      if (!shared && compressed===undefined) {
        await db.query("INSERT INTO vault_garbage VALUES($1,now()+interval '1 hour')",[key]);
        return false;
      }
      if (!shared && !(await db.query("DELETE FROM vault_garbage WHERE object_id=$1 AND due>now()",[key])).rowCount) throw invalid();
      await db.query("INSERT INTO vault_parts(account_id,file_id,slot,object_id,hash,compressed) VALUES($1,$2,$3,$4,$5,$6)",
        [account,id,index,shared?.object_id ?? key,hash,shared?.compressed ?? compressed]);
      await db.query("UPDATE vault_files SET touched=now() WHERE id=$1 AND account_id=$2",[id,account]);
      return true;
    });
    if (!await attach()) {
      const packed=await pack(data);
      await recordPut(pool,key,packed.bytes.length,edge);
      await backend.put(key,packed.bytes);
      await attach(packed.compressed);
    }
    res.status(204).end();
  });
  app.post(item+"/complete",async(req,res)=>{
    const account=who(req), id=req.params.id;
    await locked(account,async db=>{
      const {rows:[file]}=await db.query("SELECT ready,bytes::float8 AS bytes FROM vault_files WHERE account_id=$1 AND id=$2 FOR UPDATE",[account,id]);
      if (!file) throw missing();
      if (file.ready) return;
      const policy=await limits(db,account);
      if (await usedStorage(db,account)>policy.total) throw full();
      const count=await db.query("SELECT count(*)::int AS n FROM vault_parts WHERE account_id=$1 AND file_id=$2",[account,id]);
      if (count.rows[0].n!==Math.ceil(file.bytes/PART)) throw new Declined(409,"Incomplete upload");
      await db.query("UPDATE vault_files SET ready=true,touched=now() WHERE account_id=$1 AND id=$2",[account,id]);
    });
    res.status(204).end();
  });
  app.get(chunk,async(req,res)=>{
    const account=who(req),{id,slot}=req.params;
    if (typeof slot !== "string" || !/^\d{1,5}$/.test(slot)) throw invalid();
    const { rows:[part] }=await pool.query(`SELECT object_id,compressed,hash FROM vault_parts p
      JOIN vault_files f ON f.id=p.file_id AND f.account_id=p.account_id
      WHERE p.account_id=$1 AND p.file_id=$2 AND f.ready AND p.slot=$3`,[account,id,slot]);
    if (!part) throw missing();
    const stored=await backend.get(part.object_id);
    const data=await unpack(stored,part.compressed,part.hash);
    await recordRead(pool,part.object_id,stored.length,data.length,edge);
    await pool.query("UPDATE vault_files SET touched=now(),archived=false WHERE account_id=$1 AND id=$2 AND ready",[account,id]);
    res.type("application/octet-stream").send(data);
  });
  app.delete(item,async(req,res)=>{
    await locked(who(req),async db=>{
      if (!(await db.query("DELETE FROM vault_files WHERE account_id=$1 AND id=$2 AND (NOT $3::boolean OR NOT ready)",[who(req),req.params.id,req.query.pending==="1"])).rowCount) throw missing();
    });
    res.status(204).end();
  });
}

// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { Db } from "./db";
import { safeAmount } from "./pool-policy";

export const pricedVault = () => process.env.LUKAS_FILES_PROFILE === "ovh-eu";
export type VaultUsage = {
  manifest?:number; hours:number; standard:number; archive:number; backup:number; // projected average physical bytes
  railway:number; edge:number; copied:number; retrieved:number; minimumHoursBytes:number;
  gateways:boolean; worker:boolean;
};

// Net Jan 2027 tariff. Accumulate quantities first. Round each provider component
// upwards to micro USD once per UTC month, never per block or per API replica.
export function vaultQuote(u:VaultUsage, usdPerEUR:number) {
  for (const k of ["hours","standard","archive","backup","railway","edge","copied","retrieved","minimumHoursBytes"] as const)
    if (!Number.isFinite(u[k])||u[k]<0) throw Error("Invalid "+k);
  if (!Number.isFinite(usdPerEUR)||usdPerEUR<.1||usdPerEUR>10||u.hours<672||u.hours>744)
    throw Error("Invalid vault pricing period or rate");
  const gi=2**30, gb=1e9, tb=1e12, n=Math.ceil(u.standard/gi);
  const euro=(v:number)=>safeAmount(Math.ceil(v*usdPerEUR*1e6));
  const usd=(v:number)=>safeAmount(Math.ceil(v*1e6));
  const stock=u.standard+u.archive;
  const lines={
    standard:euro(u.hours*(Math.min(n,51200)*.00001917+
      Math.min(460800,Math.max(0,n-51200))*.00001712+Math.max(0,n-512000)*.00001506)),
    activeArchive:euro((Math.ceil(u.archive/gi)*u.hours+u.minimumHoursBytes/gi)*.00000617),
    archiveReads:euro(u.retrieved/gi*.018),
    // Keep at least a full copy plus the planned 10% history until invoiced.
    glacier:euro(Math.ceil(Math.max(stock*1.1,u.backup)/gb)*.000082*u.hours/24),
    manifests:euro(Math.ceil((u.manifest??0)/gb)*.000023*u.hours),
    metadataUSD:usd(stock*.002/gb*.15*u.hours/720),
    compute:euro(stock/tb),
    // Reserve the reference traffic or actual accumulated traffic, whichever is
    // larger. Count real fallback traffic even with external workers enabled.
    railwayUSD:usd((Math.max(u.gateways?0:stock*.35,u.railway)+
      (u.worker?0:Math.max(stock*.10,u.copied)))/gb*.05),
    gateways:euro(u.gateways?20+Math.max(0,u.edge/tb-40):0),
    backupWorker:euro(u.worker?10+Math.max(0,u.copied/tb-20):0),
    requests:0,
  };
  return {lines,micros:safeAmount(Object.values(lines).reduce((a,b)=>a+b,0))};
}

// The one-row stock tracks physical keys, including abandoned PUTs until
// successful DELETE. No account IDs or file names in the monthly journal.
export const vaultCostSchema = `
CREATE TABLE IF NOT EXISTS vault_inventory (
 object_id uuid PRIMARY KEY, bytes bigint NOT NULL CHECK(bytes>0), cold_at timestamptz,
 approximate boolean NOT NULL DEFAULT false, retry_after timestamptz);
CREATE INDEX IF NOT EXISTS vault_unknown_size ON vault_inventory(object_id) WHERE approximate;
CREATE INDEX IF NOT EXISTS vault_warm ON vault_inventory(object_id) WHERE cold_at IS NULL;
CREATE TABLE IF NOT EXISTS vault_copies (
 object_id uuid PRIMARY KEY, bytes bigint NOT NULL CHECK(bytes>0), copied_at timestamptz NOT NULL DEFAULT now(),
 retired_at timestamptz);
CREATE INDEX IF NOT EXISTS vault_retire ON vault_copies(retired_at) WHERE retired_at IS NOT NULL;
CREATE TABLE IF NOT EXISTS vault_snapshots (
 id uuid PRIMARY KEY, started timestamptz NOT NULL DEFAULT now(), completed timestamptz, pages int DEFAULT 0, manifest_bytes bigint NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS vault_stock (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), since timestamptz NOT NULL,
 warm bigint NOT NULL DEFAULT 0 CHECK(warm>=0), cold bigint NOT NULL DEFAULT 0 CHECK(cold>=0),
 backup bigint NOT NULL DEFAULT 0 CHECK(backup>=0));
CREATE TABLE IF NOT EXISTS vault_month (
 month date PRIMARY KEY, warm_seconds numeric NOT NULL DEFAULT 0, cold_seconds numeric NOT NULL DEFAULT 0,
 backup_seconds numeric NOT NULL DEFAULT 0, railway bigint NOT NULL DEFAULT 0, edge bigint NOT NULL DEFAULT 0,
 copied bigint NOT NULL DEFAULT 0, retrieved bigint NOT NULL DEFAULT 0, early numeric NOT NULL DEFAULT 0,
 puts bigint NOT NULL DEFAULT 0, gets bigint NOT NULL DEFAULT 0, removes bigint NOT NULL DEFAULT 0,
 edge_paid boolean DEFAULT false, worker_paid boolean DEFAULT false, charge_id bigint UNIQUE REFERENCES charges(id),
 detail jsonb, dirty boolean NOT NULL DEFAULT true, closed boolean NOT NULL DEFAULT false);
CREATE INDEX IF NOT EXISTS vault_dirty ON vault_month(month) WHERE NOT closed;
CREATE OR REPLACE FUNCTION vault_tick(dw bigint,dc bigint,dbk bigint,
 rail bigint,edgebytes bigint,copybytes bigint,readbytes bigint,earlyfee numeric,
 nput int,nget int,ndel int) RETURNS void LANGUAGE plpgsql AS $$
DECLARE s vault_stock; t timestamptz; m date; stop_at timestamptz; dt numeric;
BEGIN
 SELECT * INTO STRICT s FROM vault_stock WHERE singleton FOR UPDATE;
 t:=greatest(clock_timestamp(),s.since);
 LOOP
   m:=date_trunc('month',s.since AT TIME ZONE 'UTC')::date;
   stop_at:=(m+interval '1 month') AT TIME ZONE 'UTC';
   dt:=extract(epoch FROM least(t,stop_at)-s.since);
   INSERT INTO vault_month(month,warm_seconds,cold_seconds,backup_seconds)
     VALUES(m,dt*s.warm,dt*s.cold,dt*s.backup)
   ON CONFLICT(month) DO UPDATE SET
     warm_seconds=vault_month.warm_seconds+excluded.warm_seconds,
     cold_seconds=vault_month.cold_seconds+excluded.cold_seconds,
     backup_seconds=vault_month.backup_seconds+excluded.backup_seconds, dirty=true;
   EXIT WHEN t<stop_at;
   s.since:=stop_at;
 END LOOP;
 UPDATE vault_stock SET since=t,warm=warm+dw,cold=cold+dc,backup=backup+dbk;
 UPDATE vault_month SET railway=railway+rail,edge=edge+edgebytes,copied=copied+copybytes,
   retrieved=retrieved+readbytes,early=early+earlyfee,puts=puts+nput,gets=gets+nget,removes=removes+ndel
   WHERE month=m;
END $$;
CREATE OR REPLACE FUNCTION vault_stock_delta() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE w bigint:=0; c bigint:=0; b bigint:=0; earlyfee numeric:=0;
BEGIN
 IF TG_TABLE_NAME='vault_copies' THEN
   b:=CASE WHEN TG_OP='INSERT' THEN NEW.bytes ELSE -OLD.bytes END;
 ELSE
   IF TG_OP<>'INSERT' THEN
     IF OLD.cold_at IS NULL THEN w:=-OLD.bytes;
     ELSE
       c:=-OLD.bytes;
       IF TG_OP='DELETE' THEN
         earlyfee:=OLD.bytes*greatest(0,2190-extract(epoch FROM clock_timestamp()-OLD.cold_at)/3600);
       END IF;
     END IF;
   END IF;
   IF TG_OP<>'DELETE' THEN
     IF NEW.cold_at IS NULL THEN w:=w+NEW.bytes; ELSE c:=c+NEW.bytes; END IF;
   END IF;
 END IF;
 PERFORM vault_tick(w,c,b,0,0,0,0,earlyfee,0,0,CASE WHEN TG_OP='DELETE' THEN 1 ELSE 0 END);
 RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER vault_stock_change AFTER INSERT OR DELETE OR UPDATE OF cold_at,bytes ON vault_inventory
 FOR EACH ROW EXECUTE FUNCTION vault_stock_delta();
CREATE OR REPLACE TRIGGER vault_copy_change AFTER INSERT OR DELETE ON vault_copies
 FOR EACH ROW EXECUTE FUNCTION vault_stock_delta();
`;

// One-time migration under the same schema lock as the vault. Upper bound for
// legacy compressed blocks until their true length is observed.
export async function initializeVaultCost(db:Db) {
  const started=await db.query("INSERT INTO vault_stock(since) VALUES(clock_timestamp()) ON CONFLICT DO NOTHING");
  if (started.rowCount) {
    await db.query(`INSERT INTO vault_inventory(object_id,bytes,approximate)
      SELECT p.object_id,max(least(4194304::bigint,f.bytes-4194304::bigint*p.slot)),true
      FROM vault_parts p JOIN vault_files f ON f.id=p.file_id GROUP BY p.object_id ON CONFLICT DO NOTHING`);
  }
}

export async function recordPut(db:Db,key:string,bytes:number,edge:boolean) {
  if (!pricedVault()) return;
  await db.query(`WITH added AS (INSERT INTO vault_inventory(object_id,bytes) VALUES($1,$2)
    ON CONFLICT DO NOTHING RETURNING bytes)
    SELECT vault_tick(0,0,0,CASE WHEN $3 THEN 0 ELSE bytes END,
      CASE WHEN $3 THEN bytes ELSE 0 END,0,0,0,1,0,0) FROM added`,[key,bytes,edge]);
}
export async function recordRead(db:Db,key:string,stored:number,sent:number,edge:boolean,copy=0) {
  if (!pricedVault()) return;
  await db.query(`WITH corrected AS (UPDATE vault_inventory SET bytes=$2,approximate=false
    WHERE object_id=$1 AND approximate RETURNING object_id)
    SELECT vault_tick(0,0,0,$3,$4,$5,CASE WHEN cold_at IS NULL THEN 0 ELSE $2::bigint END,0,0,1,0)
      FROM vault_inventory WHERE object_id=$1`,[key,stored,edge?0:sent,edge?sent:0,copy]);
}


// Caller holds the pool transaction lock. A new estimate replaces the same
// external line. Existing funding triggers debit/refund only the net change.
export async function syncVaultCost(db:Db,rate:number,tick=false) {
  if (!pricedVault()) return;
  if (tick) await db.query("SELECT vault_tick(0,0,0,0,0,0,0,0,0,0,0)");
  if (!tick) {
    const current=await db.query("SELECT FROM vault_month WHERE month=date_trunc('month',clock_timestamp() AT TIME ZONE 'UTC')::date");
    if (!current.rowCount) await db.query("SELECT vault_tick(0,0,0,0,0,0,0,0,0,0,0)");
  }
  const gateways=process.env.LUKAS_FILES_TRANSFER==="pair";
  const worker=process.env.LUKAS_FILES_BACKUP_ROUTE==="worker";
  const {rows}=await db.query(`SELECT v.month::text period,v.charge_id,c.estimated,c.micros,
      v.edge_paid OR $1 gateways,v.worker_paid OR $2 worker,
      (duration/3600)::int hours, remaining=0 finished,
      ceil((warm_seconds+s.warm*remaining)/duration)::float8 standard,
      ceil((cold_seconds+s.cold*remaining)/duration)::float8 archive,
      ceil((backup_seconds+s.backup*remaining)/duration)::float8 backup,
      (SELECT coalesce(sum(manifest_bytes),0)::float8 FROM vault_snapshots
        WHERE started>=(v.month::timestamp AT TIME ZONE 'UTC')-interval '30 days'
        AND started<((v.month+interval '1 month') AT TIME ZONE 'UTC')) AS manifest,
      v.railway::float8,v.edge::float8,v.copied::float8,v.retrieved::float8,v.early::float8 AS "minimumHoursBytes",
      least($3::numeric,p.rate,p.actual_rate)::float8 fx
    FROM vault_month v CROSS JOIN vault_stock s
    LEFT JOIN charges c ON c.id=v.charge_id LEFT JOIN pool_periods p ON p.month=v.month
    CROSS JOIN LATERAL (SELECT extract(epoch FROM (v.month+interval '1 month')-v.month::timestamp) duration,
      greatest(0,extract(epoch FROM ((v.month+interval '1 month') AT TIME ZONE 'UTC')-s.since)) remaining) h
    WHERE NOT v.closed AND v.dirty ORDER BY v.month FOR UPDATE OF v`,[gateways,worker,rate]);
  for (const r of rows) {
    const {micros,lines}=vaultQuote(r,r.fx);
    if (r.charge_id && !r.estimated) throw Error("Vault month already invoiced");
    let id=r.charge_id;
    if (!id && micros) {
      id=(await db.query(`INSERT INTO charges(model,plan,pot,at,micros,paid,estimated,input,cached,output)
        VALUES('storage','external','other',$1::date::timestamp AT TIME ZONE 'UTC',$2,true,true,0,0,0)
        RETURNING id`,[r.period,micros])).rows[0].id;
    } else if (id && Number(r.micros)!==micros) {
      await db.query("UPDATE charges SET micros=$2 WHERE id=$1 AND estimated",[id,micros]);
    }
    await db.query(`UPDATE vault_month SET charge_id=$2,detail=$3,dirty=false,closed=$4,
        edge_paid=$5,worker_paid=$6 WHERE month=$1`,
      [r.period,id,{lines,rate:r.fx,averageBytes:{standard:r.standard,activeArchive:r.archive,backup:r.backup}},
        r.finished,r.gateways,r.worker]);
  }
}

export async function vaultReport(db:Db) {
  if (!pricedVault()) return {enabled:false};
  const {rows:[meter]}=await db.query(`SELECT v.month::text month,v.charge_id AS "chargeId",v.detail AS projection,
    v.dirty, v.puts,v.gets,v.removes,v.railway,v.edge,v.copied,v.retrieved,
    s.warm,s.cold,s.backup,s.since AS "meterAt",c.micros,c.estimated,
    (SELECT max(completed) FROM vault_snapshots) AS "backupAt",
    EXISTS(SELECT FROM vault_inventory WHERE approximate) AS "legacyEstimate"
    FROM vault_stock s LEFT JOIN vault_month v ON v.month=date_trunc('month',now() AT TIME ZONE 'UTC')::date
    LEFT JOIN charges c ON c.id=v.charge_id`);
  return {enabled:true,includedInLedger:true,currency:"micro-USD",meter:meter??null};
}

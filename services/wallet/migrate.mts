// SPDX-License-Identifier: AGPL-3.0-only
// Operator-only offline migration. The worker never receives source database access.
import { readFileSync } from "node:fs";
import pg from "pg";
import { decrypt, encrypt } from "../../artifacts/api-server/src/lib/vault";
import { WALLET_TENANT as tenant } from "../../artifacts/api-server/src/lib/wallet-scope";
if(!process.env.LUKAS_WALLET_TENANT || process.argv[2]!=="--copy-offline") throw Error("Explicit migration scope required");
const read=(file:string)=>readFileSync("/run/secrets/"+file,"utf8").trim();
const from=read("source_url"),to=read("target_admin_url"),old=read("source_key"),key=read("wallet_key");
if(!old || key===old || from===to || !/^[a-f0-9]{64}$/.test(key)) throw Error("Separate keys and databases required");
const source=new pg.Client(from),target=new pg.Client(to);
try {
  await source.connect(); await target.connect();
  await source.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  await target.query("BEGIN");
  await target.query("LOCK TABLE lukas_wallet,lukas_wallet_code,wallet_receipts IN ACCESS EXCLUSIVE MODE");
  for(const name of ["lukas_wallet","lukas_wallet_code","wallet_receipts"]){
    if((await target.query("SELECT 1 FROM "+name+" LIMIT 1")).rowCount) throw Error();
  }
  const entries=await source.query("SELECT * FROM lukas_wallet WHERE tenant_id=$1",[tenant]);
  for(const row of entries.rows){
    process.env.LUKAS_TRESOR_SCHLUESSEL=old;
    const plain=decrypt(row.geheim);
    process.env.LUKAS_TRESOR_SCHLUESSEL=key;
    const saved=await target.query(`INSERT INTO lukas_wallet(tenant_id,id,revision,art,titel,domain,sitzung,anzeige,geheim,quelle,zuletzt_benutzt,created_at,updated_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING geheim`,
      [tenant,row.id,row.revision,row.art,row.titel,row.domain,row.sitzung,row.anzeige,encrypt(plain),row.quelle,row.zuletzt_benutzt,row.created_at,row.updated_at]);
    if(decrypt(saved.rows[0].geheim)!==plain) throw Error();
  }
  const codes=await source.query("SELECT * FROM lukas_wallet_code WHERE tenant_id=$1",[tenant]);
  for(const row of codes.rows) await target.query("INSERT INTO lukas_wallet_code(tenant_id,hash,fehlversuche,gesperrt_bis,updated_at) VALUES($1,$2,$3,$4,$5)",[tenant,row.hash,row.fehlversuche,row.gesperrt_bis,row.updated_at]);
  await target.query("SELECT setval('lukas_wallet_id_seq',coalesce(max(id),1),max(id) IS NOT NULL) FROM lukas_wallet");
  await target.query("COMMIT");
} catch { await target.query("ROLLBACK").catch(()=>{}); process.exitCode=1; console.error("Offline transfer failed. Inspect target before retry."); }
finally{delete process.env.LUKAS_TRESOR_SCHLUESSEL; await Promise.allSettled([source.end(),target.end()]);}

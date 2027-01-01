// SPDX-License-Identifier: AGPL-3.0-only
// Operator process, never imported from the server. No production connection mode.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { inventory, destination, manifest, personal } from './inventory.mjs';
import { mac } from './prepare-copy.mjs';
import { space, transferFiles } from './move-files.mjs';

const { Client } = createRequire(new URL('../../lib/db/package.json',import.meta.url))('pg');
const requireSafe = value => { if (!value) throw Error('HOLD'); };
const sql = name => readFileSync(new URL(name,import.meta.url),'utf8');
// Never restore executable jobs, pending tool calls, transport or provider state.
const backupOnly = ['media_jobs','code_proposals','dauerauftraege'];
const mapped = personal.filter(name=>!backupOnly.includes(name));

async function open(cfg,write) {
  requireSafe(cfg.restore==='isolated-copy' && typeof cfg.socket==='string' && /^\/[a-zA-Z0-9_/-]+$/.test(cfg.socket)
    && [cfg.database,cfg.user].every(s=>typeof s==='string' && /^review_[a-z0-9_]+$/.test(s)));
  const db=new Client({host:cfg.socket,port:5432,database:cfg.database,user:cfg.user,ssl:false,
    application_name:'offline-personal-candidate',connectionTimeoutMillis:5000,
    options:'-c default_transaction_read_only=on -c search_path=pg_catalog -c lock_timeout=2000 -c statement_timeout=300000'});
  db.on('error',()=>{process.stderr.write('HOLD DISCONNECTED\n');process.exit(2);});
  await db.connect();
  try {
    await db.query(write?'BEGIN ISOLATION LEVEL SERIALIZABLE READ WRITE':'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await db.query("SET LOCAL TIME ZONE 'UTC'; SET LOCAL bytea_output='hex'; SET LOCAL row_security=off");
    const { rows:[g] }=await db.query(`SELECT current_database()=$1 AND current_user=$2 AND inet_server_addr() IS NULL
      AND current_setting('transaction_read_only')=$3 AND NOT rolsuper AND NOT rolbypassrls AND NOT rolreplication AS ok
      FROM pg_roles WHERE rolname=current_user`,[cfg.database,cfg.user,write?'off':'on']);
    requireSafe(g?.ok);
    return db;
  } catch (e) { await db.end(); throw e; }
}

async function stage(source,target,receipt) {
  for (const kind of mapped) {
    // Keep numbers and timestamps as PostgreSQL JSON text throughout, even beyond JS safe integers.
    const drop=['attachments','attachment_chunks'].includes(kind)?"-'data'":"";
    await source.query(`DECLARE move_rows NO SCROLL CURSOR FOR
      SELECT (to_jsonb(r)${drop})::text AS doc FROM public.lukas_${kind} r`);
    let count=0;
    for (;;) {
      const {rows}=await source.query('FETCH FORWARD 128 FROM move_rows');
      if (!rows.length) break;
      const batch='['+rows.map(row=>row.doc).join(',')+']';
      count+=(await target.query('INSERT INTO pg_temp.incoming(kind,doc) SELECT $1,d FROM jsonb_array_elements($2::jsonb) d',[kind,batch])).rowCount;
    }
    await source.query('CLOSE move_rows');
    requireSafe(count===receipt.personal.tables[kind].count);
  }
}

async function seal(target,cfg,key,plan) {
  const snapshot=await inventory(target,{...cfg,phase:'before',baseline:undefined});
  const entries=await manifest(target,key,'ledger/v1','cloud.personal_move_items r WHERE r.account_id=$1',[cfg.account]);
  return mac(key,JSON.stringify([plan,snapshot,entries]));
}

async function undo(target,cloud,receipt) {
  const args=[cloud.account];
  // Only ids inserted by this run. Reused facts never receive a ledger FK.
  for (const [table,column] of [['facts','fact'],['project_books','book'],['learned_skills','skill'],['conversations','room']]) {
    await target.query(`DELETE FROM cloud.${table} t WHERE t.account_id=$1 AND t.id IN
      (SELECT i.${column} FROM cloud.personal_move_items i WHERE i.account_id=$1 AND i.${column} IS NOT NULL)`,args);
  }
  await target.query('DELETE FROM cloud.personal_moves WHERE account_id=$1',args);
  await inventory(target,{...cloud,phase:'rollback',baseline:receipt.cloud});
  return {status:'CANDIDATE_REVERTED'};
}

async function run(source,target,input,key,mode) {
  const {personal:src,cloud,receipt,receiptMac}=input;
  const args=[cloud.account,cloud.source];
  if (mode!=='plan') await target.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",['move/'+cloud.account]);
  await destination(target,cloud);
  await inventory(source,{...src,phase:'linked',baseline:receipt.personal});
  const plan=mac(key,JSON.stringify(['move/v1',receiptMac,cloud.socket,cloud.database,input.storageBytes,
    input.volumePolicy,mapped,backupOnly,...['move-schema.sql','move-records.sql','move-ledger.sql','move-files.mjs','native-move.mjs','inventory.mjs','prepare-copy.mjs'].map(sql)]));
  if (mode!=='plan') requireSafe(input.approvedPlan===plan && input.reviewedPrivateOwnerData===true &&
    input.confirm===(mode==='import'?'WRITE_ISOLATED_CANDIDATE':'UNDO_ISOLATED_CANDIDATE'));
  const exists=(await target.query("SELECT to_regclass('cloud.personal_moves') IS NOT NULL AS ok")).rows[0].ok;
  if (exists) {
    const { rows }=await target.query('SELECT * FROM cloud.personal_moves WHERE account_id=$1 OR source_id=$2',args);
    if (rows.length) {
      const row=rows[0];
      requireSafe(rows.length===1 && row.account_id===cloud.account && row.source_id===cloud.source &&
        row.plan_mac===plan && row.after_mac===await seal(target,cloud,key,plan));
      if (mode==='undo') {
        requireSafe(input.approvedAfter===row.after_mac);
        return undo(target,cloud,receipt);
      }
      return {status:'ALREADY_STAGED',afterMac:row.after_mac};
    }
  }
  requireSafe(mode!=='undo');
  await inventory(target,{...cloud,phase:'linked',baseline:receipt.cloud});
  const storage=await space(source,target,input,key);
  const counts=Object.fromEntries(mapped.map(k=>[k,receipt.personal.tables[k].count]));
  if (mode==='plan') return {status:storage.fits?'REVIEW_REQUIRED':'HOLD_CAPACITY',storage,counts,
    backupOnly,unclassified:receipt.personal.tables.archiveOnly.count,...(storage.fits?{planMac:plan}:{})};
  requireSafe(storage.fits);
  await target.query(sql('move-schema.sql'));
  await target.query('INSERT INTO cloud.personal_moves(account_id,source_id,plan_mac) VALUES($1,$2,$3)',[...args,plan]);
  await target.query('INSERT INTO pg_temp.recipient VALUES($1)',[cloud.account]);
  await stage(source,target,receipt);
  if (storage.external.count) await target.query("INSERT INTO pg_temp.incoming(kind,doc) VALUES('volume',$1)",[{id:0,title:'Dateien vom persönlichen Server'}]);
  await target.query(sql('move-records.sql'));
  await transferFiles(source,target,input,key,storage.external);
  await target.query(sql('move-ledger.sql'));
  const afterMac=await seal(target,cloud,key,plan);
  await target.query('UPDATE cloud.personal_moves SET after_mac=$2 WHERE account_id=$1',[cloud.account,afterMac]);
  return {status:'ISOLATED_CANDIDATE_ONLY',counts,storage,afterMac};
}

async function main() {
  requireSafe(process.argv.length===2 && !process.stdin.isTTY && process.getuid()!==0);
  const input=JSON.parse(readFileSync(0,'utf8'));
  const {personal:p,cloud:c,receipt,receiptMac,restoreProof,mode='plan'}=input;
  requireSafe(['plan','import','undo'].includes(mode) && p.scope==='personal' && c.scope==='cloud' &&
    p.purpose==='personal-link' && c.purpose===p.purpose && p.key===c.key && /^[a-f0-9]{64}$/.test(p.key) &&
    p.account===c.account && p.source===c.source && p.next===c.next && (p.socket!==c.socket || p.database!==c.database));
  const key=Buffer.from(p.key,'hex');
  requireSafe(receipt.version===1 && mac(key,JSON.stringify(receipt))===receiptMac &&
    restoreProof===mac(key,'restore/v1:'+receiptMac) && receipt.original!==mac(key,JSON.stringify([p.socket,p.database])));
  const source=await open(p,false);
  try {
    const target=await open(c,mode!=='plan');
    try {
      const result=await run(source,target,input,key,mode);
      await source.query('ROLLBACK');
      await target.query(mode==='plan'?'ROLLBACK':'COMMIT');
      process.stdout.write(JSON.stringify(result)+'\n');
    } finally { await target.end(); } // disconnect rolls back on any failure
  } finally { await source.end(); }
}
main().catch(()=>{ process.stderr.write('HOLD MOVE_INCOMPLETE\n'); process.exitCode=2; });

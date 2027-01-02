// SPDX-License-Identifier: AGPL-3.0-only
import type pg from "pg";
import { inTransaction, type Db } from "./db";
import { reconcileProjects } from "./project-evidence";

// Never expose raw commands, contact details, model input, credentials or other accounts.
export async function actionCenter(db:Db,account:string,owner:boolean){
  await reconcileProjects(db,account);
  await db.query(`UPDATE chat_actions a SET state=CASE state WHEN 'waiting' THEN 'skipped' ELSE 'uncertain' END,
    changed_at=now() WHERE a.account_id=$1 AND a.state IN ('waiting','running') AND changed_at<now()-interval '15 minutes'
    AND NOT EXISTS(SELECT FROM project_runs r WHERE r.account_id=$1 AND r.id=a.execution_id
      AND r.phase IN ('active','stopping','authorized','waiting'))`,[account]);
  return (await db.query(`SELECT * FROM (
    SELECT 'chat:'||a.id AS id,a.tool,a.created_at AS "createdAt",a.revision::text AS revision,
      coalesce(a.evidence->>'level','unconfirmed') AS level,left(a.execution_id::text,12) AS reference
    FROM chat_actions a LEFT JOIN conversations c ON (c.id,c.account_id)=(a.conversation_id,a.account_id)
    WHERE a.account_id=$1 AND c.lock_hash IS NULL AND a.state='uncertain'
      AND NOT EXISTS(SELECT FROM project_runs r WHERE r.account_id=$1 AND r.id=a.execution_id AND r.phase IN ('active','stopping','authorized','waiting','unknown'))
    UNION ALL
    SELECT 'project:'||r.id,r.kind,r.created,r.attempt_nonce::text,'unconfirmed',left(r.id::text,12)
      FROM project_runs r WHERE r.account_id=$1 AND r.phase='unknown' AND r.observation IS NULL
      AND NOT EXISTS(SELECT FROM chat_actions a JOIN conversations c ON (c.id,c.account_id)=(a.conversation_id,a.account_id)
        WHERE a.account_id=$1 AND a.execution_id=r.id AND c.lock_hash IS NOT NULL)
    UNION ALL
    SELECT 'news:'||execution_id,'newsletter',at,nonce::text,'unconfirmed',mail_id::text||' / '||left(execution_id::text,12)
      FROM news_sent WHERE $2::boolean AND stage='uncertain' AND observation IS NULL
    ) pending ORDER BY "createdAt" LIMIT 200`,[account,owner])).rows;
}

export async function observeAction(pool:pg.Pool,account:string,owner:boolean,id:string,body:any){
  if(!body || Object.keys(body).sort().join()!=="outcome,revision,tool" ||
    !["done","absent"].includes(body.outcome) || typeof body.tool!=="string" ||
    typeof body.revision!=="string" || !/^[0-9a-f-]{36}$/i.test(body.revision))return false;
  const [kind,key,...extra]=id.split(":");
  if(extra.length || !key || !(kind==="chat"?/^[1-9]\d{0,9}$/:/^[a-f0-9-]{36}$/i).test(key))return false;
  const args=[account,key,body.revision,body.outcome,body.tool];
  if(kind==="news" && owner && body.tool==="newsletter")
    return (await pool.query(`UPDATE news_sent SET observation=$3 WHERE execution_id::text=$1 AND nonce::text=$2
      AND stage='uncertain' AND observation IS NULL`,[key,body.revision,body.outcome])).rowCount===1;
  if(kind==="chat")
    return (await pool.query(`UPDATE chat_actions a SET state='reviewed',observation=$4,changed_at=now()
      WHERE account_id=$1 AND id::text=$2 AND revision::text=$3 AND tool=$5 AND state='uncertain'
      AND NOT EXISTS(SELECT FROM conversations c WHERE c.id=a.conversation_id AND c.lock_hash IS NOT NULL)
      AND NOT EXISTS(SELECT FROM project_runs r WHERE r.account_id=a.account_id AND r.id=a.execution_id
        AND r.phase IN ('unknown','active','stopping','waiting','authorized'))`,args)).rowCount===1;
  if(kind!=="project")return false;
  return inTransaction(pool,async db=>{
    const changed=await db.query(`UPDATE project_runs r SET observation=$4 WHERE r.account_id=$1 AND r.id::text=$2
      AND attempt_nonce::text=$3 AND kind=$5 AND phase='unknown' AND observation IS NULL
      AND NOT EXISTS(SELECT FROM chat_actions a JOIN conversations c ON c.id=a.conversation_id
        WHERE a.account_id=r.account_id AND a.execution_id=r.id AND c.lock_hash IS NOT NULL)`,args);
    if(!changed.rowCount)return false;
    await db.query(`UPDATE chat_actions SET state='reviewed',observation=$3,changed_at=now()
      WHERE account_id=$1 AND execution_id::text=$2 AND state IN ('uncertain','running')`,[account,key,body.outcome]);
    return true;
  });
}

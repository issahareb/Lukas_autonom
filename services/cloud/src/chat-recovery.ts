// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import {evidenceHash} from "@workspace/lukas-core/agent/execution-evidence";
import {validExit} from "./project-evidence";
import type {Progress} from "@workspace/lukas-core/agent/chat-checkpoint";
import {randomUUID} from "node:crypto";
import type pg from "pg";
import type {Db} from "./db";
import type {Question} from "./chat";

export const chatSchema=`
CREATE TABLE IF NOT EXISTS active_chats(
 conversation_id int PRIMARY KEY,account_id uuid NOT NULL,question_id int NOT NULL,
 turn_key text NOT NULL,holder uuid NOT NULL,options jsonb NOT NULL,
 created timestamptz NOT NULL DEFAULT now(),due timestamptz NOT NULL DEFAULT now()+interval '35 seconds',
 cancelled boolean NOT NULL DEFAULT false,pending text,effect_id integer,progress jsonb NOT NULL DEFAULT '[]',
 FOREIGN KEY(conversation_id,account_id) REFERENCES conversations(id,account_id) ON DELETE CASCADE,
 FOREIGN KEY(question_id,conversation_id) REFERENCES messages(id,conversation_id) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS chat_recovery_due ON active_chats(due);
CREATE TABLE IF NOT EXISTS chat_request_ids(
 account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE, turn_key text NOT NULL,
 question_id int NOT NULL REFERENCES messages ON DELETE CASCADE, PRIMARY KEY(account_id,turn_key));
`;
export type Claim={account_id:string;conversation_id:number;question_id:number;turn_key:string;holder:string;
 pending:string|null;effect_id?:number;cancelled:boolean;progress:Progress[];content:string;options:Pick<Question,"language"|"zone"|"asks"|"figures">&{own?:string;selection?:string|null}};
export type Ticket={id:string;account:string;conversation:number;holder:string};
export const key=(t:Ticket)=>[t.account,t.conversation,t.holder];
export async function beginChat(db:Db,t:Ticket,q:Question,message:number,own:string|undefined,turns:number){
  await db.query("SELECT id FROM accounts WHERE id=$1 FOR UPDATE",[t.account]);
  const count=await db.query("SELECT count(*)::int AS n FROM active_chats WHERE account_id=$1",[t.account]);
  if(count.rows[0].n>=turns)return false;
  const id=await db.query("INSERT INTO chat_request_ids(account_id,turn_key,question_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",[t.account,t.id,message]);
  if(!id.rowCount)return false;
  const result=await db.query(`INSERT INTO active_chats(account_id,conversation_id,holder,turn_key,question_id,options)
    VALUES($1,$2,$3,$4,$5,$6::jsonb||jsonb_build_object('selection',(SELECT selection FROM computer_projects WHERE account_id=$1 AND selection IS NOT NULL)))
    ON CONFLICT DO NOTHING`,[...key(t),t.id,message,JSON.stringify({language:q.language,zone:q.zone,asks:q.asks,figures:q.figures,own})]);
  return !!result.rowCount;
}
export async function claimChat(pool:pg.Pool){
  const result=await pool.query<Claim>(`WITH picked AS (SELECT conversation_id FROM active_chats WHERE due<now()
    ORDER BY due FOR UPDATE SKIP LOCKED LIMIT 1)
    UPDATE active_chats r SET holder=$1,due=now()+interval '35 seconds' FROM picked p,messages m
    WHERE r.conversation_id=p.conversation_id AND m.id=r.question_id AND m.conversation_id=r.conversation_id
    AND m.role='user' RETURNING r.*,m.content`,[randomUUID()]);
  return result.rows[0];
}
export async function checkpoint(db:Db,t:Ticket,pending:string|null,progress:Progress[]){
  const changed=await db.query(`UPDATE active_chats r SET pending=$4,effect_id=NULL,progress=$5,due=now()+interval '35 seconds'
    FROM accounts a,conversations c WHERE r.account_id=$1 AND r.conversation_id=$2 AND r.holder=$3
    AND NOT r.cancelled AND a.id=$1 AND a.stopped_at IS NULL AND c.id=$2 AND c.account_id=a.id AND c.lock_hash IS NULL`,
    [...key(t),pending,JSON.stringify(progress.slice(-12))]);
  if(!changed.rowCount)throw Error("Chat ownership lost");
}
export async function finishChat(db:Db,t:Ticket,notice?:string){
  const result=await db.query(`WITH closed AS (DELETE FROM active_chats WHERE account_id=$1 AND conversation_id=$2
     AND holder=$3 RETURNING conversation_id,cancelled)
    SELECT * FROM closed`,key(t));
  if(!result.rowCount)return;
  if(notice)await db.query("INSERT INTO messages(conversation_id,role,content) SELECT id,'assistant',$2 FROM conversations WHERE id=$1 AND account_id=$3 AND lock_hash IS NULL",[t.conversation,notice,t.account]);
  return result.rows[0] as {cancelled:boolean};
}

// Only a server-created, completed action in this exact user message can
// bridge the gap after the effect and before the next checkpoint.
export async function confirmedStep(db:Db,r:Claim){
  if(!r.pending||r.pending==='file-handover'||!r.effect_id)return false;
  const receipt=await db.query(`SELECT a.* FROM chat_actions a JOIN active_chats t
    ON t.effect_id=a.id AND t.question_id=a.question_id AND a.account_id=t.account_id AND t.conversation_id=a.conversation_id
    WHERE a.account_id=$1 AND a.conversation_id=$2 AND a.question_id=$3 AND a.id=$4
    AND t.holder=$5 AND NOT t.cancelled AND t.pending=$6 AND (a.tool=$6 OR (a.tool='form_fill' AND $6='browser_do'))`,
    [r.account_id,r.conversation_id,r.question_id,r.effect_id,r.holder,r.pending]);
  const a=receipt.rows[0];
  if(!a || !a.execution_id || !a.input_digest || !a.target_digest)return false;
  if(a.state==="reviewed")return a.observation==="done";
  if(a.tool==="computer_project"){
    const run=(await db.query("SELECT * FROM project_runs WHERE account_id=$1 AND id=$2",[r.account_id,a.execution_id])).rows[0];
    if(run){
      if(!validExit(run) || run.selection!==r.options.selection || run.code!==0)return false;
      await db.query(`UPDATE chat_actions SET state='done',evidence=$4,changed_at=now()
        WHERE account_id=$1 AND id=$2 AND revision=$3 AND state IN ('uncertain','running')`,
        [r.account_id,a.id,a.revision,run.evidence]);
      return ["running","uncertain","done"].includes(a.state);
    }
  }
  const e=a.evidence;
  return a.state==="done" && !!e && e.checkpoint===evidenceHash([r.account_id,r.conversation_id,r.question_id,
    a.execution_id,a.revision,a.tool,a.input_digest,a.target_digest,a.state,e.level,e.output,e.ref,e.seal]);
}

export async function waitingForProject(db:Db,r:Claim){
  if(r.pending!=="computer_project" || !r.effect_id)return false;
  const found=await db.query(`SELECT FROM chat_actions a JOIN project_runs p ON p.account_id=a.account_id
    AND p.id=a.execution_id WHERE a.account_id=$1 AND a.conversation_id=$2 AND a.question_id=$3
      AND a.id=$4 AND p.phase IN ('active','stopping') AND p.heartbeat>now()-interval '2 minutes'`,
    [r.account_id,r.conversation_id,r.question_id,r.effect_id]);
  return !!found.rowCount;
}

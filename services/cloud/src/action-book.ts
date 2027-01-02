// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createHash, randomUUID } from "node:crypto";
import type { Db } from "./db";
import type { ToolResult } from "./tools";

// The account-wide partial index is the arbiter across processes. The chat
// foreign key prevents an action being attached to another account's thread.
export const actionSchema = `
CREATE TABLE IF NOT EXISTS chat_actions (
  id serial PRIMARY KEY, account_id uuid NOT NULL, conversation_id int NOT NULL,
  tool text NOT NULL, fingerprint text NOT NULL, revision uuid NOT NULL,
  state text NOT NULL CHECK(state IN ('waiting','running','skipped','done','uncertain','reviewed')),
  observation text CHECK(observation IN ('done','absent')),
  created_at timestamptz NOT NULL DEFAULT now(), changed_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(conversation_id,account_id) REFERENCES conversations(id,account_id) ON DELETE CASCADE
);
ALTER TABLE chat_actions ADD COLUMN IF NOT EXISTS question_id integer;
CREATE INDEX IF NOT EXISTS chat_effects ON chat_actions(account_id,question_id,fingerprint) WHERE question_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS chat_action_hold ON chat_actions(account_id,fingerprint)
  WHERE state IN ('waiting','running','uncertain');
CREATE INDEX IF NOT EXISTS chat_action_thread ON chat_actions(account_id,conversation_id,id DESC);
`;

const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object") return "{" + Object.entries(value)
    .sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([k,v]) => JSON.stringify(k) + ":" + canonical(v)).join(",") + "}";
  return JSON.stringify(value) ?? "null";
};

// A worker that never crossed the dispatch boundary can safely lose its
// reservation. A lost response after dispatch must never cause a replay.
async function recover(db: Db, account: string, conversation: number | null, fingerprint: string | null) {
  await db.query(`UPDATE chat_actions SET state=CASE state WHEN 'waiting' THEN 'skipped' ELSE 'uncertain' END,
      changed_at=now() WHERE account_id=$1 AND (conversation_id=$2 OR fingerprint=$3)
      AND state IN ('waiting','running') AND changed_at < now()-interval '15 minutes'`,
    [account, conversation, fingerprint]);
}

export async function chatReviews(db: Db, account: string, conversation: number) {
  await recover(db, account, conversation, null);
  return (await db.query(`SELECT a.id,a.conversation_id AS conversation,a.tool,a.created_at AS "createdAt",
    a.revision,NULL::int AS "smsId" FROM chat_actions a JOIN conversations c
    ON (c.id,c.account_id)=(a.conversation_id,a.account_id) WHERE a.account_id=$1 AND a.conversation_id=$2
      AND c.lock_hash IS NULL AND a.state='uncertain' ORDER BY a.id DESC LIMIT 50`, [account, conversation])).rows;
}

export async function reviewAction(db: Db, account: string, conversation: number, id: number, body: unknown) {
  if (!body || typeof body !== "object" || Object.keys(body).sort().join() !== "outcome,revision,tool") return;
  const { outcome, revision, tool } = body as Record<string, unknown>;
  if ((outcome !== "done" && outcome !== "absent") || typeof revision !== "string" ||
      revision.length !== 36 || typeof tool !== "string" || tool.length > 100) return;
  const saved = await db.query(`UPDATE chat_actions a SET state='reviewed',observation=$6,changed_at=now()
    FROM conversations c WHERE a.account_id=$1 AND a.conversation_id=$2 AND a.id=$3 AND a.tool=$4
    AND a.revision::text=$5 AND a.state='uncertain' AND c.id=$2 AND c.account_id=$1 AND c.lock_hash IS NULL`,
    [account, conversation, id, tool, revision, outcome]);
  return saved.rowCount === 1 ? { id, conversation, outcome } : null;
}

export type Dispatch = () => Promise<void>;
export class ActionBook {
  private refused = new Set<string>();
  constructor(private db: Db, private account: string, private conversation: number,
    private allowed: () => Promise<boolean>,private question?:number,private resumed=false,private holder?:string) {}

  async perform(tool: string, args: unknown, work: (dispatch: Dispatch) => Promise<ToolResult>): Promise<ToolResult> {
    const { db, account, conversation } = this;
    const key = createHash("sha256").update(canonical([account, tool, args])).digest("hex");
    const blocked = (text: string): ToolResult => ({ok:false, text: text + " Do not retry or take another path."});
    if (this.refused.has(key)) return blocked("Already declined or unresolved in this turn.");
    if(this.resumed && this.question && (await db.query("SELECT 1 FROM chat_actions WHERE account_id=$1 AND conversation_id=$2 AND question_id=$3 AND fingerprint=$4 AND state IN ('done','reviewed','uncertain','running')",[account,conversation,this.question,key])).rowCount)
      return blocked("This action was already dispatched before recovery. Verify its existing receipt.");
    await recover(db, account, null, key);
    const revision = randomUUID();
    const row = (await db.query<{id:number}>(`INSERT INTO chat_actions(account_id,conversation_id,tool,fingerprint,revision,state,question_id)
      SELECT c.account_id,c.id,$3,$4,$5,'waiting',$6 FROM conversations c JOIN accounts a ON a.id=c.account_id
      WHERE c.account_id=$1 AND c.id=$2 AND c.lock_hash IS NULL AND a.stopped_at IS NULL
      ON CONFLICT DO NOTHING RETURNING id`,[account,conversation,tool,key,revision,this.question??null])).rows[0];
    if (!row) {
      const current = (await db.query<{id:number}>(`SELECT id FROM chat_actions WHERE account_id=$1
        AND conversation_id=$2 AND fingerprint=$3 AND state='uncertain'`,[account,conversation,key])).rows[0];
      return blocked(current ? `Action #${current.id} is unconfirmed. Ask the person to check its result on the action card in this chat.`
        : "Action unavailable, in progress or awaiting review in its original conversation.");
    }
    const where = [account,conversation,row.id,revision];
    let running = false;
    const dispatch = async () => {
      if (running || !await this.allowed()) throw Error("Action unavailable");
      if(this.holder && !(await db.query(`UPDATE active_chats SET effect_id=$4
        WHERE account_id=$1 AND conversation_id=$2 AND holder=$3 AND NOT cancelled AND pending IS NOT NULL`,
        [account,conversation,this.holder,row.id])).rowCount)throw Error("Chat lease lost");
      const claimed = await db.query(`UPDATE chat_actions x SET state='running',changed_at=now()
        FROM conversations c JOIN accounts a ON a.id=c.account_id
        WHERE x.account_id=$1 AND x.conversation_id=$2 AND x.id=$3 AND x.revision=$4 AND x.state='waiting'
        AND c.id=$2 AND c.account_id=$1 AND c.lock_hash IS NULL AND a.stopped_at IS NULL`,where);
      if (claimed.rowCount !== 1) throw Error("Action expired");
      running = true;
    };
    let result: ToolResult | undefined;
    try {
      result = await work(dispatch);
    } finally {
      const state = !running || result?.noEffect ? "skipped" : result?.ok ? "done" : "uncertain";
      if (state !== "done") this.refused.add(key);
      const closed = await db.query(`UPDATE chat_actions SET state=$5,changed_at=now() WHERE account_id=$1
        AND conversation_id=$2 AND id=$3 AND revision=$4 AND state=$6`,[...where,state,running?"running":"waiting"]);
      if (closed.rowCount !== 1) throw Error("Action receipt unavailable");
    }
    if (!running && result.ok) throw Error("Missing action reservation");
    if (running && !result.ok && !result.noEffect) {
      // A command can produce useful output and still have partial side effects.
      // Keep that evidence without turning the exit code into permission to repeat it.
      const output = tool === "computer_run" ? result.text + "\n" : "";
      return { ...result, ...blocked(output + `Action #${row.id} has an uncertain outcome. Ask the person to verify the result in this chat. Approval is not proof of completion.`) };
    }
    return result;
  }
}

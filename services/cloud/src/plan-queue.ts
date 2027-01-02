// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, randomUUID } from "node:crypto";
import type pg from "pg";
import { Declined, type Chats } from "./chat";
import type { Config } from "./config";
import { inTransaction, type Db } from "./db";
import type { DirectOwner, DirectTurn } from "./direct-chat";
import { allowed } from "./permission";
import { handoffAtBoundary, type PlanCheckpoint } from "./plan-continuation";
import { initialPlanState, type PlanEngineState } from "./plan-engine";
import type { PlanProvider } from "./plan-provider";
import { activePlan, planGate } from "./plan-schema";
import type { Language } from "./texts";

export type Work = {
  model: string; language: Language; zone: string; useTools: boolean; useMemory: boolean;
  engine: PlanEngineState; context?: ReturnType<DirectTurn["snapshot"]>;
};
export type Row = {
  account_id: string; conversation_id: number; turn: string; session_digest: string;
  question: number; revision: number; lease: string; state: string; dispatched: boolean;
  decision_id: string | null; approved: boolean | null; sealed: Buffer;
  calls: number; tools: number; helpers: number;
};
export function point(r: Row): PlanCheckpoint {
  return { account: r.account_id, conversation: r.conversation_id, turn: r.turn, message: r.question, revision: r.revision };
}
export const refuse = (status = 409) => new Declined(status, "chatgpt_cloud_unavailable");
export const validTurn = (v: unknown): v is string =>
  typeof v === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v);

const associated = (k: PlanCheckpoint) =>
  Buffer.from(JSON.stringify([k.account, k.conversation, k.turn, k.message, k.revision]));

// Only a sealed per-turn state is persisted. Re-read the current conversation,
// attachments, memory and permissions from their authoritative account stores.
export class PlanQueue {
  private readonly key: Buffer;
  constructor(readonly pool: pg.Pool, readonly config: Config, readonly chats: Chats, readonly provider: PlanProvider) {
    if (config.secret?.length !== 32) throw refuse(403);
    this.key = Buffer.from(hkdfSync("sha256", config.secret, "", "lukas-cloud-plan-work-v1", 32));
  }

  seal(key: PlanCheckpoint, work: Work) {
    const bytes = Buffer.from(JSON.stringify(work));
    if (bytes.length > 40 * 1024 * 1024) throw refuse(413);
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv).setAAD(associated(key));
    const data = Buffer.concat([cipher.update(bytes), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]);
  }
  open(r: Row): Work {
    const data = Buffer.from(r.sealed);
    const cipher = createDecipheriv("aes-256-gcm", this.key, data.subarray(0, 12))
      .setAAD(associated(point(r))).setAuthTag(data.subarray(12, 28));
    return JSON.parse(Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString("utf8"));
  }

  async permitted(account: string, db: Db = this.pool, lock = false) {
    return !!(await db.query(`SELECT 1 FROM plan_rollout WHERE singleton AND enabled
      AND (everyone OR $1::uuid=ANY(pilot))` + (lock ? " FOR SHARE" : ""), [account])).rowCount &&
      await allowed(db, this.config, account);
  }

  async available(account: string) {
    return await this.permitted(account) &&
      !!(await this.pool.query("SELECT 1 FROM accounts WHERE id=$1 AND stopped_at IS NULL", [account])).rowCount &&
      await this.provider.available(account, AbortSignal.timeout(8_000)) === true;
  }

  // The only handoff point is BEFORE any device model or tool dispatch. A
  // second /start for the same turn conflicts with the unique message receipt.
  async submit(owner: DirectOwner, fields: Record<string, unknown>, language: Language, zone: string) {
    const { account, conversation, id: turn, session } = owner;
    const { cloudConsent, useAgents, maxCalls, ...body } = fields;
    if (cloudConsent !== true || !validTurn(turn) || body.turn !== turn ||
        typeof useAgents !== "boolean" || typeof maxCalls !== "number" || !Number.isInteger(maxCalls) ||
        maxCalls < 4 || maxCalls > 96 || typeof body.model !== "string" || !/^[a-zA-Z0-9._:-]{1,100}$/.test(body.model) || /^sk-/i.test(body.model) ||
        !Object.keys(body).every(k => ["turn","content","attachmentIds","model","sprache","zone","useMemory","useTools"].includes(k)))
      throw refuse(400);
    if (!await this.permitted(account)) throw refuse(403);
    const last = await this.status(owner, true);
    if (last.state !== "none") return last;
    const live = this.chats.reservePlan(owner, language, zone);
    try {
      // Reserve a sequence number, never a connection or a transaction, during
      // provider verification. A concurrent change invalidates this snapshot.
      const { rows: [snapshot] } = await this.pool.query<{ message: number; previous: number; expires: Date; stopped: string | null }>(
        `SELECT nextval(pg_get_serial_sequence('messages','id'))::int AS message,
          coalesce((SELECT max(id) FROM messages WHERE conversation_id=c.id),0) AS previous,
          s.plan_stopped_at::text AS stopped,
          least(s.expires_at,clock_timestamp()+interval '20 minutes') AS expires
         FROM accounts a JOIN conversations c ON c.account_id=a.id JOIN sessions s ON s.account_id=a.id
         WHERE a.id=$1 AND c.id=$2 AND s.digest=$3 AND s.expires_at>now() AND a.stopped_at IS NULL AND c.lock_hash IS NULL
           AND NOT EXISTS (SELECT 1 FROM plan_runs WHERE conversation_id=c.id AND `+activePlan+`)
           AND NOT EXISTS (SELECT 1 FROM messages WHERE conversation_id=c.id AND direct_turn=$4)`,
        [account, conversation, session, turn]);
      if (!snapshot) throw refuse();
      const key = { account, conversation, turn, message: snapshot.message, revision: 1 };
      const work: Work = { model: body.model, language, zone, useTools: body.useTools === true,
        useMemory: body.useMemory === true, engine: initialPlanState(maxCalls, useAgents) };
      const result = await handoffAtBoundary({
        inspect: async () => ({ owner: key, activeDevice: this.chats.turnOf(conversation) === live,
          stopped: live.controller.signal.aborted, inFlight: false, pendingAction: false, accountConsent: true,
          backgroundConsentFor: turn, expires: snapshot.expires.getTime() }),
        claimAndQueue: async verified => {
          await live.enqueue(body, verified.message, async (db, limit) => {
            if (!await this.permitted(account, db, true)) throw refuse(403);
            const inserted = await db.query(`INSERT INTO plan_runs
                (account_id,conversation_id,turn,question,session_digest,expires_at,state)
              SELECT $1,$2,$3,$4,$5,$6,'queued' WHERE $6::timestamptz>clock_timestamp()
               AND (SELECT count(*) FROM plan_runs WHERE account_id=$1 AND `+activePlan+`)<$7
               AND (SELECT coalesce(max(id),0) FROM messages WHERE conversation_id=$2 AND id<>$4)=$8
               AND EXISTS (SELECT 1 FROM sessions WHERE account_id=$1 AND digest=$5
                 AND plan_stopped_at IS NOT DISTINCT FROM $9::timestamptz)
               AND NOT EXISTS (SELECT 1 FROM plan_stops WHERE account_id=$1 AND conversation_id=$2 AND turn=$3 AND session_digest=$5)
               AND $4::int>$8::int ON CONFLICT DO NOTHING`,
              [account, conversation, turn, verified.message, session, snapshot.expires, limit, snapshot.previous, snapshot.stopped]);
            if (!inserted.rowCount) throw refuse();
            await db.query("INSERT INTO plan_work(question,sealed) VALUES($1,$2)", [verified.message, this.seal(verified, work)]);
          });
          return "accepted";
        },
      }, { permitsContinuation: k => this.provider.permitsContinuation(k, live.controller.signal, work.model) }, key);
      if (result !== "accepted") throw refuse(result === "denied" ? 403 : 409);
      return { state: "queued", turn, savedMessageId: snapshot.message, calls: 0, tools: 0, helpers: 0 };
    } finally { live.releaseCloud(); }
  }

  async status(owner: DirectOwner, exact = false) {
    const { rows: [row] } = await this.pool.query<Row>(`SELECT r.*,
        CASE WHEN r.state='waiting' AND r.decision_until>clock_timestamp() AND r.expires_at>clock_timestamp()
          THEN w.sealed END AS sealed
      FROM plan_runs r JOIN conversations c ON c.id=r.conversation_id AND c.account_id=r.account_id
      LEFT JOIN plan_work w ON w.question=r.question
      WHERE r.account_id=$1 AND r.conversation_id=$2 AND r.session_digest=$3 AND c.lock_hash IS NULL
        AND ($4::uuid IS NULL OR r.turn=$4) ORDER BY question DESC LIMIT 1`,
      [owner.account, owner.conversation, owner.session, exact ? owner.id : null]);
    if (!row) return { state: "none" };
    const pending = row.sealed && this.open(row).context?.pending;
    const approval = pending && row.decision_id && pending[1].expires && pending[1].expires > Date.now()
      ? { id: row.decision_id, text: pending[1].result.text } : undefined;
    return { state: row.state, turn: row.turn, savedMessageId: row.question, calls: row.calls,
      helpers: row.helpers, tools: row.tools, ...(approval && { approval }) };
  }

  async decide(owner: DirectOwner, id: string, approved: boolean) {
    if (!validTurn(id) || !validTurn(owner.id) || typeof approved !== "boolean") throw refuse(400);
    const { rowCount } = await this.pool.query(`UPDATE plan_runs r SET approved=$6,state='queued'
      FROM plan_rollout g WHERE r.account_id=$1 AND r.conversation_id=$2 AND r.session_digest=$3
        AND r.turn=$4 AND r.state='waiting' AND r.decision_id=$5 AND r.decision_until>clock_timestamp()
        AND r.expires_at>clock_timestamp() AND `+planGate,
      [owner.account, owner.conversation, owner.session, owner.id, id, approved]);
    if (!rowCount) throw refuse();
    return this.status(owner, true);
  }

  async stop(account: string, conversation: number, turn?: string, session?: string) {
    if (turn !== undefined && !validTurn(turn)) return false;
    const row = await inTransaction(this.pool, async db => {
      if (turn && session) {
        // Serialize with the question transaction even if the request reached
        // another replica or the provider's admission check is still pending.
        const place = await db.query(`SELECT c.id FROM conversations c JOIN sessions s ON s.account_id=c.account_id
          WHERE c.account_id=$1 AND c.id=$2 AND s.digest=$3 AND s.expires_at>now() FOR UPDATE OF c`,
          [account, conversation, session]);
        if (!place.rowCount) return;
        await db.query(`INSERT INTO plan_stops(account_id,conversation_id,turn,session_digest)
          VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [account, conversation, turn, session]);
      }
      return (await db.query<{turn: string}>(`UPDATE plan_runs SET state='stopped'
        WHERE account_id=$1 AND conversation_id=$2 AND ($3::uuid IS NULL OR turn=$3)
          AND ($4::text IS NULL OR session_digest=$4) AND `+activePlan+` RETURNING turn`,
        [account, conversation, turn ?? null, session ?? null])).rows[0];
    });
    if (row) this.chats.stop(account, conversation, row.turn);
    return !!row;
  }

  // Expiring an approval means 'no'. A crash before dispatch is recoverable.
  // A crash during a potentially billable operation is never replayed.
  async recover() {
    await this.pool.query(`UPDATE plan_runs r SET state=CASE WHEN dispatched THEN 'uncertain' ELSE 'stopped' END
      WHERE `+activePlan+` AND (expires_at<=now() OR NOT EXISTS
        (SELECT 1 FROM sessions s WHERE s.digest=r.session_digest AND s.account_id=r.account_id AND s.expires_at>now())
        OR NOT EXISTS (SELECT 1 FROM plan_rollout g WHERE `+planGate+`))`);
    await this.pool.query(`UPDATE plan_runs SET state=CASE WHEN dispatched THEN 'uncertain' ELSE 'queued' END,
      lease=NULL,lease_until=NULL WHERE state='running' AND lease_until<=now()`);
    await this.pool.query("UPDATE plan_runs SET state='queued',approved=false WHERE state='waiting' AND decision_until<=now()");
  }

  async claim(): Promise<Row | undefined> {
    const { rows: [row] } = await this.pool.query<Row>(`WITH next AS (
        SELECT r.question FROM plan_runs r, plan_rollout g
        WHERE state='queued' AND r.expires_at>clock_timestamp() AND `+planGate+`
        ORDER BY r.consent_at FOR UPDATE OF r SKIP LOCKED LIMIT 1
      ), claimed AS (
        UPDATE plan_runs r SET state='running',lease=$1,lease_until=clock_timestamp()+interval '30 seconds'
        FROM next WHERE next.question=r.question RETURNING r.*
      ) SELECT claimed.*, w.sealed FROM claimed JOIN plan_work w ON w.question=claimed.question`, [randomUUID()]);
    return row;
  }
}

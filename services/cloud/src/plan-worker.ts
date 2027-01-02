// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { randomUUID } from "node:crypto";
import { logger } from "@workspace/lukas-core/logger";
import { inTransaction, type Db } from "./db";
import type { DirectTurn } from "./direct-chat";
import { advancePlan, type PlanEngineState } from "./plan-engine";
import { PlanQueue, point, refuse, type Row, type Work } from "./plan-queue";
import { planGate } from "./plan-schema";

const fence = `r.question=$1 AND r.lease=$2 AND r.revision=$3 AND r.state='running'
  AND r.lease_until>clock_timestamp() AND r.expires_at>clock_timestamp()
  AND EXISTS (SELECT 1 FROM plan_rollout g WHERE `+planGate+`)
  AND EXISTS (SELECT 1 FROM accounts a JOIN conversations c ON c.account_id=a.id
    JOIN sessions s ON s.account_id=a.id
    WHERE a.id=r.account_id AND c.id=r.conversation_id AND a.stopped_at IS NULL
      AND c.lock_hash IS NULL AND s.digest=r.session_digest AND s.expires_at>clock_timestamp()
      AND r.question=(SELECT max(id) FROM messages WHERE conversation_id=c.id))`;
const ids = (row: Row) => [row.question, row.lease, row.revision];
const counts = (state: PlanEngineState) => [state.calls, state.helpers, state.tools];
class Waiting extends Error {}

// All replicas can poll the same table. Each claim advances at most one
// externally observable step. No database connection is held across I/O.
export class PlanWorker {
  private closing = false;
  private timer?: ReturnType<typeof setInterval>;
  private readonly working = new Set<Promise<void>>();
  private recovering = false;
  constructor(readonly queue: PlanQueue) {}

  private async heartbeat(row: Row) {
    // Deliberately do not revive an expired lease, even if nobody took it yet.
    const result = await this.queue.pool.query(`UPDATE plan_runs r SET lease_until=clock_timestamp()+interval '30 seconds'
      WHERE `+fence, ids(row));
    if (!result.rowCount) throw refuse();
  }

  private async dispatch(row: Row, turn: DirectTurn) {
    await turn.cloudCheck();
    const result = await this.queue.pool.query("UPDATE plan_runs r SET dispatched=true WHERE NOT r.dispatched AND "+fence, ids(row));
    if (!result.rowCount) throw refuse();
    turn.controller.signal.throwIfAborted();
  }

  private async save(row: Row, work: Work, waiting: boolean) {
    const pending = work.context?.pending;
    if (waiting !== !!pending) throw refuse();
    const encrypted = this.queue.seal({ ...point(row), revision: row.revision + 1 }, work);
    await inTransaction(this.queue.pool, async client => {
      const result = await client.query(`UPDATE plan_runs r SET revision=revision+1, state=$4, dispatched=false,
          lease=NULL,lease_until=NULL, approved=NULL, decision_id=$5, decision_until=$6, calls=$7,helpers=$8,tools=$9
          WHERE `+fence, [...ids(row), waiting ? "waiting" : "queued", waiting ? randomUUID() : null,
        pending?.[1].expires ? new Date(pending[1].expires) : null, ...counts(work.engine)]);
      if (!result.rowCount || !(await client.query("UPDATE plan_work SET sealed=$2 WHERE question=$1",
        [row.question, encrypted])).rowCount) throw refuse();
    });
  }

  private async finish(db: Db, row: Row, engine: PlanEngineState) {
    const result = await db.query(`UPDATE plan_runs r SET state='completed',calls=$4,helpers=$5,tools=$6
      WHERE r.dispatched AND `+fence, [...ids(row), ...counts(engine)]);
    if (!result.rowCount) throw refuse();
  }

  async runOne() {
    if (this.closing) return false;
    const { pool, chats, provider } = this.queue;
    const row = await this.queue.claim();
    if (!row) return false;
    let active: DirectTurn | undefined;
    let monitor: ReturnType<typeof setInterval> | undefined;
    try {
      const key = point(row);
      if (this.closing || chats.turnOf(key.conversation)) {
        await pool.query(`UPDATE plan_runs r SET state='queued',lease=NULL,lease_until=NULL WHERE `+fence, ids(row));
        return false;
      }
      const work = this.queue.open(row);
      const turn = active = chats.reservePlan({ account: key.account, conversation: key.conversation,
        session: row.session_digest, id: key.turn }, work.language, work.zone);
      const signal = turn.controller.signal;
      let checking = false;
      monitor = setInterval(() => {
        if (checking) return;
        checking = true;
        void this.heartbeat(row).catch(() => turn.controller.abort()).finally(() => { checking = false; });
      }, 2_000);
      const context = await turn.resumeCloud(key.message, work, work.context);
      if (!await this.queue.permitted(key.account) ||
          await provider.permitsContinuation(key, signal, work.model) !== true) throw refuse(403);
      await turn.cloudCheck();
      try {
        const { state, answer } = await advancePlan(work.engine, { ...context, zone: work.zone }, {
          respond: async request => {
            if (work.context?.pending || row.decision_id) throw refuse();
            await this.dispatch(row, turn);
            return provider.respond(key, { ...request, model: work.model, step: key.turn + "." + key.revision }, signal);
          },
          tool: async request => {
            const pending = work.context?.pending;
            if (!!pending !== !!row.decision_id || pending && (pending[0] !== request.callId || row.approved === null))
              throw refuse();
            await this.dispatch(row, turn);
            const result = await turn.cloudTool(request, row.approved ?? undefined);
            if ("approvalRequired" in result && result.approvalRequired) throw new Waiting();
            return result;
          },
        });
        signal.throwIfAborted();
        if (answer !== undefined) await turn.completeCloud(answer, db => this.finish(db, row, state));
        else await this.save(row, { ...work, engine: state, context: turn.snapshot() }, false);
      } catch (error) {
        if (!(error instanceof Waiting)) throw error;
        await this.save(row, { ...work, context: turn.snapshot() }, true);
      }
    } catch {
      // No exception text or payload in logs. Revoked/stopped/completed rows
      // and leases claimed by a successor cannot be changed by this process.
      await pool.query(`UPDATE plan_runs SET state=CASE WHEN dispatched THEN 'uncertain' ELSE 'failed' END
        WHERE question=$1 AND lease=$2 AND revision=$3 AND state='running'`, ids(row));
    } finally {
      clearInterval(monitor);
      active?.releaseCloud();
    }
    return true;
  }

  start() {
    if (this.timer || this.closing) return;
    const tick = async () => {
      if (this.recovering || this.closing) return;
      this.recovering = true;
      try {
        await this.queue.recover();
        // Keep pool capacity for API traffic and the heartbeat of each worker.
        for (let n = this.working.size; n < 2 && !this.closing; n++) {
          const task = this.drain().catch(() => { logger.warn("Plan worker paused"); })
            .finally(() => this.working.delete(task));
          this.working.add(task);
        }
      } catch { logger.warn("Plan queue unavailable"); }
      finally { this.recovering = false; }
    };
    this.timer = setInterval(() => void tick(), 2_000);
    void tick();
  }

  private async drain() {
    while (!this.closing && await this.runOne()) { /* claim next safe boundary */ }
  }

  async close() {
    this.closing = true;
    clearInterval(this.timer);
    await Promise.allSettled([...this.working]);
  }
}

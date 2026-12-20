// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { randomUUID } from "node:crypto";
import {
  assertLab,
  digest,
  INFRA_RESERVE,
  MAX_ATTEMPTS,
  MAX_MINUTES,
  OUTPUT_TOKENS,
  RETENTION_HOURS,
  readProject,
  receipt,
  type Assignment,
  type Edition,
  type Evidence,
  type CheckFailure,
  type Interaction,
  type Storage,
} from "./project";
import type { Policy, Usage } from "./policy";

type Connection = {
  query(sql: string, values?: any[]): Promise<{ rows: any[]; rowCount: number | null }>;
};
export type Database = Connection & { connect(): Promise<Connection & { release(): void }> };
export type State =
  | "queued"
  | "running"
  | "cleaning"
  | "blocked"
  | "cancelled"
  | "failed"
  | "review"
  | "accepted"
  | "discarded"
  | "superseded"
  | "expired";
export type Job = {
  id: string;
  owner: string;
  edition: Edition;
  state: State;
  phase: string;
  attempt: number;
  lease: string;
  request_key: string;
  fingerprint: string;
  model: string;
  account: string;
  reservation: number;
  environment_id: string;
  sandbox_id: string | null;
  creating: boolean;
  cancel_requested: boolean;
  created_at: Date;
  deadline: Date;
  expires_at: Date;
  assignment: Assignment;
  evidence: Evidence | null;
  error: string | null;
  failures: CheckFailure[];
  usage: Usage[];
};
export type NewJob = { requestId: string; maxMicros: number } & (
  | { brief: string; check: string; interaction?: Interaction; storage?: Storage }
  | { id: string; revision: string; feedback: string }
);
export const scopeOf = (job: Job) =>
  JSON.stringify([
    job.edition,
    job.owner,
    job.id,
    job.expires_at.toISOString(),
    job.assignment.brief,
    job.assignment.feedback,
    job.assignment.interaction?.button,
    job.assignment.interaction?.outcome,
  ]);
export const routeOf = (policy: Policy) => policy.route.provider + ":" + policy.route.model;

export function verified(job: Job, revision?: string): Evidence {
  const e = job.evidence;
  assertLab(
    e &&
      (revision === undefined || revision === e.revision) &&
      e.revision === receipt(scopeOf(job), job.attempt, job.assignment.check, e, job.assignment.storage),
    "stale-revision",
    409,
  );
  return { ...e, project: readProject(JSON.stringify(e.project)) };
}

const schema = `CREATE TABLE IF NOT EXISTS lukas_development_jobs (
  id uuid PRIMARY KEY, edition text NOT NULL, owner text NOT NULL, request_key uuid NOT NULL, fingerprint text NOT NULL,
  model text NOT NULL, account text NOT NULL, reservation integer NOT NULL CHECK (reservation > 0),
  environment_id text NOT NULL, sandbox_id text, creating boolean NOT NULL DEFAULT false,
  state text NOT NULL DEFAULT 'queued', phase text NOT NULL DEFAULT 'queued', lease uuid,
  attempt integer NOT NULL DEFAULT 0, cancel_requested boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  deadline timestamptz NOT NULL DEFAULT now() + interval '${MAX_MINUTES} minutes',
  expires_at timestamptz NOT NULL DEFAULT now() + interval '${RETENTION_HOURS} hours',
  assignment jsonb NOT NULL, evidence jsonb, error text, failures text[] NOT NULL DEFAULT '{}', usage jsonb NOT NULL DEFAULT '[]',
  UNIQUE (edition,owner,request_key)
);
CREATE UNIQUE INDEX IF NOT EXISTS lukas_development_slot ON lukas_development_jobs ((1))
  WHERE state IN ('queued','running','cleaning','blocked');
CREATE INDEX IF NOT EXISTS lukas_development_by_user ON lukas_development_jobs (edition,owner,created_at DESC)`;

export class JobStore {
  constructor(
    readonly pool: Database,
    readonly edition: Edition,
    readonly policy: Policy,
  ) {}

  private async locked<T>(task: (c: Connection) => Promise<T>) {
    const c = await this.pool.connect();
    try {
      await c.query("BEGIN");
      // Serialize admission across users, replicas and midnight rollovers.
      await c.query("SELECT pg_advisory_xact_lock(67240019)");
      const result = await task(c);
      await c.query("COMMIT");
      return result;
    } catch (error) {
      await c.query("ROLLBACK");
      throw error;
    } finally {
      c.release();
    }
  }

  async init() {
    await this.locked(async (c) => {
      await c.query(schema);
    });
  }

  async quote(c: Connection = this.pool) {
    const { account, route, dailyMicros } = this.policy;
    const {
      rows: [rate],
    } = await c.query(
      `SELECT r.maximum_microusd charge, a.limit_microusd - a.reserved_microusd balance
       FROM lukas_spend_routes r JOIN lukas_spend_accounts a ON a.id=r.account_id
       WHERE a.id=$1 AND a.active AND a.expires_at>clock_timestamp() AND r.provider=$2
         AND r.model=$3 AND r.max_output_tokens>=$4`,
      [account, route.provider, route.model, OUTPUT_TOKENS],
    );
    const charge = Number(rate?.charge);
    assertLab(Number.isSafeInteger(charge) && charge > 0 && charge < 1_000_000_000, "budget-unavailable", 503);
    const reservation = INFRA_RESERVE + charge * MAX_ATTEMPTS;
    const {
      rows: [usage],
    } = await c.query(
      `SELECT coalesce(sum(reservation) FILTER (WHERE created_at >=
         (date_trunc('day',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')),0) AS spent,
         bool_or(state IN ('queued','running','cleaning','blocked')) AS busy
       FROM lukas_development_jobs`,
    );
    return {
      reservation,
      budget:
        Number(rate.balance) >= reservation - INFRA_RESERVE && Number(usage.spent) + reservation <= dailyMicros,
      busy: Boolean(usage.busy),
    };
  }

  async submit(owner: string, input: NewJob) {
    const fingerprint = digest(JSON.stringify(input));
    return this.locked(async (c) => {
      const prior = (
        await c.query(
          `SELECT id,fingerprint FROM lukas_development_jobs
        WHERE edition=$1 AND owner=$2 AND request_key=$3`,
          [this.edition, owner, input.requestId],
        )
      ).rows[0];
      if (prior) {
        assertLab(prior.fingerprint === fingerprint, "request-conflict", 409);
        return prior.id as string;
      }
      const { reservation, budget, busy } = await this.quote(c);
      assertLab(!busy, "busy", 409);
      assertLab(input.maxMicros === reservation, "quote-changed", 409);
      assertLab(budget, "budget-unavailable", 409);
      let assignment: Assignment;
      if ("id" in input) {
        const old = await this.get(owner, input.id, c, true);
        assertLab(old.state === "review", "stale-revision", 409);
        const e = verified(old, input.revision);
        assignment = {
          brief: old.assignment.brief,
          check: old.assignment.check,
          interaction: old.assignment.interaction,
          storage: old.assignment.storage,
          previous: e.project,
          feedback: input.feedback,
        };
        await c.query(
          `UPDATE lukas_development_jobs SET state='superseded', assignment='{}', evidence=NULL, updated_at=now() WHERE id=$1`,
          [input.id],
        );
      } else {
        assignment = {
          brief: input.brief,
          check: input.check,
          interaction: input.interaction,
          storage: input.storage,
          feedback: "",
        };
      }
      const id = randomUUID();
      await c.query(
        `INSERT INTO lukas_development_jobs
        (id,edition,owner,request_key,fingerprint,model,account,reservation,environment_id,assignment)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          id,
          this.edition,
          owner,
          input.requestId,
          fingerprint,
          routeOf(this.policy),
          this.policy.account,
          reservation,
          this.policy.environmentId,
          JSON.stringify(assignment),
        ],
      );
      return id;
    });
  }

  async get(owner: string, id: string, c: Connection = this.pool, lock = false): Promise<Job> {
    const row = (
      await c.query(
        `SELECT * FROM lukas_development_jobs WHERE edition=$1 AND owner=$2
      AND id=$3 AND expires_at>clock_timestamp()` + (lock ? " FOR UPDATE" : ""),
        [this.edition, owner, id],
      )
    ).rows[0];
    assertLab(row, "not-found", 404);
    return row;
  }

  async list(owner: string) {
    return (
      await this.pool.query(
        `SELECT id, state, phase, attempt, cancel_requested AS "stopping",
      created_at AS "createdAt", expires_at AS "expiresAt", reservation, error, failures,
      coalesce(evidence->'project'->>'title',left(assignment->>'brief',80),'') AS title
      FROM lukas_development_jobs WHERE edition=$1 AND owner=$2 AND expires_at>clock_timestamp()
      AND state NOT IN ('discarded','superseded') ORDER BY created_at DESC LIMIT 50`,
        [this.edition, owner],
      )
    ).rows;
  }

  async decide(owner: string, id: string, action: "accept" | "discard", revision: string) {
    await this.locked(async (c) => {
      const job = await this.get(owner, id, c, true);
      assertLab(job.state === "review", "stale-revision", 409);
      verified(job, revision);
      const discard = action === "discard";
      const changed = await c.query(
        `UPDATE lukas_development_jobs SET state=$2,
        assignment=CASE WHEN $3 THEN '{}' ELSE assignment END,
        evidence=CASE WHEN $3 THEN NULL ELSE evidence END,updated_at=now()
        WHERE id=$1 AND expires_at>clock_timestamp()`,
        [id, discard ? "discarded" : "accepted", discard],
      );
      assertLab(changed.rowCount, "stale-revision", 409);
    });
  }

  async stop(owner: string, id: string) {
    const result = await this.pool.query(
      `UPDATE lukas_development_jobs SET cancel_requested=true,
        state=CASE WHEN state='queued' THEN 'cancelled' ELSE state END,
        assignment=CASE WHEN state='queued' THEN '{}' ELSE assignment END
      WHERE edition=$1 AND owner=$2 AND id=$3 AND state IN ('queued','running','cleaning')`,
      [this.edition, owner, id],
    );
    assertLab(result.rowCount, "not-found", 404);
  }

  async expire() {
    // Drop payloads, keep compact rows for accounting and retry deduplication.
    await this.pool.query(`UPDATE lukas_development_jobs SET assignment='{}', evidence=NULL,
      state=CASE WHEN state='blocked' THEN state ELSE 'expired' END
      WHERE expires_at<=now() AND state NOT IN ('running','cleaning','expired')
        AND (state<>'blocked' OR assignment<>'{}'::jsonb OR evidence IS NOT NULL)`);
    await this.pool.query(
      `DELETE FROM lukas_development_jobs WHERE state='expired' AND created_at<now()-interval '7 days'`,
    );
  }

  async claim(): Promise<Job | undefined> {
    // An abandoned paid attempt is never replayed. A successor can only clean it up.
    const result = await this.pool.query(
      `UPDATE lukas_development_jobs SET lease=$2,updated_at=now(),
        state=CASE WHEN state='queued' AND deadline>now() THEN 'running' ELSE 'cleaning' END,
        error=CASE WHEN state='queued' AND deadline>now() THEN NULL
                   WHEN deadline<=now() THEN 'timeout' ELSE 'interrupted' END
      WHERE edition=$1 AND (state='queued'
        OR (state IN ('running','cleaning') AND updated_at < now()-interval '90 seconds')
        OR (state='running' AND deadline<now()-interval '15 seconds')
        OR (state='blocked' AND sandbox_id IS NOT NULL AND environment_id=$3 AND updated_at<now()-interval '2 minutes'))
      RETURNING *`,
      [this.edition, randomUUID(), this.policy.environmentId],
    );
    return result.rows[0];
  }

  async heartbeat(job: Job) {
    const row = (
      await this.pool.query(
        `UPDATE lukas_development_jobs SET updated_at=clock_timestamp()
      WHERE id=$1 AND lease=$2 AND state='running'
      RETURNING cancel_requested,deadline<=clock_timestamp() AS timeout`,
        [job.id, job.lease],
      )
    ).rows[0];
    assertLab(row && !row.cancel_requested, "cancelled", 409);
    assertLab(!row.timeout, "timeout", 409);
  }

  async progress(job: Job, phase: string, failure?: CheckFailure) {
    if (failure) job.failures.push(failure);
    job.phase = phase;
    const updated = await this.pool.query(
      `UPDATE lukas_development_jobs SET phase=$3,attempt=$4,failures=$5,
        updated_at=clock_timestamp(),creating=$6
      WHERE id=$1 AND lease=$2 AND state='running' AND NOT cancel_requested AND deadline>clock_timestamp()`,
      [job.id, job.lease, phase, job.attempt, job.failures, phase === "creating"],
    );
    assertLab(updated.rowCount, "interrupted", 409);
  }

  async recordUsage(job: Job, usage: Usage) {
    job.usage.push(usage);
    const updated = await this.pool.query(
      `UPDATE lukas_development_jobs SET usage=$3
      WHERE id=$1 AND lease=$2 AND state='running'`,
      [job.id, job.lease, JSON.stringify(job.usage)],
    );
    assertLab(updated.rowCount, "interrupted", 409);
  }

  async attach(job: Job, sandboxId: string) {
    // Also persist an ID returned just after cancellation so cleanup can still be verified.
    const result = await this.pool.query(
      `UPDATE lukas_development_jobs SET sandbox_id=$3,creating=false,
      updated_at=clock_timestamp() WHERE id=$1 AND lease=$2 AND state='running' AND creating`,
      [job.id, job.lease, sandboxId],
    );
    assertLab(result.rowCount, "interrupted", 409);
  }

  async rememberLate(job: Job, sandboxId: string) {
    await this.pool.query(
      `UPDATE lukas_development_jobs SET sandbox_id=$2, creating=false
      WHERE id=$1 AND creating AND sandbox_id IS NULL AND state IN ('running','cleaning','blocked')`,
      [job.id, sandboxId],
    );
  }

  async confirmLateRemoval(job: Job, sandboxId: string) {
    await this.pool.query(
      `UPDATE lukas_development_jobs SET sandbox_id=NULL,creating=false,
      state=CASE WHEN cancel_requested THEN 'cancelled' ELSE 'failed' END,
      error=CASE WHEN cancel_requested THEN NULL ELSE 'interrupted' END, updated_at=clock_timestamp()
      WHERE id=$1 AND environment_id=$2 AND state='blocked' AND sandbox_id=$3`,
      [job.id, job.environment_id, sandboxId],
    );
  }

  async cleaning(job: Job) {
    const updated = await this.pool.query(
      `UPDATE lukas_development_jobs SET state='cleaning', phase='cleaning',
      updated_at=clock_timestamp() WHERE id=$1 AND lease=$2 AND state IN ('running','cleaning')`,
      [job.id, job.lease],
    );
    return updated.rowCount === 1;
  }

  async finish(job: Job, clean: boolean, evidence: Evidence | undefined, error: string | null) {
    // A concurrent stop wins over a late success, even between verification and cleanup.
    await this.pool.query(
      `UPDATE lukas_development_jobs SET
        state=CASE WHEN NOT $3 THEN 'blocked' WHEN cancel_requested THEN 'cancelled'
          WHEN $4::jsonb IS NULL OR deadline<=clock_timestamp() THEN 'failed' ELSE 'review' END,
        error=CASE WHEN NOT $3 THEN 'cleanup-pending' WHEN cancel_requested THEN NULL
          WHEN deadline<=clock_timestamp() THEN 'timeout' ELSE $5 END,
        evidence=CASE WHEN $3 AND NOT cancel_requested AND deadline>clock_timestamp() THEN $4::jsonb END,
        assignment=CASE WHEN $3 AND NOT cancel_requested AND deadline>clock_timestamp() AND $4::jsonb IS NOT NULL
          THEN assignment - 'previous' ELSE '{}' END,
        sandbox_id=CASE WHEN $3 THEN NULL ELSE coalesce(sandbox_id,$6) END,
        creating=CASE WHEN $3 THEN false ELSE creating END,lease=NULL,updated_at=clock_timestamp()
      WHERE id=$1 AND lease=$2 AND state='cleaning'`,
      [job.id, job.lease, clean, evidence ? JSON.stringify(evidence) : null, error, job.sandbox_id],
    );
  }
}

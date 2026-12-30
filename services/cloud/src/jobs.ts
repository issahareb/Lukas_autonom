// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Work at a fixed time, without anybody looking on. A job is planned in the conversation, runs on the
 * server and leaves its result in a conversation of its own.
 *
 * IT CANNOT RUN AWAY WITH THE MONEY: a job runs at most once a day, all jobs together have their own part
 * of the week (plans.ts), the small model does the work unless the task is demanding, and a job whose
 * results nobody opens any more goes to sleep.
 */
import type pg from "pg";
import { logger } from "@workspace/lukas-core/logger";
import { inTransaction, type Db } from "./db";
import { handOver } from "./files";
import type { Language } from "./texts";

/** Why a job did not run the last time. Empty: everything is fine. */
export type JobState = "" | "failed" | "budget" | "plan" | "asleep";
export type Job = {
  id: number; account: string; title: string; instruction: string; conversation: number | null;
  /** The clock and the place of the person who planned it. */
  time: string; days: number[]; zone: string; language: Language; failures: number;
};
export type Wish = { title: string; instruction: string; time: string; days: unknown; date: string };
export type Outcome = "done" | "budget" | "plan" | "busy" | "closing" | "stopped";

/** Results in a row that nobody opened. Then the job waits until somebody looks again. */
const UNREAD = 14;
const TRIES = 3, AT_ONCE = 4;
const COLUMNS = "id, account_id AS account, title, instruction, conversation_id AS conversation, at AS time, days, zone, language, failures";
/** The next time a clock in `zone` shows `at` on one of the days. The database knows summer time. */
const NEXT = (at: string, days: string, zone: string) => `(SELECT min(t) FROM (SELECT (((now() AT TIME ZONE ${zone})::date+g)+${at}::time) AT TIME ZONE ${zone} AS t,
  extract(isodow FROM (now() AT TIME ZONE ${zone})::date+g)::int AS d FROM generate_series(0,7) g) s WHERE t>now() AND d=ANY(${days}))`;
const AGAIN = NEXT("at", "days", "zone");

export class Jobs {
  private readonly running = new Set<Promise<void>>();
  private closed = false;
  constructor(private readonly pool: pg.Pool) {}

  /** Plans a job. A sentence comes back when it does not work, written for the model. */
  async add(account: string, language: Language, zone: string, most: number, wish: Wish): Promise<{ id: number; next: Date } | string> {
    const title = wish.title.replace(/\p{C}|\s+/gu, " ").trim().slice(0, 80), instruction = wish.instruction.trim().slice(0, 4000);
    const days = [...new Set(Array.isArray(wish.days) ? wish.days : [])].sort();
    if (!title || !instruction) return "title and instruction are needed";
    if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(wish.time)) return "time must look like 07:30";
    if (days.some((day) => !Number.isInteger(day) || day < 1 || day > 7)) return "days are numbers from 1 (Monday) to 7 (Sunday)";
    if (!days.length && !(/^\d{4}-\d\d-\d\d$/.test(wish.date) && new Date(wish.date + "T00:00:00Z").toJSON()?.startsWith(wish.date))) return "Either days, or a date like 2027-01-31 for a single time";
    return inTransaction(this.pool, async (client) => {
      // Two plans at the same moment must not both take the last place.
      await client.query("SELECT 1 FROM accounts WHERE id=$1 FOR UPDATE", [account]);
      const { rows: [{ open }] } = await client.query<{ open: number }>("SELECT count(*)::int AS open FROM jobs WHERE account_id=$1 AND (next_at IS NOT NULL OR state='asleep')", [account]);
      if (open >= most) return `All ${most} places are taken. Ask which job may go.`;
      const { rows: [{ next }] } = await client.query<{ next: Date | null }>(
        days.length ? `SELECT ${NEXT("$1", "$2::int[]", "$3::text")} AS next` : "SELECT ($2::date+$1::time) AT TIME ZONE $3::text AS next", [wish.time, days.length ? days : wish.date, zone]);
      if (!next || next.getTime() <= Date.now()) return "This time has already passed";
      if (next.getTime() > Date.now() + 366 * 86_400_000) return "At most one year ahead";
      const { rows: [{ id }] } = await client.query<{ id: number }>(
        "INSERT INTO jobs(account_id,title,instruction,at,days,zone,language,next_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id", [account, title, instruction, wish.time, days, zone, language, next]);
      return { id, next };
    });
  }
  async list(account: string) {
    return (await this.pool.query<{ id: number; title: string; instruction: string; time: string; days: number[]; nextAt: Date | null; lastAt: Date | null; state: JobState; news: number; conversationId: number | null }>(
      `SELECT id, title, instruction, at AS time, days, next_at AS "nextAt", last_at AS "lastAt", state, unread AS news, conversation_id AS "conversationId"
       FROM jobs WHERE account_id=$1 ORDER BY unread=0, next_at NULLS LAST, id`, [account])).rows;
  }
  async remove(account: string, id: number): Promise<boolean> {
    return !!(await this.pool.query("DELETE FROM jobs WHERE id=$1 AND account_id=$2", [id, account])).rowCount;
  }
  /** Jobs with a result that was not opened yet. */
  async news(account: string): Promise<number> {
    return (await this.pool.query<{ news: number }>("SELECT count(*)::int AS news FROM jobs WHERE account_id=$1 AND unread>0", [account])).rows[0].news;
  }
  /** Somebody looks at the results. That also wakes a job that went to sleep. */
  async seen(account: string, conversation: number): Promise<void> {
    await this.pool.query(`UPDATE jobs SET unread=0, next_at=CASE WHEN state='asleep' THEN ${AGAIN} ELSE next_at END, state=CASE WHEN state='asleep' THEN '' ELSE state END
      WHERE account_id=$1 AND conversation_id=$2 AND unread>0`, [account, conversation]);
  }

  /** Starts what is due. Several instances can do this at once, each job goes to one of them. */
  async tick(work: (job: Job) => Promise<Outcome>): Promise<void> {
    const room = AT_ONCE - this.running.size;
    if (room <= 0 || this.closed) return;
    const { rows } = await this.pool.query<Job>(
      `UPDATE jobs SET claimed_until=now()+interval '15 minutes' WHERE id IN (
         SELECT j.id FROM jobs j JOIN accounts a ON a.id=j.account_id WHERE j.next_at<=now() AND (j.claimed_until IS NULL OR j.claimed_until<now()) AND a.stopped_at IS NULL
         ORDER BY j.next_at LIMIT $1 FOR UPDATE OF j SKIP LOCKED) RETURNING ${COLUMNS}`, [room]);
    for (const job of rows) {
      const run: Promise<void> = work(job).then((outcome) => this.after(job, outcome), (error) => {
        logger.warn({ err: error instanceof Error ? error.message : "?" }, "A planned job failed");
        return this.failed(job);
      }).catch((error) => { logger.error({ err: error instanceof Error ? error.message : "?" }, "A planned job could not be put away"); })
        .finally(() => this.running.delete(run));
      this.running.add(run);
    }
  }
  /** All that run now are finished. */
  async settled(): Promise<void> { await Promise.all(this.running); }
  async close(): Promise<void> { this.closed = true; await this.settled(); }

  private async after(job: Job, outcome: Outcome): Promise<void> {
    // The next look, here or in the instance that takes over, starts it again.
    if (outcome === "busy" || outcome === "closing") { await this.pool.query("UPDATE jobs SET claimed_until=NULL WHERE id=$1", [job.id]); return; }
    const state = outcome === "budget" || outcome === "plan" ? outcome : outcome === "stopped" ? "failed" : "";
    // What was meant for one time only must not get lost because the week is used up.
    if (outcome === "budget" && !job.days.length) { await this.pool.query("UPDATE jobs SET claimed_until=NULL, state=$2, next_at=now()+interval '6 hours' WHERE id=$1", [job.id, state]); return; }
    await this.pool.query(`UPDATE jobs SET claimed_until=NULL, failures=0, state=CASE WHEN unread>=${UNREAD} THEN 'asleep' ELSE $2 END, next_at=CASE WHEN unread<${UNREAD} THEN ${AGAIN} END WHERE id=$1`, [job.id, state]);
  }
  private async failed(job: Job): Promise<void> {
    if (job.failures + 1 < TRIES) await this.pool.query("UPDATE jobs SET claimed_until=NULL, failures=failures+1, next_at=now()+interval '10 minutes' WHERE id=$1", [job.id]);
    else await this.pool.query(`UPDATE jobs SET claimed_until=NULL, failures=0, state='failed', next_at=${AGAIN} WHERE id=$1`, [job.id]);
  }
}

/** Question and answer are kept together or not at all. Whoever deleted the job in the meantime gets nothing. */
export function deliver(pool: pg.Pool, job: Job, answer: string, steps: unknown[], files: Parameters<typeof handOver>[3]): Promise<void> {
  return inTransaction(pool, async (client) => {
    if (!(await client.query("SELECT 1 FROM jobs WHERE id=$1 FOR UPDATE", [job.id])).rowCount) return;
    // The conversation may have been deleted since the last time. Then it begins again.
    const kept = job.conversation && (await client.query("SELECT 1 FROM conversations WHERE id=$1 FOR SHARE", [job.conversation])).rowCount;
    const conversation = kept ? job.conversation! : (await client.query<{ id: number }>("INSERT INTO conversations(account_id,title) VALUES($1,$2) RETURNING id", [job.account, job.title])).rows[0].id;
    await client.query("INSERT INTO messages(conversation_id,role,content) VALUES($1,'user',$2)", [conversation, job.instruction]);
    const { rows: [{ id }] } = await client.query<{ id: number }>("INSERT INTO messages(conversation_id,role,content,steps) VALUES($1,'assistant',$2,$3) RETURNING id", [conversation, answer, JSON.stringify(steps)]);
    await handOver(client, conversation, id, files);
    await client.query("UPDATE jobs SET conversation_id=$2, unread=unread+1, last_at=now() WHERE id=$1", [job.id, conversation]);
  });
}

/** What planned jobs cost in the last seven days, in micro-USD. Counted back from now, so that it also holds for somebody who never writes. */
export async function backgroundSpent(db: Db, account: string): Promise<number> {
  return (await db.query<{ spent: number }>("SELECT coalesce(sum(micros),0)::float8 AS spent FROM charges WHERE account_id=$1 AND background AND at>now()-interval '7 days'", [account])).rows[0].spent;
}

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Work at a fixed time, without anybody looking on. A job is planned in the conversation, runs on the
 * server and leaves its result in a conversation of its own.
 *
 * IT CANNOT RUN AWAY WITH THE MONEY: a job runs at most once a day, all jobs together have their own part
 * of the week (plans.ts), the small model does the work unless the task is demanding, and a job whose
 * results nobody opens any more goes to sleep.
 *
 * ONE APPOINTMENT, ONE RESULT. A run belongs to a job and the time it was due, and the database takes only one
 * of each. Whoever works on it holds it under a number of its own, and only that number may end it. The end is
 * one transaction: the result, the next date and "this one is over" are there together or not at all. So a
 * crash, a second instance or an old worker that wakes up late can never bring the same result twice.
 */
import type pg from "pg";
import { logger } from "@workspace/lukas-core/logger";
import { inTransaction, type Db } from "./db";
import type { Language } from "./texts";

/** Why a job did not run the last time. Empty: everything is fine. */
export type JobState = "" | "failed" | "budget" | "plan" | "asleep" | "missed" | "paused";
export type Job = {
  id: number; account: string; title: string; instruction: string; conversation: number | null;
  /** The clock and the place of the person who planned it. */
  time: string; days: number[]; zone: string; language: Language;
  /** This appointment, who holds it, and how often it was started. */
  run: string; worker: string; tries: number;
  /** A previous worker may have submitted this run to the free-only endpoint. */
  modalClaimed?: boolean;
};
export type Wish = { title: string; instruction: string; time: string; days: unknown; date: string };
export type Outcome = "budget" | "plan" | "busy" | "closing" | "stopped" | "failed" | "unavailable";
export type Result = { answer: string; steps: unknown[] };

/** Results in a row that nobody opened. Then the job waits until somebody looks again. */
const UNREAD = 14;
const TRIES = 3;
/** Longer than a job may work (chat.ts). After it, somebody else may begin again. */
const HOLD = "interval '15 minutes'";
/** What the service slept through is made up for within this time. Later, the news of the morning is no news. */
const LATE = "interval '6 hours'";
/**
 * The next time a clock in `zone` shows `at` on one of the days. The database knows summer time: an hour that
 * does not exist in spring is made up for right after it, and one that comes twice in autumn counts once.
 */
export const NEXT = (at: string, days: string, zone: string, now = "now()") => `(SELECT min(t) FROM (SELECT (((${now} AT TIME ZONE ${zone})::date+g)+${at}::time) AT TIME ZONE ${zone} AS t,
  extract(isodow FROM (${now} AT TIME ZONE ${zone})::date+g)::int AS d FROM generate_series(0,7) g) s WHERE t>${now} AND d=ANY(${days}))`;
const AGAIN = NEXT("at", "days", "zone");

export class Jobs {
  private readonly running = new Set<Promise<void>>();
  private closed = false;
  private looking: Promise<void> = Promise.resolve();
  /** `atOnce`: jobs that work at the same moment, in all instances together. */
  constructor(private readonly pool: pg.Pool, private readonly atOnce = 4) {}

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
      const { rows: [{ open }] } = await client.query<{ open: number }>("SELECT count(*)::int AS open FROM jobs WHERE account_id=$1 AND (next_at IS NOT NULL OR state IN ('asleep','paused'))", [account]);
      if (open >= most) return `All ${most} places are taken. Ask which job may go.`;
      const { rows: [{ next }] } = await client.query<{ next: Date | null }>(
        days.length ? `SELECT ${NEXT("$1", "$2::int[]", "$3::text")} AS next` : "SELECT ($2::date+$1::time) AT TIME ZONE $3::text AS next", [wish.time, days.length ? days : wish.date, zone]);
      if (!next || next.getTime() <= Date.now()) return "This time has already passed";
      if (next.getTime() > Date.now() + 366 * 86_400_000) return "At most one year ahead";
      const { rows: [{ id }] } = await client.query<{ id: number }>(
        "INSERT INTO jobs(account_id,title,instruction,at,days,zone,language,next_at,due_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$8) RETURNING id", [account, title, instruction, wish.time, days, zone, language, next]);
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
    await this.pool.query(`UPDATE jobs SET unread=0, next_at=CASE WHEN state='asleep' THEN ${AGAIN} ELSE next_at END, due_at=CASE WHEN state='asleep' THEN ${AGAIN} ELSE due_at END, state=CASE WHEN state='asleep' THEN '' ELSE state END
      WHERE account_id=$1 AND conversation_id=$2 AND unread>0`, [account, conversation]);
  }

  /** A job that was planned before the runs were safe starts again only when its owner says so. false: its only time has passed. */
  async resume(account: string, id: number): Promise<boolean> {
    return !!(await this.pool.query(`UPDATE jobs j SET state='', next_at=n.at, due_at=n.at FROM (SELECT id, CASE WHEN days='{}' THEN due_at ELSE ${AGAIN} END AS at FROM jobs WHERE id=$1) n
      WHERE j.id=$1 AND j.account_id=$2 AND n.id=j.id AND j.state='paused' AND n.at>now()`, [id, account])).rowCount;
  }

  /** A result lies ready. */
  onKept?: (job: Job) => void;

  /** Starts what is due. Several instances can do this at once, each job goes to one of them. */
  tick(work: (job: Job) => Promise<Result | Outcome>): Promise<void> {
    // One look after the other, so that the end of the service never misses one that is on its way.
    return this.looking = this.looking.catch(() => undefined).then(() => this.look(work));
  }
  private async look(work: (job: Job) => Promise<Result | Outcome>): Promise<void> {
    if (this.closed) return;
    const claimed = await inTransaction(this.pool, async (client) => {
      // Two instances must not both see the last free place.
      await client.query("SELECT pg_advisory_xact_lock(726513904)");
      await client.query(`UPDATE jobs j SET state='missed', next_at=${AGAIN}, due_at=${AGAIN} WHERE next_at<now()-${LATE}
        AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.job_id=j.id AND r.held_until>now())`);
      const { rows: [{ busy }] } = await client.query<{ busy: number }>("SELECT count(*)::int AS busy FROM runs WHERE held_until>now()");
      return (await client.query<Job>(
        `WITH due AS (SELECT j.id FROM jobs j JOIN accounts a ON a.id=j.account_id WHERE j.next_at<=now() AND a.stopped_at IS NULL
             AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.job_id=j.id AND r.held_until>now()) ORDER BY j.next_at LIMIT $1 FOR UPDATE OF j SKIP LOCKED),
           mine AS (INSERT INTO runs(job_id,due_at,worker,held_until,tries) SELECT id, due_at, gen_random_uuid(), now()+${HOLD}, 1 FROM jobs WHERE id IN (SELECT id FROM due)
             ON CONFLICT (job_id,due_at) DO UPDATE SET worker=excluded.worker, held_until=excluded.held_until, tries=runs.tries+1 WHERE runs.ended_at IS NULL RETURNING id AS run, job_id, worker, tries, state='modal' AS modal_claimed)
         SELECT j.id, account_id AS account, title, instruction, conversation_id AS conversation, at AS time, days, zone, language, run, worker, tries, modal_claimed AS "modalClaimed" FROM jobs j JOIN mine ON mine.job_id=j.id`,
        [Math.max(0, this.atOnce - busy)])).rows;
    });
    for (const job of claimed) {
      // More starts than tries: it took the whole service down each time.
      // Lost a free-only worker after submission. Do not retry on a paid provider, even if the
      // configuration has changed since that run was claimed. "unavailable" ends as a failed job.
      const done = job.modalClaimed ? Promise.resolve<Outcome>("unavailable") :
        this.closed ? Promise.resolve<Outcome>("closing") : job.tries > TRIES ? Promise.resolve<Outcome>("failed") : work(job).catch((error): Outcome => {
        logger.warn({ err: String(error) }, "A planned job failed");
        return "failed";
      });
      const run: Promise<void> = done.then((end) => this.finish(job, end)).then((how) => { if (how === "kept") this.onKept?.(job); }, (error) => { logger.error({ err: String(error) }, "A planned job could not be put away"); })
        .finally(() => this.running.delete(run));
      this.running.add(run);
    }
  }
  /** All that run now are finished. */
  async settled(): Promise<void> { await Promise.all(this.running); }
  async close(): Promise<void> { this.closed = true; await this.looking.catch(() => undefined); await this.settled(); }

  /** Ends a run. A result that is paid for is not given up because the database is away for a moment. */
  async finish(job: Job, end: Result | Outcome): Promise<"kept" | "ended" | "lost"> {
    for (let left = 3; ; left--) {
      try { return await inTransaction(this.pool, (client) => conclude(client, job, end)); }
      catch (error) { if (left <= 1) throw error; await new Promise((again) => setTimeout(again, 500)); }
    }
  }
}

/**
 * "kept": the result lies ready. "lost": somebody else holds the run by now, or the job is gone, and nothing was
 * written. The emergency stop is looked at in here, under a lock, so it also counts when another instance took it.
 */
async function conclude(client: Db, job: Job, end: Result | Outcome): Promise<"kept" | "ended" | "lost"> {
  // Always in this order: account, conversation, job, run. Whoever deletes one of them goes the same way.
  const { rows: [person] } = await client.query<{ stopped: boolean }>("SELECT stopped_at IS NOT NULL AS stopped FROM accounts WHERE id=$1 FOR SHARE", [job.account]);
  const there = job.conversation && (await client.query("SELECT 1 FROM conversations WHERE id=$1 AND account_id=$2 FOR KEY SHARE", [job.conversation, job.account])).rowCount;
  const known = person && (await client.query("SELECT 1 FROM jobs WHERE id=$1 AND account_id=$2 FOR UPDATE", [job.id, job.account])).rowCount;
  if (!known || !(await client.query("SELECT 1 FROM runs WHERE id=$1 AND worker=$2 AND ended_at IS NULL FOR UPDATE", [job.run, job.worker])).rowCount) return "lost";

  const once = !job.days.length;
  /** The same appointment again, later. `tries` is what it has used up so far. */
  const again = async (tries: number, change = "", values: unknown[] = []) => {
    await client.query("UPDATE runs SET held_until=NULL, worker=NULL, tries=$2 WHERE id=$1", [job.run, tries]);
    if (change) await client.query(`UPDATE jobs SET ${change} WHERE id=$1`, [job.id, ...values]);
    return "ended" as const;
  };
  if (end === "busy" || end === "closing" || person.stopped && once) return again(job.tries - 1);
  if (end === "failed" && !person.stopped && job.tries < TRIES) return again(job.tries, "next_at=now()+interval '10 minutes'");
  // What was meant for one time only must not get lost because the month is used up or the plan has ended.
  if ((end === "budget" || end === "plan") && once) return again(0, "next_at=now()+interval '6 hours', state=$2", [end]);

  const result = typeof end === "object" && !person.stopped ? end : undefined;
  if (result) {
    // The conversation may have been deleted since the last time. Then it begins again.
    const conversation = there ? job.conversation! : (await client.query<{ id: number }>("INSERT INTO conversations(account_id,title,seen_message_id) VALUES($1,$2,0) RETURNING id", [job.account, job.title])).rows[0].id;
    await client.query("INSERT INTO messages(conversation_id,role,content) VALUES($1,'user',$2)", [conversation, job.instruction]);
    await client.query("INSERT INTO messages(conversation_id,role,content,steps) VALUES($1,'assistant',$2,$3)", [conversation, result.answer, JSON.stringify(result.steps)]);
    await client.query("UPDATE jobs SET conversation_id=$2, unread=unread+1, last_at=now() WHERE id=$1", [job.id, conversation]);
  }
  const state: JobState = result ? "" : end === "budget" || end === "plan" ? end : "failed";
  await client.query("UPDATE runs SET held_until=NULL, ended_at=now(), state=$2 WHERE id=$1", [job.run, result ? "done" : person.stopped ? "stopped" : end]);
  await client.query(`UPDATE jobs SET state=CASE WHEN unread>=${UNREAD} THEN 'asleep' ELSE $2 END, next_at=CASE WHEN unread<${UNREAD} THEN ${AGAIN} END, due_at=CASE WHEN unread<${UNREAD} THEN ${AGAIN} END WHERE id=$1`, [job.id, state]);
  return result ? "kept" : "ended";
}

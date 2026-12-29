// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libAutonomyReviewMessages as localizedCopy } from "../locales/de";
import { pool } from "@workspace/db";
import { withinPlan, type PlannedGoal } from "@workspace/lukas-core/usage/goal-budget";
import { parseStrictJson } from "@workspace/lukas-core/agent/strict-json";
import { cleanKnowledge } from "@workspace/lukas-core/agent/knowledge-privacy";
import { inspectGoal } from "./goal-approval";
import { hasBackgroundBudget, inSpendScope } from "@workspace/lukas-core/usage/spend-policy";
import {
  reviewSchema,
  category,
  checkDraft,
  learned,
  pickReviewer,
  remember,
} from "./supervision";
import {
  backgroundPaused,
  supervised,
  goalEventsOnly,
} from "./background-pause";
import { checkDailyBudget } from "./daily-budget";
import { logger } from "./logger";

const scope = "personal/autonomy";
const q = pool.query.bind(pool);
export const personalSchema =
  reviewSchema +
  `
CREATE TABLE IF NOT EXISTS lukas_review_queue(
 episode integer PRIMARY KEY REFERENCES lukas_episodes ON DELETE CASCADE,
 task text NOT NULL,draft text NOT NULL,authors text[] NOT NULL,evidence text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),claimed_at timestamptz);
ALTER TABLE lukas_review_queue ADD COLUMN IF NOT EXISTS parent_plan jsonb;
CREATE TABLE IF NOT EXISTS lukas_wake(
 id boolean PRIMARY KEY DEFAULT true CHECK(id), changed_at timestamptz NOT NULL,
 next_at timestamptz NOT NULL DEFAULT now(),pending boolean NOT NULL);
CREATE OR REPLACE FUNCTION lukas_signal_autonomy() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO lukas_wake(id,changed_at,pending) VALUES(true,clock_timestamp(),true)
 ON CONFLICT(id) DO UPDATE SET changed_at=excluded.changed_at,pending=true;
 PERFORM pg_notify('lukas_autonomy','change');
 RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER lukas_goal_wake AFTER INSERT OR UPDATE OF title,priority,description,status ON lukas_goals FOR EACH ROW EXECUTE FUNCTION lukas_signal_autonomy();
CREATE OR REPLACE TRIGGER lukas_approval_wake AFTER UPDATE OF status ON lukas_approvals FOR EACH ROW WHEN(NEW.status='allowed' AND OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION lukas_signal_autonomy();
CREATE OR REPLACE TRIGGER lukas_reply_wake AFTER UPDATE OF antwort ON lukas_meldungen FOR EACH ROW WHEN (NEW.antwort IS NOT NULL AND NEW.antwort IS DISTINCT FROM OLD.antwort) EXECUTE FUNCTION lukas_signal_autonomy();`;
export async function initReviews() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(7162055)");
    await client.query(personalSchema);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}
export const routineFor = (task: string) => learned(q, scope, category(task));
export async function submitReview(
  episode: number,
  task: string,
  draft: string,
  authors: string[],
  evidence: string,
  plan?:PlannedGoal,
) {
  if (
    !authors.length ||
    !draft.trim() ||
    draft.length > 12000 ||
    task.length > 16000
  )
    throw Error("Review scope unavailable");
  // Persist the draft and close the open episode in one statement. Never replay tools.
  const r = await q(
    `WITH closed AS (UPDATE lukas_episodes SET ended_at=now(),summary='Prüfung ausstehend' WHERE id=$1 AND ended_at IS NULL AND kind='autonomer_lauf' RETURNING id)
 INSERT INTO lukas_review_queue(episode,task,draft,authors,evidence,parent_plan) SELECT id,$2,$3,$4,$5,$6::jsonb FROM closed RETURNING episode`,
    [episode, task, draft, authors, evidence,plan?JSON.stringify({contractId:plan.contractId,goalId:plan.goalId,account:plan.account,revision:plan.revision}):null],
  );
  if (!r.rowCount) throw Error("Episode already finalized");
}
/*
 * Deterministic pre-examination — before every paid review call. A goal-advanced report without a
 * single successful work step is not testable, but refuted: feelings, facial expressions, status and
 * diary are not work on the goal. It doesn't need a model. Returns zero if the model is to judge.
 */
const NONE_WORK = new Set(["feel", "set_expression", "set_status", "write_diary", "melde_dich_beim_betreiber", "frage_betreiber", "browser_uebergabe", "wallet", "query_memory", "skill_lesen", "lies_ergebnis"]);
type ReviewStep = { tool: string; ok: boolean };
const productive = (step: ReviewStep) => step.ok === true && !NONE_WORK.has(step.tool);

/** Retain recent outcomes and at least one successful work step if present.
 * Copy only the allowlisted fields, never arguments or customer content. */
export function addReviewStep(steps: ReviewStep[], step: ReviewStep) {
  steps.push({ tool: step.tool, ok: step.ok });
  if (steps.length <= 60) return;
  const keepFirst = productive(steps[0]) && !steps.slice(1).some(productive);
  steps.splice(keepFirst ? 1 : 0, 1);
}

export function preliminaryTest(evidence: string): { pass: false; reason: "unsupported"; routine: ("outcome" | "sources")[]; reviewer: string; tokens: number; hinweis: string } | null {
  let stepsValue: { tool?: unknown; ok?: unknown }[];
  try { stepsValue = JSON.parse(evidence || "[]"); } catch { return null; }
  if (!Array.isArray(stepsValue)) return null;
  const work = stepsValue.filter((s) => typeof s?.tool === "string" && !NONE_WORK.has(s.tool));
  if (work.some((s) => s.ok === true)) return null;
  return {
    pass: false, reason: "unsupported", routine: ["outcome", "sources"], reviewer: "deterministisch", tokens: 0,
    hinweis: work.length
      ? localizedCopy.hinweisPreliminaryTestDeterministicallyRejectedAllWorkSteps(`${work.length}`)
      : localizedCopy.hinweisPreliminaryTestDeterministicallyRejectedNotSingleStep,
  };
}
// A broken trail is neither evidence of failure nor input to a remote
// reviewer. Quarantine it before interacting with a model or its budget.
function validateReview(evidence:string, task:string, draft:string) {
  if(typeof evidence!=="string"||evidence.length>6000||cleanKnowledge(task)!==task||cleanKnowledge(draft)!==draft)
    throw Error("Review is outside the permitted data boundary.");
  const steps=parseStrictJson(evidence);
  if(!Array.isArray(steps)||steps.length>60||steps.some(step=>!step||typeof step!=="object"||
    Object.keys(step).length!==2||typeof step.tool!=="string"||!/^[a-zA-Z0-9_-]{1,128}$/.test(step.tool)||typeof step.ok!=="boolean"))
    throw Error("Unverifiable review evidence.");
}

export async function processReview() {
  if (!supervised() || (backgroundPaused() && !goalEventsOnly())) return;
  // Never issue a second paid request after losing a worker mid-call.
  await q(`WITH stale AS (DELETE FROM lukas_review_queue WHERE claimed_at<now()-interval '2 minutes' OR created_at<now()-interval '24 hours' RETURNING episode)
 UPDATE lukas_episodes SET summary='Prüfung unterbrochen. Manuell abgleichen.' WHERE id IN (SELECT episode FROM stale)`);
  if (
    !(
      await q(
        "SELECT 1 FROM lukas_review_queue WHERE claimed_at IS NULL LIMIT 1",
      )
    ).rowCount
  )
    return;
  if (!(await checkDailyBudget({ istBetreiber: false })).weiter) return;
  const job = (
    await q(
      `UPDATE lukas_review_queue SET claimed_at=now() WHERE episode=(SELECT episode FROM lukas_review_queue WHERE claimed_at IS NULL ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`,
    )
  ).rows[0];
  if (!job) return;
  try {
    const kind = category(job.task);
    validateReview(job.evidence,job.task,job.draft);
    const plan:PlannedGoal|undefined=job.parent_plan??undefined;
    const planned=process.env.LUKAS_GOAL_PLANNER;
    if((planned && planned!=="off" && planned!=="reviewed") || Boolean(plan)!==(planned==="reviewed"))
      throw Error("Review scope changed.");
    const confirm=async(transaction?: Parameters<typeof inspectGoal>[1])=>{
      if(!supervised() || (backgroundPaused() && !goalEventsOnly()) ||
        (plan && (!plan.revision || plan.account!==process.env.LUKAS_SPEND_ACCOUNT ||
         (await inspectGoal(plan,transaction))?.revision!==plan.revision)))
        throw Error("Review no longer authorized.");
    };
    await confirm();
    const options = (process.env.LUKAS_REVIEW_MODELS || "")
      .split(",")
      .map((x) => x.trim())
      .filter(
        (x) =>
          !job.authors.some((a: string) => a.startsWith("local:")) ||
          x.startsWith("local:"),
      );
    const preliminary = preliminaryTest(job.evidence);
    if (!preliminary && !(await hasBackgroundBudget())) {
      // No request was attempted. Leave the review pending until funded or expired.
      await q("UPDATE lukas_review_queue SET claimed_at=NULL WHERE episode=$1", [job.episode]);
      return;
    }
    const reviewer = preliminary ? "deterministisch" : await pickReviewer(q, scope, kind, options, job.authors);
    // A queued review can outlive its original execution context. Rebind
    // the same parent, including its spend limits, before taking a hold.
    const verdict = preliminary ?? await withinPlan(plan,async()=>{
      await confirm();
      return inSpendScope("autonomie", () => checkDraft({ ...job, reviewer }));
    });
    const client = await pool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
      // The parent and queue are observed in the same commit snapshot.
      // No reviewer transaction is held open during inference.
      await confirm(client);
      if (
        !(
          await client.query(
            "DELETE FROM lukas_review_queue WHERE episode=$1 AND claimed_at IS NOT NULL RETURNING episode",
            [job.episode],
          )
        ).rowCount
      )
        throw Error("Review expired");
      // Only a measured model review belongs in the learning log, which
      // requires a positive token count. A zero-cost precheck is recorded
      // in the episode in this same transaction. Never invent a token.
      if (!preliminary) {
        await remember(
          client.query.bind(client),
          scope,
          String(job.episode),
          kind,
          verdict,
        );
      }
      await client.query(
        "UPDATE lukas_episodes SET summary=$2,details=details || $3::jsonb WHERE id=$1",
        [
          job.episode,
          verdict.pass
            ? job.draft.slice(0, 2000)
            : localizedCopy.processReviewTestRejectedTestTargetFulfilment,
          JSON.stringify({ review: verdict.reason, reviewer, ...(preliminary ? { hinweis: preliminary.hinweis } : {}) }),
        ],
      );
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  } catch {
    await q(
      `WITH failed AS (DELETE FROM lukas_review_queue WHERE episode=$1 RETURNING episode) UPDATE lukas_episodes SET summary='Ungeprüft. Keine automatische Wiederholung.' WHERE id IN (SELECT episode FROM failed)`,
      [job.episode],
    );
    logger.warn("Autonomy check not completed");
  }
}
export async function claimWake() {
  return !!(
    await q(
      "UPDATE lukas_wake SET pending=false,next_at=now()+interval '5 minutes' WHERE pending AND next_at<=now() AND changed_at<=now()-interval '5 seconds' RETURNING id",
    )
  ).rowCount;
}
/**
 * Event Worker: Target created/changed, approval granted, back question answered → DB trigger →
 * NOTIFY → run (throttled to maximum every 5 minutes, claimWake). With supervision, he also
 * completes the examinations; without (‘only arousing’) he only wakes up – so that Lukas does not
 * wait for such an application until the next heartbeat (standard 4.5 h).
 */
export function startReviews(run: () => Promise<boolean>, opts: { nurWecken?: boolean } = {}) {
  let stopped = false,
    busy = false,
    immediate: ReturnType<typeof setTimeout> | undefined;
  let release: (() => void) | undefined;
  const poll = async () => {
    if (
      stopped ||
      busy ||
      (backgroundPaused() && !goalEventsOnly()) ||
      (!supervised() && !opts.nurWecken)
    )
      return;
    busy = true;
    try {
      if (supervised()) await processReview();
      if (await claimWake()) {
        try {
          if (!(await run())) await q("UPDATE lukas_wake SET pending=true");
        } catch (e) {
          await q("UPDATE lukas_wake SET pending=true");
          throw e;
        }
      }
    } catch {
      logger.warn("Autonomy check or event processing interrupted");
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(() => void poll(), 30000);
  timer.unref();
  void (async () => {
    await initReviews();
    if (stopped) return;
    const c = await pool.connect();
    if (stopped) {
      c.release();
      return;
    }
    const close = () => {
      if (release) {
        release = undefined;
        c.release(true);
      }
    };
    release = close;
    c.on("error", close);
    c.on("notification", () => {
      if (!immediate)
        immediate = setTimeout(() => {
          immediate = undefined;
          void poll();
        }, 5500);
    });
    try {
      await c.query("LISTEN lukas_autonomy");
      logger.info("Goal event worker listening");
      void poll();
    } catch {
      close();
    }
  })().catch(() => logger.warn("Event queue not available"));
  return () => {
    stopped = true;
    clearInterval(timer);
    clearTimeout(immediate);
    release?.();
  };
}

// Preserve the existing module API for consumers.
export { preliminaryTest as vorpruefung };

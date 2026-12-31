// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libAutonomyMessages as localizedCopy } from "../locales/de";
import { APPROVAL_REVISION } from "./approval-revision";
import { plannedMode, plannedBrief, type GoalBrief } from "./goal-planner";
import { withinPlan } from "@workspace/lukas-core/usage/goal-budget";
import { addReviewStep, routineFor, submitReview, startReviews, processReview } from "./autonomy-review";
import { backgroundPaused, supervised, goalEventsOnly, pauseConfigured, goalEventsConfigured } from "./background-pause";
import { db } from "@workspace/db";
import { goalsTable, diaryTable, approvals } from "@workspace/db";
import { eq, desc, and, gt, inArray, isNull } from "drizzle-orm";
import { runLukasTurn } from "./lukas-brain";
import { openEpisode, closeEpisode } from "./memory-writer";
import { logger } from "./logger";
import { newReplies } from "./notify";
import { trigger, recordRun } from "./autonomy-trigger";
import { withLock } from "./run-lock";
import { checkDailyBudget } from "./daily-budget";
import { workIsFunded } from "./work-budget";
import { metricsHint, reportAnomalies } from "./metrics";
import { closeInterruptedRuns, recoveryNotice, recordCheckpoint, delayUntilRecoveryCheck } from "./run-recovery";
import { goalSummaries, summaryLine } from "./goal-summary";
import { heartbeat, atIntervalChange, reportHeartbeatSource } from "./runtime-settings";

/*
 * Lukas is working on Operators Goals. So far, there was exactly ONE autonomous process: every 45
 * minutes Moltbook, so Moltbook was not what Lukas likes to do best, but the only thing he COULD do
 * by himself. Operator's legitimate objection: it has targets, a VPS, web search, a shell and twenty
 * tools — it's not acceptable that a loop of its own is programmed for every activity, so this is
 * NOT "the research loop" or "the YouTube loop." Here's a single loop that reads the active goals
 * and makes Lukas ask, what am I working on now, and what? What tools he uses for this, he decides
 * himself — just like in chat. What does this intentionally NOT change: - The policy gate.
 * Autonomous trains run through the same check as everything else. Without a continuous user train,
 * the confirmation-in-chat does not work, so R2/R3 actions end up as approval in the dashboard and
 * wait. An agent who works alone at night must not be allowed to do more than one who watches the
 * operator — less so. — The merit. Every run is an episode; what he finds he puts down himself.
 */

/** Heartbeat from the dashboard (or LUKAS_AUTONOMY_INTERVAL_MIN), see operation.ts. 0 = off. */
function cycleMs(): number {
  return heartbeat().minuten * 60 * 1000;
}

function enabled(): boolean {
  return (process.env.LUKAS_AUTONOMY_ENABLED ?? "true").trim().toLowerCase() !== "false";
}

/** Assemble the goal context L.U.K.A.S. needs for this run. */
async function briefing(): Promise<GoalBrief | null> {
  if (plannedMode()) return plannedBrief();
  const goals = await db
    .select()
    .from(goalsTable)
    // A goal with a rhythm, an agent or sections has its own runs (goal-runs.ts).
    .where(and(eq(goalsTable.status, "active"), isNull(goalsTable.plan), isNull(goalsTable.agent), isNull(goalsTable.schritte)))
    .orderBy(desc(goalsTable.updatedAt))
    .limit(8);

  if (goals.length === 0) return null;

  // Target balance: effort per target, so that Lukas weighs benefits and costs.
  const summaries = await goalSummaries(goals.map((g) => g.id)).catch(() => new Map());

  const list = goals
    .map(
      (g) =>
        `#${g.id} [${g.priority}] ${g.title}\n` +
        `    Worum es geht: ${g.description}\n` +
        `    Stand: ${g.progress}\n` +
        (g.erledigtWenn ? localizedCopy.joinListDoneWhenCompleteOnlyProof(`${g.erledigtWenn}`) : "") +
        `    ${summaryLine(summaries.get(g.id) ?? { arbeitsgaenge: 0 } as any, g.createdAt)}\n` +
        `    Zuletzt bewegt: ${g.updatedAt.toLocaleDateString("de-DE")}`,
    )
    .join("\n\n");

  /*
   * Two cases that Lukas must both know: waiting An action is with the operator and comes sooner or
   * later. Without this hint, Lukas requests the same permission again in the next run — or he keeps
   * on hanging on instead of continuing to work. It was all-lowed in the table until Lukas repeated
   * the same call, so the operator clicks Allow and nothing happens. Because approval is based on
   * the hash of the exact arguments, an identical repetition is enough — he just needs to know that
   * it is ready.
   */
  const nowValue = new Date();
  const pending = await db
    .select()
    .from(approvals)
    .where(and(eq(approvals.policyRevision, APPROVAL_REVISION), inArray(approvals.status, ["pending", "allowed"]), gt(approvals.expiresAt, nowValue)))
    .orderBy(desc(approvals.createdAt))
    .limit(10);

  const waiting = pending.filter((a) => a.status === "pending");
  const issued = pending.filter((a) => a.status === "allowed");

  const approvalsValue = [
    issued.length
      ? localizedCopy.joinApprovalsValueBetreiberGrossHasFeaturedCan +
        issued
          .map((a) => `- ${a.tool}\n  ${a.argumentsPreview.slice(0, 400)}`)
          .join("\n") +
        localizedCopy.joinApprovalsValueRepeatCallExactlyRequested +
        localizedCopy.joinApprovalsValueSignApprovalNoLongerFits
      : "",
    waiting.length
      ? localizedCopy.joinApprovalsValueWaitBetreiberGrossNotRequest +
        waiting.map((a) => `- ${a.tool}`).join("\n")
      : "",
  ].join("");

  // Did Operator respond to a message? That's why Lukas waited — it belongs to the beginning of his
  // run, not the end.
  const answers = await newReplies();

  /*
   * What is different today than usual. Here and not in the general system prompt: in the chat
   * operator sits in front of it and sees the dashboard. Lukas alone works against tools that can
   * fail all day without anyone telling him – he would find out every time. The reporting runs
   * alongside, not in front of: it is hanging on the database, and an autonomous barrel should not
   * fail because a monitoring jams.
   */
  const [metrics] = await Promise.all([
    metricsHint(),
    reportAnomalies().catch(() => 0),
  ]);

  const last = await db
    .select()
    .from(diaryTable)
    .orderBy(desc(diaryTable.createdAt))
    .limit(3);
  const reviewValue = last.length
    ? localizedCopy.reviewValueBriefingLastDiaryEntriesSoDon +
      last.map((d) => `- ${d.content.slice(0, 300)}`).join("\n")
    : "";

  const text = localizedCopy.briefingNobodySWatchingRightNow(`${list}`, `${answers}`, `${approvalsValue}`, `${metrics}`, `${reviewValue}`);
  // Do not copy diary entries, pending approvals or replies to the reviewer.
  const reviewTask = localizedCopy.reviewTaskBriefingDemonstrablyAdvanceOneFollowingGoals +
    goals.map(g => JSON.stringify([g.id,g.title.slice(0,160),g.description.slice(0,500),g.progress.slice(0,240),...(g.erledigtWenn?[localizedCopy.joinReviewTaskWhenDone(`${g.erledigtWenn.slice(0,300)}`)]:[])])).join("\n");
  return {text, reviewTask};
}

/**
 * Interruption only: the re-check after a restart, it only continues a work that has been torn off
 * and does not start an additional run.
 */
export async function runAutonomyCycle(event = false, onlyAtInterruption = false): Promise<void> {
  if (backgroundPaused() && !(event && goalEventsOnly())) return;
  const {inSpendScope} = await import("@workspace/lukas-core/usage/spend-policy");
  return inSpendScope("autonomie", () => runFundedCycle(onlyAtInterruption));
}

async function runFundedCycle(onlyAtInterruption: boolean): Promise<void> {
  /*
   * First, see if there's anything to do — that costs four little queries and no token — and without
   * that question, every 30 minutes, it ran full run, even if nothing had changed since the last
   * one.
   */
  /*
   * First the money, then the occasion. The daily budget is checked before everything else: a run,
   * which is not allowed to run anyway, should not first get goals and diary from the database. And
   * the order says something — the cost limit is not a special case at the end, but the first
   * question. Operators' own requests continue; it slows down exactly what spends money without
   * supervision.
   */
  const tor = await checkDailyBudget({ istBetreiber: false });
  if (!tor.weiter) {
    logger.warn({ grund: tor.grund }, "Autonomy: daily budget reached");
    return;
  }

  /*
   * BEFORE the start test: clean up torn runs. The order is not arbitrary. If the run is skipped
   * right away because nothing has moved, the torn episode would otherwise remain open — possibly
   * hours until a run comes through. And the interruption itself IS a movement: that work has been
   * cut off is a reason to run, even if nothing else has changed. This is already under lock
   * ("autonomy") — as long as a run is working somewhere, it doesn't come to it. Together with the
   * age limit in run-recovery.ts, these are two bars against the case that a still running train is
   * completed incorrectly.
   */
  const aborted = await closeInterruptedRuns();
  const interruption = recoveryNotice(aborted);
  if (onlyAtInterruption && !interruption) {
    logger.info("Autonomy: check without a demolished barrel — nothing to do");
    return;
  }

  const reason = await trigger();
  if (!reason.starten && !interruption) {
    logger.info({ grund: reason.grund }, "Autonomy: skipped");
    return;
  }

  if (!(await workIsFunded("goals"))) {
    logger.info("Autonomous model work paused until the operator sets a budget or a free local route");
    return;
  }
  const brief = await briefing();
  if (!brief) {
    logger.info("Autonomy: no active goals — nothing to do");
    return;
  }
  logger.info(
    { grund: interruption ? localizedCopy.grundRunAutonomyInterruptedWork : reason.grund },
    "Autonomy: Starting the Run",
  );

  /*
   * It's the most important thing Lukas needs to know in this run: that work was started by him and
   * never completed, and that he would have been between goals and approvals and gone under.
   */
  const job = interruption && !brief.plan ? `${interruption}\n\n${brief.text}` : brief.text;

  const review = supervised();
  const routine = review ? await routineFor(brief.reviewTask) : "";
  const authors=new Set<string>();
  const evidence: {tool:string;ok:boolean}[]=[];
  const episode = await openEpisode("autonomer_lauf");
  let step = 0;
  try {
    const result = await withinPlan(brief.plan, () => runLukasTurn({
      quelle: "autonomie",
      progressKey: brief.plan ? "autonomie:" + brief.plan.contractId : "autonomie",
      history: [{ role: "user", content: routine ? job+"\n"+routine : job }],
      onModelUsed: review ? name=>authors.add(name):undefined,
      /*
       * Checkpoint per tool step — always, not just with supervision. If the run leaves (restart),
       * the next run knows what has already happened, instead of just "it's nowhere".
       */
      onToolStep: async ({tool,ok,result})=>{
        if (review) addReviewStep(evidence, { tool, ok });
        await recordCheckpoint(episode.id,++step,tool,ok,result);
      },
      userText: job,
      // Goals and diary are at the top of the order – not again.
      ohneZieleUndTagebuch: true,
    }));

    const summary = (result || "").trim();
    logger.info({ laenge: summary.length }, "Autonomous run completed");
    if (review) {
      await submitReview(episode.id,brief.reviewTask,summary,[...authors],JSON.stringify(evidence),brief.plan);
      void processReview().catch(()=>logger.warn("The test is completed"));
    } else await closeEpisode(episode.id, summary.slice(0, 2000) || localizedCopy.runAutonomyCycleRunWithoutResult);
  } catch (err) {
    logger.warn({ err }, "Autonomous run failed");
    await closeEpisode(episode.id, `Fehlgeschlagen: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    // Even after a failure: otherwise the same broken thing continues in half-hour intervals.
    await recordRun();
  }
}

let endReviews: (() => void) | undefined;
let timer: ReturnType<typeof setTimeout> | null = null;
let nextHeartbeatAm: number | null = null;
let lastHeartbeatAm: number | null = null;
let intervalLogout: (() => void) | undefined;

/** For the dashboard: when the next heartbeat is due (zero = none planned). */
export function heartbeatStatus(): { naechster: string | null; letzter: string | null } {
  return {
    naechster: nextHeartbeatAm ? new Date(nextHeartbeatAm).toISOString() : null,
    letzter: lastHeartbeatAm ? new Date(lastHeartbeatAm).toISOString() : null,
  };
}

/*
 * Even the scheduled beat instead of the setInterval: so a change of the heartbeat in the dashboard
 * immediately, without restart. A heartbeat of 0 only keeps the beat — continuous applications and
 * back questions continue.
 */
function planeHeartbeat(run: () => void, fromNowMs?: number): void {
  if (timer) clearTimeout(timer);
  timer = null;
  nextHeartbeatAm = null;
  const ms = fromNowMs ?? cycleMs();
  if (ms <= 0) {
    logger.info("Heartbeat out — Lukas only wakes up on standing orders");
    return;
  }
  nextHeartbeatAm = Date.now() + ms;
  timer = setTimeout(() => {
    lastHeartbeatAm = Date.now();
    run();
    planeHeartbeat(run);
  }, ms);
  timer.unref?.();
}
reportHeartbeatSource(heartbeatStatus);
let startupTimer: ReturnType<typeof setTimeout> | null = null;
let verificationTimer: ReturnType<typeof setTimeout> | null = null;

export function startAutonomy(): void {
  // Start decision by configuration; emergency stop/start lock will be effective at each execution.
  if (goalEventsConfigured()) {
    if (!endReviews) {
      endReviews=startReviews(async () => (await withLock("autonomie",async () => {
        await runAutonomyCycle(true);
        return true;
      }))===true);
      logger.info("Goal events enabled, periodic autonomy remains off");
    }
    return;
  }
  if (pauseConfigured()) {
    logger.info("startAutonomy: paused (LUKAS_BACKGROUND_PAUSED=true)");
    return;
  }
  if (timer || startupTimer) return;
  if (!enabled()) {
    logger.info("Autonomy deactivated (LUKAS_AUTONOMY_ENABLED=false)");
    return;
  }
  /*
   * One run can last up to 25 minutes, the bar is 30 — that's not enough as a distance. If one run
   * overtakes its bar, the next run is omitted instead of being sideways: two runs on the same goals
   * rewrite each other's progress.
   */
  const safeRun = () => {
    withLock("autonomie", runAutonomyCycle).catch((err) =>
      logger.warn({ err }, "Autonomy Cycle Crashed"),
    );
  };
  if (supervised()) {
    endReviews = startReviews(async () => (await withLock("autonomie", async () => {
      await runAutonomyCycle();
      return true;
    })) === true);
  }
  // Not immediately at the start: first the deployment should be.
  startupTimer = setTimeout(() => {
    startupTimer = null;
    /*
     * Without supervision, however, listen to events: new/changed target, granted approval, answered
     * back question wake Lukas within seconds instead of the next heartbeat. The run itself
     * continues to check the occasion() – what it does through its own work, fizzles out there free
     * of charge (moment recording after the run).
     */
    if (!endReviews) {
      endReviews = startReviews(async () => (await withLock("autonomie", async () => {
        await runAutonomyCycle(true);
        return true;
      })) === true, { nurWecken: true });
    }
    // Before the first own run: a run of the old process is still too young to be considered to be
    // torn off, check exactly when it is – instead of only in the next regular beat (hours later).
    void delayUntilRecoveryCheck().then((ms) => {
      if (ms === null) return;
      verificationTimer = setTimeout(() => {
        verificationTimer = null;
        withLock("autonomie", () => runAutonomyCycle(false, true)).catch((err) =>
          logger.warn({ err }, "Autonomy verification crashed"),
        );
      }, ms);
      verificationTimer.unref?.();
      logger.info({ minuten: Math.round(ms / 60000) }, "Autonomy: Review of Work Planned for Cracked Down");
    }).finally(safeRun);
  }, 3 * 60 * 1000);
  startupTimer.unref?.();
  planeHeartbeat(safeRun);
  // Heartbeat changed in dashboard: now in the new beat. If it was shortened and the next beat would
  // be later after old beat, the new one applies.
  intervalLogout = atIntervalChange(() => {
    if (!timer && !nextHeartbeatAm && cycleMs() <= 0) return;
    const rest = nextHeartbeatAm ? nextHeartbeatAm - Date.now() : Infinity;
    const newValue = cycleMs();
    planeHeartbeat(safeRun, newValue > 0 ? Math.min(Math.max(rest, 60_000), newValue) : 0);
    logger.info({ minuten: newValue / 60000 }, "Heartbeat changed");
  });
  logger.info({ minuten: cycleMs() / 60000 }, "Autonomy started");
}

export function stopAutonomy(): void {
  endReviews?.();
  endReviews = undefined;
  if (startupTimer) clearTimeout(startupTimer);
  startupTimer = null;
  if (verificationTimer) clearTimeout(verificationTimer);
  verificationTimer = null;
  if (timer) clearTimeout(timer);
  timer = null;
  nextHeartbeatAm = null;
  intervalLogout?.();
  intervalLogout = undefined;
}

// Preserve the existing module API for consumers.
export { heartbeatStatus as herzschlagStand };

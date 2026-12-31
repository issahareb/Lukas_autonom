// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * A goal with somebody responsible and a rhythm. "Watch what our competitors do, every Monday at
 * nine" is claimed under a lock like a standing order, handed to the agent, and what he found is
 * kept as a report. A goal without plan and agent stays what it was: Lukas picks it up between
 * conversations.
 *
 * Nobody declares his own goal achieved. When an agent brings evidence, the runs pause and the
 * operator decides.
 */
import { pool } from "@workspace/db";
import { SpendingDenied } from "@workspace/lukas-core/usage/spend-policy";
import { goalRunMessages as de } from "../locales/de";
import { goalRunMessages as en } from "../locales/en";
import { autoStartBlocked } from "./emergency-stop-state";
import { logger } from "./logger";
import { checkPlan, nextRun, planText, type Plan } from "./schedule-calculation";

export type GoalRow = {
  id: number; title: string; description: string; priority: string; status: string; progress: string;
  erledigt_wenn: string; nachweis: string; agent: string | null; plan: Plan | null; zeitzone: string;
  naechster_lauf: Date | null; letzter_lauf: Date | null; created_at: Date; updated_at: Date;
};
export type GoalReport = { id: number; goal_id: number; agent: string | null; status: string; text: string; erreicht: string; created_at: Date };
/** Who does the work. Tests put their own here. */
export type Work = (goal: GoalRow, job: string) => Promise<string>;

const copy = () => process.env.LUKAS_DAILY_REPORT_LANGUAGE?.trim().toLowerCase() === "en" ? en : de;
const running = new Set<number>();
export const goalIsRunning = (id: number) => running.has(id);

export const publicGoal = (g: GoalRow) => ({
  id: g.id, title: g.title, description: g.description, priority: g.priority, status: g.status, progress: g.progress,
  doneWhen: g.erledigt_wenn, evidence: g.nachweis, agent: g.agent, plan: g.plan,
  planText: g.plan ? planText(g.plan, g.zeitzone) : null,
  nextRun: g.status === "active" ? g.naechster_lauf?.toISOString() ?? null : null,
  lastRun: g.letzter_lauf?.toISOString() ?? null, running: running.has(g.id),
  createdAt: g.created_at.toISOString(), updatedAt: g.updated_at.toISOString(),
});
export const publicReport = (r: GoalReport) => ({
  id: r.id, agent: r.agent, status: r.status, text: r.text, reached: r.erreicht || null, createdAt: r.created_at.toISOString(),
});

export async function listGoals(): Promise<GoalRow[]> {
  return (await pool.query<GoalRow>("SELECT * FROM lukas_goals ORDER BY created_at DESC, id DESC")).rows;
}
export async function readGoal(id: number): Promise<GoalRow | undefined> {
  return (await pool.query<GoalRow>("SELECT * FROM lukas_goals WHERE id=$1", [id])).rows[0];
}
export async function goalReports(id: number, limit = 30): Promise<GoalReport[]> {
  return (await pool.query<GoalReport>("SELECT * FROM lukas_ziel_berichte WHERE goal_id=$1 ORDER BY id DESC LIMIT $2", [id, limit])).rows;
}

const PRIORITIES = ["low", "medium", "high"];
const STATES = ["active", "paused", "completed", "abandoned", "failed"];
const line = (value: unknown, max: number) => typeof value === "string" ? value.trim().slice(0, max) : "";

type Input = {
  title?: unknown; description?: unknown; priority?: unknown; status?: unknown; progress?: unknown;
  doneWhen?: unknown; agent?: unknown; plan?: unknown; timezone?: unknown;
};

/** null takes somebody off the goal, undefined leaves it alone. */
async function checkAgent(value: unknown): Promise<string | null | undefined> {
  if (value === undefined) return undefined;
  if (value === null || value === "" || value === "lukas") return null;
  const { findAgent } = await import("./subagents");
  const id = line(value, 60);
  if (!await findAgent(id)) throw new RangeError(copy().unknownAgent(id));
  return id;
}

export async function createGoal(input: Input): Promise<GoalRow> {
  const title = line(input.title, 200);
  if (!title) throw new RangeError(copy().titleMissing);
  const zone = line(input.timezone, 64) || "Europe/Berlin";
  const plan = input.plan == null ? null : checkPlan(input.plan, zone);
  const agent = await checkAgent(input.agent) ?? null;
  const priority = PRIORITIES.includes(input.priority as string) ? input.priority as string : "medium";
  const { rows } = await pool.query<GoalRow>(
    `INSERT INTO lukas_goals(title, description, priority, status, progress, erledigt_wenn, agent, plan, zeitzone, naechster_lauf)
     VALUES ($1,$2,$3,'active',$4,$5,$6,$7,$8,$9) RETURNING *`,
    [title, line(input.description, 4000) || title, priority, "just started", line(input.doneWhen, 1000), agent,
      plan && JSON.stringify(plan), zone, plan && nextRun(plan, zone)]);
  return rows[0];
}

export async function updateGoal(id: number, input: Input): Promise<GoalRow | undefined> {
  const before = await readGoal(id);
  if (!before) return undefined;
  if (input.status != null && !STATES.includes(input.status as string)) throw new RangeError(copy().unknownStatus);
  if (input.title != null && !line(input.title, 200)) throw new RangeError(copy().titleMissing);
  const agent = await checkAgent(input.agent);
  const zone = line(input.timezone, 64) || before.zeitzone;
  const plan = input.plan === undefined ? before.plan : input.plan === null ? null : checkPlan(input.plan, zone);
  const status = (input.status as string | null | undefined) ?? before.status;
  // A goal that starts again, or gets another rhythm, is planned from now on. Nothing is made up for.
  const replan = input.plan !== undefined || zone !== before.zeitzone || (status === "active" && before.status !== "active");
  const next = status !== "active" || !plan ? null : replan || !before.naechster_lauf ? nextRun(plan, zone) : before.naechster_lauf;
  const { rows } = await pool.query<GoalRow>(
    `UPDATE lukas_goals SET title=$2, description=$3, priority=$4, status=$5, progress=$6, erledigt_wenn=$7, agent=$8,
       plan=$9, zeitzone=$10, naechster_lauf=$11, nachweis=CASE WHEN $12 THEN '' ELSE nachweis END, updated_at=now() WHERE id=$1 RETURNING *`,
    [id, line(input.title, 200) || before.title, input.description == null ? before.description : line(input.description, 4000) || before.title,
      PRIORITIES.includes(input.priority as string) ? input.priority : before.priority, status,
      input.progress == null ? before.progress : line(input.progress, 1000) || before.progress,
      input.doneWhen == null ? before.erledigt_wenn : line(input.doneWhen, 1000),
      agent === undefined ? before.agent : agent, plan && JSON.stringify(plan), zone, next,
      // "Keep working on it" answers the question. The evidence stays with its report.
      status === "active" && before.status !== "active"]);
  return rows[0];
}

/**
 * The agent ends with two marked lines: one sentence for the list and, only when the goal is
 * reached, the evidence. Without the marks the text is the report and nothing else changes.
 */
export function readAnswer(answer: string): { text: string; progress?: string; reached?: string } {
  let progress: string | undefined, reached: string | undefined;
  const rest = answer.split("\n").filter(row => {
    const mark = /^[\s*_>-]*(STAND|ERREICHT)[\s*_]*:[\s*_]*(.*?)[\s*_]*$/.exec(row);
    if (!mark) return true;
    const value = mark[2].trim();
    if (mark[1] === "STAND") progress = value.slice(0, 300) || progress;
    else if (value.length >= 10) reached = value.slice(0, 2000);
    return false;
  });
  return { text: rest.join("\n").trim(), progress, reached };
}

/** Earlier reports are data. JSON keeps a report from posing as a part of the assignment. */
export function assignment(goal: GoalRow, reports: GoalReport[], now = new Date()): string {
  const text = copy();
  return text.assignment(goal.title, goal.description, goal.erledigt_wenn || text.noCriterion, goal.progress,
    now.toLocaleString(text.locale, { timeZone: goal.zeitzone, dateStyle: "full", timeStyle: "short" }),
    reports.length ? JSON.stringify([...reports].reverse().map(r => ({
      am: r.created_at.toISOString().slice(0, 16), status: r.status, text: r.text.slice(0, 1500),
    }))) : text.noReports);
}

/** One run: from the assignment to the kept report. A goal runs once at a time. */
export async function runGoal(goal: GoalRow, work: Work): Promise<GoalReport | null> {
  if (running.has(goal.id)) return null;
  running.add(goal.id);
  try {
    const text = copy();
    let status = "ok", answer: ReturnType<typeof readAnswer>;
    try {
      answer = readAnswer(await work(goal, assignment(goal, await goalReports(goal.id, 3))));
      if (!answer.text) answer.text = answer.progress ?? answer.reached ?? text.emptyAnswer;
    } catch (err) {
      status = err instanceof SpendingDenied ? "pausiert" : "fehler";
      // What went wrong in detail is for the log. A provider's message can name addresses and accounts.
      logger.warn({ goal: goal.id, err: err instanceof Error ? err.message : "unknown" }, "Goal run did not finish");
      answer = { text: status === "pausiert" ? text.budgetEnded : text.failed };
    }
    const { rows } = await pool.query<GoalReport>(
      `INSERT INTO lukas_ziel_berichte(goal_id, agent, status, text, erreicht)
       SELECT id, $2, $3, $4, $5 FROM lukas_goals WHERE id=$1 RETURNING *`,
      [goal.id, goal.agent, status, answer.text.slice(0, 12_000), answer.reached ?? ""]);
    // Deleted while he worked: nothing to keep, nobody to tell.
    if (!rows[0]) return null;
    await pool.query(
      `UPDATE lukas_goals SET letzter_lauf=now(), updated_at=now(), progress=COALESCE($2, progress),
         status=CASE WHEN $3 AND status='active' THEN 'paused' ELSE status END,
         nachweis=CASE WHEN $3 THEN $4 ELSE nachweis END WHERE id=$1`,
      [goal.id, answer.progress ?? null, Boolean(answer.reached), answer.reached ?? ""]);
    // An ordinary report waits with the goal. The inbox only hears what needs a decision.
    if (answer.reached) await tell(text.reachedSubject(goal.title), text.reachedText(answer.reached));
    else if (status === "fehler" && !(await failedBefore(goal.id, rows[0].id))) await tell(text.failedSubject(goal.title), text.failed);
    return rows[0];
  } finally { running.delete(goal.id); }
}

const tell = (subject: string, text: string) =>
  pool.query("INSERT INTO lukas_meldungen(betreff, text, dringend) VALUES ($1,$2,false)", [subject.slice(0, 200), text]);
/** A row of failures is one message. */
async function failedBefore(goal: number, report: number): Promise<boolean> {
  const { rows } = await pool.query<{ status: string }>("SELECT status FROM lukas_ziel_berichte WHERE goal_id=$1 AND id<$2 ORDER BY id DESC LIMIT 1", [goal, report]);
  return rows[0]?.status === "fehler";
}

/** Takes one due goal and plans its next run before the work starts. */
export async function claimDueGoal(): Promise<GoalRow | null> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows: [goal] } = await client.query<GoalRow>(`SELECT * FROM lukas_goals
      WHERE status='active' AND plan IS NOT NULL AND naechster_lauf <= now() ORDER BY naechster_lauf FOR UPDATE SKIP LOCKED LIMIT 1`);
    if (goal) await client.query("UPDATE lukas_goals SET naechster_lauf=$2 WHERE id=$1", [goal.id, nextRun(goal.plan!, goal.zeitzone)]);
    await client.query("COMMIT");
    return goal ?? null;
  } catch (err) { await client.query("ROLLBACK").catch(() => {}); throw err; }
  finally { client.release(); }
}

/** One pass of the timer. Without a budget nothing is claimed and the goal stays due. */
export async function runGoalTick(work: Work): Promise<number> {
  if (autoStartBlocked()) return 0;
  const [{ workIsFunded }, { withLock }, { checkDailyBudget }] = await Promise.all([
    import("./work-budget"), import("./run-lock"), import("./daily-budget"),
  ]);
  if (!(await workIsFunded("schedule")) || !(await checkDailyBudget({ istBetreiber: false })).weiter) return 0;
  let count = 0;
  await withLock("zielarbeit", async () => {
    const goal = await claimDueGoal();
    if (goal && await runGoal(goal, work)) count = 1;
  });
  return count;
}

/** The agent with his own tools and text, or Lukas himself with everything he knows. */
export const agentWork = (source: "autonomie" | "chat"): Work => async (goal, job) => {
  const { withUsageJob } = await import("./usage-job");
  return withUsageJob(source, undefined, async () => {
    if (goal.agent) {
      const { askAgent, findAgent } = await import("./subagents");
      const known = await findAgent(goal.agent);
      if (!known) throw new Error("The agent of this goal no longer exists.");
      return askAgent(goal.agent, known, job);
    }
    const { runLukasTurn } = await import("./lukas-brain");
    return runLukasTurn({ quelle: source, progressKey: `ziel:${goal.id}`, history: [{ role: "user", content: job }],
      userText: `${goal.title}\n${goal.description}`, ohneZieleUndTagebuch: true });
  });
};

let timer: ReturnType<typeof setInterval> | undefined;
let busy = false;
export function startGoalRuns(): void {
  if (timer) return;
  timer = setInterval(() => {
    if (busy) return;
    busy = true;
    void runGoalTick(agentWork("autonomie"))
      .catch(err => logger.warn({ err: err instanceof Error ? err.message : "unknown" }, "Goal run failed"))
      .finally(() => { busy = false; });
  }, 60_000);
  timer.unref();
}
export function stopGoalRuns(): void {
  if (timer) clearInterval(timer);
  timer = undefined;
}

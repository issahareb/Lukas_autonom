// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * A goal with somebody responsible and a rhythm. "Watch what our competitors do, every Monday at
 * nine" is claimed under a lock like a standing order, handed to the agent, and what he found is
 * kept as a report. A goal without a rhythm is divided into sections (goal-steps.ts), handed to the
 * team and worked on until the result is there, a question is open or something fails.
 *
 * Nobody declares his own goal achieved. When an agent brings evidence, the runs pause and the
 * operator decides.
 */
import { pool } from "@workspace/db";
import { SpendingDenied } from "@workspace/lukas-core/usage/spend-policy";
import { goalRunMessages as de } from "../locales/de";
import { goalRunMessages as en } from "../locales/en";
import { autoStartBlocked, emergencyStopActive } from "./emergency-stop-state";
import { divideGoal, isOpen, openQuestions, publicSteps, readQuestion, readySteps, shortTitle, type Division, type Question, type Step } from "./goal-steps";
import { logger } from "./logger";
import { checkPlan, nextRun, planText, type Plan } from "./schedule-calculation";

export type GoalRow = {
  id: number; title: string; description: string; priority: string; status: string; progress: string;
  erledigt_wenn: string; nachweis: string; herkunft: string; agent: string | null; plan: Plan | null; zeitzone: string;
  schritte: Step[] | null; fragen: Question[];
  naechster_lauf: Date | null; letzter_lauf: Date | null; created_at: Date; updated_at: Date;
};
export type GoalReport = { id: number; goal_id: number; agent: string | null; status: string; text: string; erreicht: string; schritt: number | null; created_at: Date };
/** Who does the work. Tests put their own here. */
export type Work = (goal: GoalRow, job: string) => Promise<string>;

const copy = () => process.env.LUKAS_DAILY_REPORT_LANGUAGE?.trim().toLowerCase() === "en" ? en : de;
const running = new Set<number>();
const UNTOUCHED = "just started";
const ORIGINS: Record<string, "operator" | "lukas"> = { betreiber: "operator", lukas: "lukas" };
export const goalIsRunning = (id: number) => running.has(id);

export const publicGoal = (g: GoalRow) => ({
  id: g.id, title: g.title, description: g.description, priority: g.priority, status: g.status,
  // The word the database starts with is not meant for people.
  progress: g.progress === UNTOUCHED ? "" : g.progress, origin: ORIGINS[g.herkunft] ?? null,
  doneWhen: g.erledigt_wenn, evidence: g.nachweis, agent: g.agent, plan: g.plan,
  planText: g.plan ? planText(g.plan, g.zeitzone) : null,
  steps: publicSteps(g.schritte), questions: g.fragen,
  nextRun: g.status === "active" && g.plan ? g.naechster_lauf?.toISOString() ?? null : null,
  lastRun: g.letzter_lauf?.toISOString() ?? null, running: running.has(g.id),
  createdAt: g.created_at.toISOString(), updatedAt: g.updated_at.toISOString(),
});
export const publicReport = (r: GoalReport) => ({
  id: r.id, agent: r.agent, status: r.status, text: r.text, reached: r.erreicht || null, step: r.schritt, createdAt: r.created_at.toISOString(),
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
  const known = await findAgent(id);
  if (!known) throw new RangeError(copy().unknownAgent(id));
  return known.id;
}

/** `lukas`: his own idea. Everything that comes from the form or a command is the wish of the operator. */
export async function createGoal(input: Input, origin: "betreiber" | "lukas" = "betreiber", division?: Division): Promise<GoalRow> {
  // A long wish becomes a short name. Every word of it stays in the description.
  const wish = line(input.title, 4000), title = division?.title || (wish.length > 90 ? shortTitle(wish) : wish);
  if (!title) throw new RangeError(copy().titleMissing);
  const zone = line(input.timezone, 64) || "Europe/Berlin";
  const plan = input.plan == null ? null : checkPlan(input.plan, zone);
  const agent = await checkAgent(input.agent) ?? null;
  const priority = PRIORITIES.includes(input.priority as string) ? input.priority as string : "medium";
  const { rows } = await pool.query<GoalRow>(
    `INSERT INTO lukas_goals(title, description, priority, status, progress, erledigt_wenn, agent, plan, zeitzone, naechster_lauf, herkunft, schritte, fragen)
     VALUES ($1,$2,$3,'active',$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [title, line(input.description, 4000) || wish, priority, UNTOUCHED, line(input.doneWhen, 1000) || division?.doneWhen || "", agent,
      plan && JSON.stringify(plan), zone, plan && nextRun(plan, zone), origin, division ? JSON.stringify(division.steps) : null, JSON.stringify(division?.questions ?? [])]);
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
  const rewritten = (input.title != null && line(input.title, 200) !== before.title) || (input.description != null && (line(input.description, 4000) || before.title) !== before.description);
  // Other words are another goal: its sections are thought through again.
  const steps = plan || rewritten || agent !== before.agent ? null : before.schritte;
  const next = status !== "active" ? null : !plan ? !steps && before.schritte ? new Date() : steps?.some(isOpen) && before.status === "active" ? before.naechster_lauf : null : replan || !before.naechster_lauf ? nextRun(plan, zone) : before.naechster_lauf;
  const { rows } = await pool.query<GoalRow>(
    `UPDATE lukas_goals SET title=$2, description=$3, priority=$4, status=$5, progress=$6, erledigt_wenn=$7, agent=$8,
       plan=$9, zeitzone=$10, naechster_lauf=$11, nachweis=CASE WHEN $12 THEN '' ELSE nachweis END, schritte=$13, fragen=$14, updated_at=now() WHERE id=$1 RETURNING *`,
    [id, line(input.title, 200) || before.title, input.description == null ? before.description : line(input.description, 4000) || before.title,
      PRIORITIES.includes(input.priority as string) ? input.priority : before.priority, status,
      input.progress == null ? before.progress : line(input.progress, 1000) || before.progress,
      input.doneWhen == null ? before.erledigt_wenn : line(input.doneWhen, 1000),
      agent === undefined ? before.agent : agent, plan && JSON.stringify(plan), zone, next,
      // "Keep working on it" answers the question. The evidence stays with its report.
      status === "active" && before.status !== "active", steps && JSON.stringify(steps), JSON.stringify(steps ? before.fragen : [])]);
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
  try { return await runOnce(goal, work, assignment(goal, await goalReports(goal.id, 3))); }
  finally { running.delete(goal.id); }
}

async function runOnce(goal: GoalRow, work: Work, job: string): Promise<GoalReport | null> {
    const text = copy();
    let status = "ok", answer: ReturnType<typeof readAnswer>;
    try {
      answer = readAnswer(await work(goal, job));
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
}

const tell = (subject: string, text: string) =>
  pool.query("INSERT INTO lukas_meldungen(betreff, text, dringend) VALUES ($1,$2,false)", [subject.slice(0, 200), text]);
/** A row of failures is one message. */
async function failedBefore(goal: number, report: number): Promise<boolean> {
  const { rows } = await pool.query<{ status: string }>("SELECT status FROM lukas_ziel_berichte WHERE goal_id=$1 AND id<$2 ORDER BY id DESC LIMIT 1", [goal, report]);
  return rows[0]?.status === "fehler";
}

/** As many reading helpers as may work next to each other. Whoever has a shell or changes something works alone. */
const TOGETHER = 3;
/** Until then nobody else picks up a goal that is being worked on. After a crash it goes on from there. */
const LEASE_MINUTES = 30;
const data = (value: unknown[]) => value.length ? JSON.stringify(value) : copy().none;
const answers = (goal: GoalRow) => data(goal.fragen.filter(q => q.answer).map(q => ({ frage: q.question, antwort: q.answer })));
const results = (steps: Step[], all: number) => data(steps.filter(s => s.result).map(s => ({ abschnitt: s.title, ergebnis: s.result.slice(0, all) })));
const clockOf = (goal: GoalRow) => new Date().toLocaleString(copy().locale, { timeZone: goal.zeitzone, dateStyle: "full", timeStyle: "short" });

async function keepSteps(id: number, steps: Step[], minutes: number | null, questions?: Question[]): Promise<void> {
  await pool.query(`UPDATE lukas_goals SET schritte=$2, fragen=COALESCE($3, fragen), naechster_lauf=now() + $4::int * interval '1 minute', updated_at=now() WHERE id=$1`,
    [id, JSON.stringify(steps), questions ? JSON.stringify(questions) : null, minutes]);
}

/** One section: his assignment, his answer, one report. */
async function runStep(goal: GoalRow, steps: Step[], place: number, work: Work): Promise<{ status: "ok" | "fehler" | "pausiert"; text: string; question: string }> {
  const step = steps[place], text = copy();
  const before = step.after.map(n => steps[n]);
  const { findAgent } = await import("./subagents");
  // Dismissed in the meantime: Lukas takes it over.
  const agent = step.agent && await findAgent(step.agent) ? step.agent : null;
  let status: "ok" | "fehler" | "pausiert" = "ok", answer = { text: "", question: "" };
  try {
    answer = readQuestion(await work({ ...goal, agent }, text.stepAssignment(goal.description, `${place + 1}/${steps.length}`, step.title, step.task, clockOf(goal), answers(goal), results(before, 4000))));
    if (!answer.text && !answer.question) status = "fehler";
  } catch (err) {
    status = err instanceof SpendingDenied ? "pausiert" : "fehler";
    logger.warn({ goal: goal.id, step: place + 1, err: err instanceof Error ? err.message : "unknown" }, "Goal section did not finish");
  }
  const said = status === "ok" ? answer.text || answer.question : status === "pausiert" ? text.budgetEnded : text.stepFailed;
  await pool.query(`INSERT INTO lukas_ziel_berichte(goal_id, agent, status, text, schritt) SELECT id, $2, $3, $4, $5 FROM lukas_goals WHERE id=$1`,
    [goal.id, agent, status, said.slice(0, 12_000), place + 1]);
  return { status, text: answer.text, question: answer.question };
}

/**
 * Works on a goal section by section. What does not wait for each other is done at the same time.
 * `waves`: the timer takes one round at a time, so the budget is asked before each of them.
 */
export async function pursueGoal(id: number, work: Work, { waves = Infinity, divide = divideGoal }: { waves?: number; divide?: typeof divideGoal } = {}): Promise<boolean> {
  if (running.has(id)) return false;
  // Before the first wait, so the page shows at once that somebody works on it.
  running.add(id);
  try {
    const first = await readGoal(id);
    if (!first) return false;
    if (first.plan) return Boolean(await runOnce(first, work, assignment(first, await goalReports(id, 3))));
    if (!first.schritte?.some(isOpen) && !openQuestions(first.fragen).length) {
      // Nobody has divided it yet, everything is done and it still goes on, or a section failed.
      const failed = first.schritte?.some(step => step.status === "failed");
      if (failed) await keepSteps(id, first.schritte!.map(step => step.status === "failed" ? { ...step, status: "open", tries: 0 } : step), LEASE_MINUTES);
      else {
        const known = (await goalReports(id, 6)).filter(r => r.status === "ok").reverse().map(r => ({ am: r.created_at.toISOString().slice(0, 16), text: r.text.slice(0, 1500) }));
        const division = await divide(first.description === first.title ? first.title : `${first.title}\n${first.description}`, first.agent, copy() === en ? "en" : "de", known.length ? JSON.stringify(known) : "");
        await keepSteps(id, division.steps, LEASE_MINUTES, division.questions);
        if (!first.erledigt_wenn && division.doneWhen) await pool.query("UPDATE lukas_goals SET erledigt_wenn=$2 WHERE id=$1", [id, division.doneWhen]);
      }
    }
    const { safeReader } = await import("./team-batch"), { SUBAGENTS } = await import("./subagent-profiles");
    const reads = (step: Step) => !!step.agent && Object.hasOwn(SUBAGENTS, step.agent) && safeReader(SUBAGENTS[step.agent as keyof typeof SUBAGENTS]);
    for (let wave = 0; ; wave++) {
      const goal = await readGoal(id);
      // Deleted, paused or changed by the operator in the meantime.
      if (!goal?.schritte || goal.status !== "active" || emergencyStopActive()) return wave > 0;
      const steps = goal.schritte;
      if (openQuestions(goal.fragen).length) { await keepSteps(id, steps, null); return wave > 0; }
      if (wave >= waves) { await keepSteps(id, steps, 0); return true; }
      const ready = readySteps(steps);
      if (!ready.length) {
        if (steps.some(isOpen) || steps.some(step => step.status === "failed")) { await keepSteps(id, steps, null); return true; }
        return await conclude(goal, steps, work);
      }
      // A single section is the result already. It is asked for the evidence right away.
      if (steps.length === 1 && !steps[0].tries) return await wholeRun(goal, steps, work);
      const round = reads(steps[ready[0]]) ? ready.filter(n => reads(steps[n])).slice(0, TOGETHER) : ready.slice(0, 1);
      for (const n of round) steps[n].status = "working";
      await keepSteps(id, steps, LEASE_MINUTES);
      const done = await Promise.all(round.map(n => runStep(goal, steps, n, work)));
      const now = await readGoal(id);
      // Rewritten or deleted while somebody worked on it. The new words get their own sections.
      if (!now?.schritte) return true;
      const text = copy(), questions: Question[] = [...now.fragen];
      let paused = false, stuck = "";
      done.forEach((result, i) => {
        const step = steps[round[i]];
        if (result.question) { step.status = "open"; step.result = result.text.slice(0, 6000); questions.push({ question: result.question, options: [], answer: "" }); }
        else if (result.status === "ok") { step.status = "done"; step.result = result.text.slice(0, 6000); }
        else if (result.status === "pausiert") { step.status = "open"; paused = true; }
        else if (++step.tries < 2) step.status = "open";
        else { step.status = "failed"; stuck = step.title; }
      });
      await keepSteps(id, steps, paused ? LEASE_MINUTES : LEASE_MINUTES * 2, questions);
      const asked = openQuestions(questions);
      if (asked.length) await tell(text.questionSubject(goal.title), text.questionText(asked.map(q => q.question).join("\n")));
      if (stuck) await tell(text.failedSubject(goal.title), text.stuck(stuck));
      // Without money the timer tries again as soon as the budget allows it.
      if (paused) return true;
    }
  } finally { running.delete(id); }
}

/** A goal in one piece: like a run of a goal with a rhythm, only once. */
async function wholeRun(goal: GoalRow, steps: Step[], work: Work): Promise<boolean> {
  steps[0].status = "working";
  await keepSteps(goal.id, steps, LEASE_MINUTES);
  let question = "";
  const agent = steps[0].agent;
  const report = await runOnce({ ...goal, agent }, async (who, job) => {
    const read = readQuestion(await work(who, job));
    question = read.question;
    return read.text || read.question;
  }, assignment({ ...goal, description: steps[0].task }, await goalReports(goal.id, 3)) + "\n\n" + copy().wholeHints(answers(goal)));
  if (!report) return false;
  // Rewritten in the meantime: the new words get their own sections.
  if (!(await readGoal(goal.id))?.schritte) return true;
  const text = copy();
  if (question) {
    steps[0].status = "open";
    await keepSteps(goal.id, steps, null, [...goal.fragen, { question, options: [], answer: "" }]);
    await tell(text.questionSubject(goal.title), text.questionText(question));
  } else if (report.status === "ok") {
    steps[0].status = "done"; steps[0].result = report.text.slice(0, 6000);
    await keepSteps(goal.id, steps, null);
    if (!report.erreicht) await tellInterim(goal.id);
  } else {
    steps[0].status = report.status === "pausiert" ? "open" : "failed";
    await keepSteps(goal.id, steps, report.status === "pausiert" ? LEASE_MINUTES : null);
  }
  return true;
}

/** All sections are there: Lukas makes one result of them. */
async function conclude(goal: GoalRow, steps: Step[], work: Work): Promise<boolean> {
  await keepSteps(goal.id, steps, null);
  const text = copy(), whole = { ...goal, agent: null };
  const report = await runOnce(whole, work, text.conclusion(`${goal.title}\n${goal.description}`, goal.erledigt_wenn || text.noCriterion, clockOf(goal), answers(goal), results(steps, 6000)));
  if (report?.status === "ok" && !report.erreicht) await tellInterim(goal.id);
  return Boolean(report);
}

async function tellInterim(id: number): Promise<void> {
  const goal = await readGoal(id), text = copy();
  if (goal) await tell(text.interimSubject(goal.title), text.interimText(goal.progress === UNTOUCHED ? goal.title : goal.progress));
}

/** The answers of the operator, in the order of the open questions. */
export async function answerGoal(id: number, given: unknown): Promise<GoalRow | undefined> {
  const goal = await readGoal(id);
  if (!goal) return undefined;
  const waiting = (Array.isArray(given) ? given : [given]).map(value => line(value, 2000));
  const questions = goal.fragen.map(q => q.answer ? q : { ...q, answer: waiting.shift() ?? "" });
  return (await pool.query<GoalRow>("UPDATE lukas_goals SET fragen=$2, updated_at=now() WHERE id=$1 RETURNING *", [id, JSON.stringify(questions)])).rows[0];
}

/** The operator asked for it, so it counts like a message of his. It goes on when the page is closed. */
export function startGoal(id: number): void {
  void pursueGoal(id, agentWork("chat")).catch(err => logger.warn({ goal: id, err: err instanceof Error ? err.message : "unknown" }, "Goal run not kept"));
}

/** Takes one due goal and plans its next run before the work starts. */
export async function claimDueGoal(): Promise<GoalRow | null> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows: [goal] } = await client.query<GoalRow>(`SELECT * FROM lukas_goals
      WHERE status='active' AND naechster_lauf <= now() ORDER BY naechster_lauf FOR UPDATE SKIP LOCKED LIMIT 1`);
    if (goal) await client.query("UPDATE lukas_goals SET naechster_lauf=$2 WHERE id=$1", [goal.id, goal.plan ? nextRun(goal.plan, goal.zeitzone) : new Date(Date.now() + LEASE_MINUTES * 60_000)]);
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
    if (goal && await pursueGoal(goal.id, work, { waves: 1 })) count = 1;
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

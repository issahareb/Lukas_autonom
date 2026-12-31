// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Behind lukasAuth: only the operator sets goals, builds agents and talks in groups.
import { Router, type Request, type Response } from "express";
import { answerGoal, createGoal, goalIsRunning, goalReports, listGoals, publicGoal, publicReport, readGoal, startGoal, updateGoal } from "../lib/goal-runs";
import { buildAgent, changeAgent, dismissAgent, draftAgent, listAgents } from "../lib/agent-builder";
import { changeGroup, createGroup, deleteGroup, listGroups, readGroup, sayInGroup, stopGroup } from "../lib/group-chat";
import { emergencyStopActive } from "../lib/emergency-stop-state";
import { groupMessages as groupsDe, routesGoalsMessages as de } from "../locales/de";
import { groupMessages as groupsEn, routesGoalsMessages as en } from "../locales/en";
import { isOpen, openQuestions } from "../lib/goal-steps";
import { pool } from "@workspace/db";
import { logger } from "../lib/logger";

const router = Router();
const MAX_ID = 2147483647;
const idOf = (value: unknown) => /^[1-9]\d{0,9}$/.test(String(value)) && Number(value) <= MAX_ID ? Number(value) : undefined;
const languageOf = (req: Request) => req.acceptsLanguages("de", "en") === "en" ? "en" as const : "de" as const;

type Handler = (req: Request, res: Response, language: "de" | "en") => Promise<unknown>;
/** What the operator can correct is said plainly. Everything else is for the log. */
const answer = (work: Handler) => async (req: Request, res: Response) => {
  const language = languageOf(req);
  try { await work(req, res, language); }
  catch (err) {
    if (res.headersSent) return;
    if (err instanceof RangeError) return void res.status(400).json({ error: err.message });
    logger.warn({ err: err instanceof Error ? err.message : "unknown", path: req.route?.path }, "Request failed");
    res.status(503).json({ error: (language === "en" ? en : de).failed });
  }
};
/** With an ID in the path. Something that is not there is a 404, whatever it was. */
const withId = (work: (id: number, ...rest: Parameters<Handler>) => Promise<unknown>) => answer(async (req, res, language) => {
  const id = idOf(req.params.id);
  if (!id || await work(id, req, res, language) === undefined && !res.headersSent) res.status(404).json({ error: (language === "en" ? en : de).missing });
});

// ── Goals ──────────────────────────────────────────────────────────────────
router.get("/lukas/goals", answer(async (_req, res) => res.json((await listGoals()).map(publicGoal))));
router.post("/lukas/goals", answer(async (req, res) => {
  const goal = await createGoal(req.body ?? {});
  if (req.body?.start === true && !goal.plan && !emergencyStopActive()) startGoal(goal.id);
  return res.status(201).json(publicGoal(goal));
}));
router.patch("/lukas/goals/:id", withId(async (id, req, res) => {
  const before = await readGoal(id), goal = await updateGoal(id, req.body ?? {});
  // "Go on" and "not reached yet" mean now, not some day.
  if (before?.schritte && goal && !goal.plan && goal.status === "active" && (before.status !== "active" || !goal.schritte) && !emergencyStopActive()) startGoal(id);
  return goal && res.json(publicGoal(goal));
}));
router.post("/lukas/goals/:id/answers", withId(async (id, req, res) => {
  const goal = await answerGoal(id, req.body?.answers);
  if (goal && !openQuestions(goal.fragen).length && goal.schritte?.some(isOpen) && goal.status === "active" && !emergencyStopActive()) startGoal(id);
  return goal && res.json(publicGoal(goal));
}));
router.delete("/lukas/goals/:id", withId(async (id, _req, res) => {
  await pool.query("DELETE FROM lukas_goals WHERE id=$1", [id]);
  return res.status(204).end();
}));
router.get("/lukas/goals/:id/reports", withId(async (id, _req, res) =>
  await readGoal(id) && res.json((await goalReports(id)).map(publicReport))));
router.post("/lukas/goals/:id/run", withId(async (id, _req, res, language) => {
  const goal = await readGoal(id), say = language === "en" ? en : de;
  if (!goal) return undefined;
  if (emergencyStopActive()) return res.status(409).json({ error: (language === "en" ? groupsEn : groupsDe).stopped });
  if (goalIsRunning(id)) return res.status(409).json({ error: say.running });
  const active = goal.status === "paused" && !goal.plan ? await updateGoal(id, { status: "active" }) ?? goal : goal;
  startGoal(id);
  return res.status(202).json(publicGoal(active));
}));

// ── Agents ─────────────────────────────────────────────────────────────────
router.get("/lukas/agents", answer(async (_req, res, language) => res.json(await listAgents(language))));
router.post("/lukas/agents", answer(async (req, res, language) => res.status(201).json(await buildAgent(req.body ?? {}, language))));
router.post("/lukas/agents/draft", answer(async (req, res, language) => {
  const gone = new AbortController();
  res.on("close", () => gone.abort());
  const draft = await draftAgent(req.body?.idea, language, gone.signal);
  return draft ? res.json(draft) : res.status(502).json({ error: (language === "en" ? en : de).noDraft });
}));
const agentId = (req: Request) => /^[a-z0-9_]{1,60}$/.test(String(req.params.id)) ? String(req.params.id) : "";
router.patch("/lukas/agents/:id", answer(async (req, res, language) => {
  const agent = await changeAgent(agentId(req), req.body ?? {}, language);
  return agent ? res.json(agent) : res.status(404).json({ error: (language === "en" ? en : de).missing });
}));
router.delete("/lukas/agents/:id", answer(async (req, res, language) =>
  await dismissAgent(agentId(req)) ? res.status(204).end() : res.status(404).json({ error: (language === "en" ? en : de).missing })));

// ── Groups ─────────────────────────────────────────────────────────────────
router.get("/lukas/groups", answer(async (_req, res) => res.json(await listGroups())));
router.post("/lukas/groups", answer(async (req, res, language) => res.status(201).json(await createGroup(req.body ?? {}, language))));
router.get("/lukas/groups/:id", withId(async (id, req, res) => {
  const group = await readGroup(id, idOf(req.query.after) ?? 0);
  return group && res.json(group);
}));
router.patch("/lukas/groups/:id", withId(async (id, req, res, language) => {
  const group = await changeGroup(id, req.body ?? {}, language);
  return group && res.json(group);
}));
router.delete("/lukas/groups/:id", withId(async (id, _req, res) => await deleteGroup(id) ? res.status(204).end() : undefined));
router.post("/lukas/groups/:id/messages", withId(async (id, req, res, language) => {
  const said = await sayInGroup(id, req.body?.text, language);
  if (!said) return undefined;
  if ("busy" in said) return res.status(409).json({ error: (language === "en" ? groupsEn : groupsDe).busy });
  return res.status(202).json(said.message);
}));
router.post("/lukas/groups/:id/stop", withId(async (id, _req, res) => { stopGroup(id); return res.status(204).end(); }));

export default router;

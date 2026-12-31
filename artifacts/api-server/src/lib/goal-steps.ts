// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * How a goal becomes work: a short name, up to six sections, somebody for each of them, and what has
 * to be known first. One small model call divides the goal, everything else here is plain reading.
 * Without a usable answer the goal is one section, so it starts in any case.
 */
import { goalRunMessages as de } from "../locales/de";
import { goalRunMessages as en } from "../locales/en";
import { plainLine } from "./plain-line";

export type Step = {
  title: string; task: string; agent: string | null;
  /** Places of the sections that have to be finished first. Always earlier ones, so there is no circle. */
  after: number[];
  status: "open" | "working" | "done" | "failed"; tries: number; result: string;
};
export type Question = { question: string; options: string[]; answer: string };
export type Division = { title: string; doneWhen: string; steps: Step[]; questions: Question[] };
type Language = "de" | "en";

export const MAX_STEPS = 6;
const MAX_QUESTIONS = 3;
const line = (value: unknown, max: number) => typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];

/** The first words of a long goal, never cut inside a word. */
export const shortTitle = (text: string) => plainLine(text, 70);
export const newStep = (title: string, task: string, agent: string | null, after: number[] = []): Step => ({ title, task, agent, after, status: "open", tries: 0, result: "" });
export const wholeGoal = (text: string, agent: string | null): Division => ({ title: shortTitle(text), doneWhen: "", steps: [newStep(shortTitle(text), text, agent)], questions: [] });

export const isOpen = (step: Step) => step.status === "open" || step.status === "working";
export const openQuestions = (questions: Question[]) => questions.filter(one => !one.answer);
/** What can be worked on now. A section that was interrupted counts as open. */
export const readySteps = (steps: Step[]) => steps.flatMap((step, i) => isOpen(step) && step.after.every(n => steps[n]?.status === "done") ? [i] : []);

/** The answer of the model is a proposal: unknown agents become Lukas, unusable parts are left out. */
export function readDivision(answer: string, text: string, agents: ReadonlySet<string>, only: string | null): Division {
  const otherwise = wholeGoal(text, only);
  let raw: Record<string, unknown>;
  try { raw = JSON.parse(/\{[\s\S]*\}/.exec(answer)?.[0] ?? ""); } catch { return otherwise; }
  // A section that is left out would move the numbers of the others, so they are translated.
  const places = new Map<number, number>(), steps: Step[] = [];
  list(raw.steps).slice(0, MAX_STEPS).forEach((entry, i) => {
    const step = (entry ?? {}) as Record<string, unknown>, task = typeof step.task === "string" ? step.task.trim().slice(0, 3000) : "";
    const title = plainLine(step.title, 80) || shortTitle(task);
    if (!task || !title) return;
    const agent = only ?? (typeof step.agent === "string" && agents.has(step.agent) ? step.agent : null);
    places.set(i + 1, steps.length);
    steps.push(newStep(title, task, agent, [...new Set(list(step.after).flatMap(n => { const place = places.get(Number(n)); return place === undefined || place === steps.length ? [] : [place]; }))]));
  });
  return {
    title: plainLine(raw.title, 80) || otherwise.title, doneWhen: line(raw.done_when, 500), steps: steps.length ? steps : otherwise.steps,
    questions: list(raw.questions).slice(0, MAX_QUESTIONS).flatMap(entry => {
      const one = (entry ?? {}) as Record<string, unknown>, question = line(one.question, 300);
      return question ? [{ question, options: list(one.options).map(o => line(o, 80)).filter(Boolean).slice(0, 5), answer: "" }] : [];
    }),
  };
}

/** Divides the goal. `known` is what earlier work brought, so a second round does not begin at zero. */
export async function divideGoal(text: string, agent: string | null, language: Language, known = ""): Promise<Division> {
  const [{ listAgents }, { directRoute }, { callLukasModel }, { withUsageJob }, { logger }] = await Promise.all([
    import("./agent-builder"), import("./ai/model-router"), import("./ai/model-client"), import("./usage-job"), import("./logger"),
  ]);
  try {
    const agents = (await listAgents(language)).slice(0, 30), say = language === "en" ? en : de;
    const reply = await withUsageJob("chat", undefined, () => callLukasModel({
      route: directRoute("general"), quelle: "chat", tools: [], maxTokens: 3000, signal: AbortSignal.timeout(45_000),
      messages: [
        { role: "system", content: say.divide(agents.map(a => `${a.id}: ${line(a.purpose || a.name, 160)}`).join("\n"), String(MAX_STEPS), String(MAX_QUESTIONS)) },
        { role: "user", content: text + (known && "\n\n" + say.divideKnown(known)) },
      ],
    }));
    return readDivision(reply.content ?? "", text, new Set(agents.map(a => a.id)), agent);
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : "unknown" }, "Goal not divided, it is worked on as a whole");
    return wholeGoal(text, agent);
  }
}

/** The question an agent ends with when only the operator can help. */
export function readQuestion(answer: string): { text: string; question: string } {
  let question = "";
  const text = answer.split("\n").filter(row => {
    const mark = /^[\s*_>-]*FRAGE[\s*_]*:[\s*_]*(.*?)[\s*_]*$/.exec(row);
    if (mark && mark[1].length >= 5) question ||= line(mark[1], 500);
    return !mark;
  }).join("\n").trim();
  return { text, question };
}

export const publicSteps = (steps: Step[] | null) => (steps ?? []).map(({ title, agent, status }) => ({ title, agent, status }));

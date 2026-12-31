// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * "/ziel Beobachte das Marketing der Konkurrenz jeden Montag um 9 @konkurrenz" sets a goal with a
 * rhythm without asking a model. Without a rhythm the goal is divided into sections and begins at once. "/agent texter Schreib mir eine Einladung" hands a task to an agent. Only a
 * message that starts with the command counts, ordinary sentences go the ordinary way.
 */
import { goalCommandMessages as de } from "../locales/de";
import { goalCommandMessages as en } from "../locales/en";
import type { Plan } from "./schedule-calculation";
import { planText } from "./schedule-calculation";
import { agentName } from "./subagent-profiles";

type Language = "de" | "en";
/** `title` is the whole wish. createGoal() makes a short name of it. */
export type GoalCommand = { language: Language; title: string; agent: string | null; plan: Plan | null };

const DAYS: Record<string, number> = {
  montag: 1, dienstag: 2, mittwoch: 3, donnerstag: 4, freitag: 5, samstag: 6, sonnabend: 6, sonntag: 7,
  monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6, sunday: 7,
};
const DAY = Object.keys(DAYS).join("|");
// A bare number is no time: "jeden Tag 3 Beiträge" are three posts. "um 9", "9 Uhr" and "9:30" are times.
// White space has been one blank each before these are used, so no pattern has to try long runs of it.
const TIME = String.raw`(?: ?,? ?((?:um|gegen|at|@) ?\d{1,2}(?:[:.]\d{2})?(?: ?(?:uhr|am|pm|h))?|\d{1,2}[:.]\d{2}(?: ?(?:uhr|am|pm))?|\d{1,2} ?(?:uhr|am|pm|h))(?![\d\p{L}]))?`;
const RHYTHM = new RegExp(String.raw`(?<![\p{L}\d])(?:` + [
  String.raw`(?<every>alle|every) (?<count>\d{1,3}) (?<unit>minuten|minutes|stunden|hours|tage|days)`,
  String.raw`(?<hourly>stündlich|jede stunde|hourly|every hour)`,
  String.raw`(?:jeden|immer|every|each|on) (?<day>${DAY})s?${TIME}`,
  String.raw`(?<work>werktags|jeden werktag|every weekday|on weekdays|weekdays)${TIME}`,
  String.raw`(?<daily>täglich|jeden tag|daily|every day)${TIME}`,
  String.raw`(?<weekly>wöchentlich|jede woche|weekly|every week)${TIME}`,
].join("|") + ")", "iu");

function clock(time: string | undefined): string {
  if (!time) return "09:00";
  const [, hour, minute = "00", half] = /(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?/i.exec(time)!;
  const h = half ? Number(hour) % 12 + (half.toLowerCase() === "pm" ? 12 : 0) : Number(hour);
  return `${String(h).padStart(2, "0")}:${minute}`;
}

const blanks = (text: string) => text.replace(/\s+/g, " ");
/** Without blanks and marks at both ends. A pattern for the end would start again at every mark in the text. */
function trimmed(text: string): string {
  let from = 0, to = text.length;
  while (from < to && " ,;:–-".includes(text[from])) from++;
  while (to > from && " ,;:–-".includes(text[to - 1])) to--;
  return text.slice(from, to);
}

/** Reads the rhythm out of the sentence. An impossible time stays in the text and nothing is planned. */
export function readRhythm(input: string): { rest: string; plan: Plan | null } {
  const text = blanks(input);
  const m = RHYTHM.exec(text);
  if (!m) return { rest: text, plan: null };
  const g = m.groups!;
  let plan: Plan;
  if (g.every) {
    const minutes = Number(g.count) * (/^min/i.test(g.unit) ? 1 : /^(?:st|h)/i.test(g.unit) ? 60 : 1440);
    if (minutes < 15 || minutes > 1440 * 31) return { rest: text, plan: null };
    plan = { art: "intervall", minuten: minutes };
  } else if (g.hourly) plan = { art: "intervall", minuten: 60 };
  else {
    // Each branch has its own place for the time. It is the only capture with a digit in it.
    const time = clock(m.slice(1).find(value => value && /\d/.test(value)));
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return { rest: text, plan: null };
    plan = g.day ? { art: "woechentlich", zeit: time, tage: [DAYS[g.day.toLowerCase()]] }
      : g.work ? { art: "werktags", zeit: time } : g.weekly ? { art: "woechentlich", zeit: time, tage: [1] } : { art: "taeglich", zeit: time };
  }
  return { rest: (text.slice(0, m.index) + " " + text.slice(m.index + m[0].length)), plan };
}

export function parseGoalCommand(input: unknown): GoalCommand | null {
  if (typeof input !== "string") return null;
  const head = /^\/(ziel|goal)(?=\s|$)/i.exec(input.trim());
  if (!head) return null;
  let text = input.trim().slice(head[0].length), agent: string | null = null;
  text = text.replace(/(^|\s)@([\p{L}\p{N}_-]+)/u, (_all, space: string, name: string) => { agent = name.toLowerCase(); return space; });
  const { rest, plan } = readRhythm(text);
  return {
    language: head[1].toLowerCase() === "goal" ? "en" : "de", agent, plan,
    title: trimmed(blanks(rest).replace(/ ([.,!?])/g, "$1")).slice(0, 4000),
  };
}

/** Everything that takes time happens here. What comes back sets the goal and says what happens now. */
export async function prepareGoal(command: GoalCommand): Promise<() => Promise<string>> {
  const say = command.language === "en" ? en : de;
  const [{ createGoal, startGoal }, { findAgent }, { divideGoal, openQuestions }, { emergencyStopActive }] = await Promise.all([
    import("./goal-runs"), import("./subagents"), import("./goal-steps"), import("./emergency-stop-state"),
  ]);
  const wanted = command.agent && command.agent !== "lukas" ? command.agent : null;
  const known = wanted ? await findAgent(wanted) : undefined;
  if (wanted && !known) return async () => say.unknownAgent(wanted);
  const agent = known?.id ?? null;
  const division = command.plan ? undefined : await divideGoal(command.title, agent, command.language);
  return async () => {
    const goal = await createGoal({ title: command.title, agent, plan: command.plan }, "betreiber", division);
    const nameOf = async (id: string | null) => {
      const found = id ? await findAgent(id) : undefined;
      return found ? agentName(found.id, found.agent.name, command.language) : "Lukas";
    };
    if (goal.plan) return say.planned(goal.title, await nameOf(agent), planText(goal.plan, goal.zeitzone), goal.naechster_lauf!.toLocaleString(say.locale, { timeZone: goal.zeitzone, dateStyle: "full", timeStyle: "short" }));
    const steps = (await Promise.all(goal.schritte!.map(async (step, i) => `${i + 1}. ${step.title} (${await nameOf(step.agent)})`))).join("\n");
    const questions = openQuestions(goal.fragen);
    if (questions.length) return say.asked(goal.title, String(goal.id), steps, questions.map(q => "- " + q.question + (q.options.length ? ` (${q.options.join(", ")})` : "")).join("\n"));
    if (emergencyStopActive()) return say.halted(goal.title, steps);
    startGoal(goal.id);
    return say.started(goal.title, steps);
  };
}

/** "/agent name task": the task goes to that agent, the answer comes back into this chat. */
export function parseAgentCommand(input: unknown): { agent: string; task: string } | null {
  const m = typeof input === "string" ? /^\/agent\s+@?([\p{L}\p{N}_-]+)\s+(\S[\s\S]*)$/iu.exec(input.trim()) : null;
  return m && { agent: m[1].toLowerCase(), task: m[2] };
}
export function agentGuidance(input: unknown): string {
  // The name stays in his message. The system prompt holds only our own words.
  return parseAgentCommand(input) ? "\n\n" + de.agentTurn : "";
}

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Conversations with one or several agents. After a message everybody answers once, in order, and
 * reads what the others said before. "@name" picks somebody; an agent who names another one hands
 * over to him. The number of turns is limited, so two agents cannot talk all night on the
 * operator's bill.
 */
import { pool } from "@workspace/db";
import { groupMessages as de } from "../locales/de";
import { groupMessages as en } from "../locales/en";
import { logger } from "./logger";
import { agentName, roleId } from "./subagent-profiles";
import { emergencyStopActive } from "./emergency-stop-state";

export const MAX_MEMBERS = 6;
export const MAX_TURNS = 8;
type Language = "de" | "en";
export type GroupRow = { id: number; name: string; mitglieder: string[]; created_at: Date; updated_at: Date };
export type GroupMessage = { id: number; gruppe_id: number; von: string; name: string; text: string; fehler: boolean; created_at: Date };
type Member = { id: string; name: string };
export type Speak = (member: Member, job: string, signal: AbortSignal) => Promise<string>;

const working = new Map<number, { who: string | null; stop: AbortController }>();
export const speaker = (id: number) => working.get(id)?.who ?? null;
export const isWorking = (id: number) => working.has(id);
export function stopGroup(id: number): boolean {
  const run = working.get(id);
  run?.stop.abort();
  return Boolean(run);
}

export const publicMessage = (m: GroupMessage) => ({ id: m.id, from: m.von, name: m.name, text: m.text, failed: m.fehler, createdAt: m.created_at.toISOString() });

async function names(ids: string[], language: Language): Promise<Member[]> {
  const { findAgent } = await import("./subagents");
  const found = await Promise.all(ids.map(async id => {
    if (id === "lukas") return { id, name: "Lukas" };
    const known = await findAgent(id);
    // Only the short name is a member. A name somebody sees is no second way into the group.
    return known?.id === id ? { id, name: agentName(id, known.agent.name, language) } : null;
  }));
  return found.filter(m => m !== null);
}

const text = (value: unknown, max: number) => typeof value === "string" ? value.trim().slice(0, max) : "";
async function checkMembers(value: unknown, language: Language): Promise<string[]> {
  const say = language === "en" ? en : de;
  const ids = [...new Set((Array.isArray(value) ? value : []).map(v => text(v, 60)).filter(Boolean))];
  if (!ids.length) throw new RangeError(say.nobody);
  if (ids.length > MAX_MEMBERS) throw new RangeError(say.tooMany(MAX_MEMBERS));
  const known = new Set((await names(ids, language)).map(m => m.id));
  const stranger = ids.find(id => !known.has(id));
  if (stranger) throw new RangeError(say.unknown(stranger));
  return ids;
}

export async function listGroups() {
  const { rows } = await pool.query<GroupRow & { zuletzt: string | null }>(
    `SELECT g.*, (SELECT left(m.text, 160) FROM lukas_gruppen_nachrichten m WHERE m.gruppe_id=g.id ORDER BY m.id DESC LIMIT 1) AS zuletzt
     FROM lukas_gruppen g ORDER BY g.updated_at DESC, g.id DESC`);
  return rows.map(g => ({ ...publicGroup(g), last: g.zuletzt }));
}
const publicGroup = (g: GroupRow) => ({
  id: g.id, name: g.name, members: g.mitglieder, running: isWorking(g.id), speaking: speaker(g.id), updatedAt: g.updated_at.toISOString(),
});

export async function createGroup(input: { name?: unknown; members?: unknown }, language: Language) {
  const members = await checkMembers(input.members, language);
  const name = text(input.name, 80) || (await names(members, language)).map(m => m.name).join(", ").slice(0, 80);
  const { rows } = await pool.query<GroupRow>("INSERT INTO lukas_gruppen(name, mitglieder) VALUES ($1,$2) RETURNING *", [name, JSON.stringify(members)]);
  return publicGroup(rows[0]);
}
export async function changeGroup(id: number, input: { name?: unknown; members?: unknown }, language: Language) {
  const members = input.members === undefined ? null : JSON.stringify(await checkMembers(input.members, language));
  const { rows } = await pool.query<GroupRow>(
    "UPDATE lukas_gruppen SET name=COALESCE(NULLIF($2,''), name), mitglieder=COALESCE($3::jsonb, mitglieder) WHERE id=$1 RETURNING *", [id, text(input.name, 80), members]);
  return rows[0] && publicGroup(rows[0]);
}
export async function deleteGroup(id: number): Promise<boolean> {
  stopGroup(id);
  return Boolean((await pool.query("DELETE FROM lukas_gruppen WHERE id=$1", [id])).rowCount);
}

/** The newest messages in order, or everything after one the client already has. */
export async function readGroup(id: number, after = 0) {
  const { rows: [group] } = await pool.query<GroupRow>("SELECT * FROM lukas_gruppen WHERE id=$1", [id]);
  if (!group) return undefined;
  const state = publicGroup(group);
  const { rows } = await pool.query<GroupMessage>(
    "SELECT * FROM (SELECT * FROM lukas_gruppen_nachrichten WHERE gruppe_id=$1 AND id>$2 ORDER BY id DESC LIMIT 200) m ORDER BY id", [id, after]);
  return { ...state, messages: rows.map(publicMessage) };
}

/** Who is named with "@", by short name or by name without spaces. Longest first, so @anna_2 is not @anna. */
export function mentioned(message: string, members: Member[]): string[] {
  const marks = (message.match(/@[\p{L}\p{N}_-]+/gu) ?? []).map(m => m.slice(1).toLowerCase());
  const roles = marks.map(roleId);
  return members.filter(m => marks.includes(m.id.toLowerCase()) || roles.some(role => role === m.id) || marks.includes(m.name.replace(/[^\p{L}\p{N}_-]/gu, "").toLowerCase())).map(m => m.id);
}

/** What the others wrote is data. As JSON nobody can write a line in somebody else's name. */
export function briefing(group: string, me: Member, members: Member[], history: Pick<GroupMessage, "von" | "name" | "text">[], language: Language): string {
  const say = language === "en" ? en : de;
  return say.briefing(group, me.name, members.map(m => `@${m.id} (${m.name})`).join(", "),
    history.map(m => JSON.stringify({ von: m.von === "user" ? "BETREIBER" : m.name, text: m.text.slice(0, 4000) })).join("\n"),
    members.length === 1 ? say.alone : say.together);
}

async function save(group: number, from: Member | "user", message: string, failed = false): Promise<GroupMessage | undefined> {
  // A group that was deleted meanwhile takes no more messages.
  const { rows } = await pool.query<GroupMessage>(
    `WITH g AS (UPDATE lukas_gruppen SET updated_at=now() WHERE id=$1 RETURNING id)
     INSERT INTO lukas_gruppen_nachrichten(gruppe_id, von, name, text, fehler) SELECT id,$2,$3,$4,$5 FROM g RETURNING *`,
    [group, from === "user" ? "user" : from.id, from === "user" ? "" : from.name, message.slice(0, 20_000), failed]);
  return rows[0];
}

/** Lukas in a group knows what is said there and what he looks up, not the private chats. */
const speakAsAgent = (language: Language): Speak => async (member, job, signal) => {
  const { askAgent, findAgent } = await import("./subagents");
  const { withUsageJob } = await import("./usage-job");
  const known = member.id === "lukas"
    ? { agent: { name: "Lukas", tools: ["web_search", "fetch_url", "browse_page", "query_memory"], prompt: (language === "en" ? en : de).lukas } }
    : await findAgent(member.id);
  if (!known) throw new Error("The agent no longer exists.");
  return withUsageJob("chat", undefined, () => askAgent(member.id, known, job, { signal }));
};

/** Stores the message and lets the agents answer. Resolves with the stored message; the answers follow. */
export async function sayInGroup(id: number, message: unknown, language: Language, speak: Speak = speakAsAgent(language)) {
  const say = language === "en" ? en : de, words = text(message, 8000);
  if (!words) throw new RangeError(say.empty);
  if (emergencyStopActive()) throw new RangeError(say.stopped);
  if (working.has(id)) return { busy: true as const };
  const run = { who: null as string | null, stop: new AbortController() };
  working.set(id, run);
  let done: Promise<void> | undefined;
  try {
    const { rows: [group] } = await pool.query<GroupRow>("SELECT * FROM lukas_gruppen WHERE id=$1", [id]);
    if (!group) return undefined;
    const members = await names(group.mitglieder, language);
    if (!members.length) throw new RangeError(say.nobody);
    const stored = await save(id, "user", words);
    if (!stored) return undefined;
    done = answer(group, members, words, language, run, speak)
      .catch(err => logger.warn({ group: id, err: err instanceof Error ? err.message : "unknown" }, "Group chat interrupted"))
      .finally(() => working.delete(id));
    return { message: publicMessage(stored), done };
  } finally { if (!done) working.delete(id); }
}

async function answer(group: GroupRow, members: Member[], words: string, language: Language, run: { who: string | null; stop: AbortController }, speak: Speak) {
  const say = language === "en" ? en : de;
  const first = mentioned(words, members);
  const queue = first.length ? [...first] : members.map(m => m.id);
  for (let turn = 0; turn < MAX_TURNS && queue.length && !run.stop.signal.aborted; turn++) {
    const me = members.find(m => m.id === queue[0])!;
    queue.shift();
    run.who = me.id;
    const { rows } = await pool.query<GroupMessage>("SELECT * FROM lukas_gruppen_nachrichten WHERE gruppe_id=$1 ORDER BY id DESC LIMIT 30", [group.id]);
    let reply: string, failed = false;
    try { reply = (await speak(me, briefing(group.name, me, members, rows.reverse(), language), run.stop.signal)).trim(); }
    catch (err) {
      if (run.stop.signal.aborted) return;
      logger.warn({ group: group.id, agent: me.id, err: err instanceof Error ? err.message : "unknown" }, "Agent did not answer");
      reply = say.failed; failed = true;
    }
    if (run.stop.signal.aborted) return;
    // "-" means: nothing to add.
    if (!reply || /^[-–—.\s]*$/.test(reply)) { if (members.length > 1) continue; reply = say.failed; failed = true; }
    if (!await save(group.id, me, reply, failed)) return;
    if (!failed) for (const next of mentioned(reply, members)) if (next !== me.id && !queue.includes(next)) queue.push(next);
  }
}

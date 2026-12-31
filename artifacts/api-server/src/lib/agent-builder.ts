// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * What the operator sets up himself: agents with a name, a colour, an assignment and abilities.
 * Abilities are bundles of tools. Nobody has to know that reading a page takes three of them, and
 * no agent gets a tool that hires, repairs or reaches a foreign server (subagent-profiles.ts).
 */
import { pool } from "@workspace/db";
import { agentMessages as de, agentPurposes as purposesDe } from "../locales/de";
import { agentMessages as en, agentPurposes as purposesEn } from "../locales/en";
import { agentName, helperTools, SUBAGENTS, type SubagentId } from "./subagent-profiles";

export const COLOURS = ["eis", "lime", "minze", "gold", "koralle", "rose", "violett", "graphit"] as const;
export const PROFILES = ["fast", "general", "reasoning", "code"] as const;

export const ABILITIES = {
  web: ["web_search", "fetch_url", "browse_page"],
  memory: ["query_memory", "firmenwissen_lesen"],
  code: ["execute_command", "reset_sandbox"],
  github: ["github_list_repos", "github_read_path", "github_search_code"],
  numbers: ["lese_website_kennzahlen", "get_trading_stats", "read_usage"],
  mail: ["email_search", "email_read"],
  browser: ["browser_do", "browse_page"],
} as const satisfies Record<string, readonly string[]>;
export type Ability = keyof typeof ABILITIES;
const ability = (value: unknown): value is Ability => typeof value === "string" && Object.hasOwn(ABILITIES, value);

export const toolsFor = (abilities: readonly Ability[]): string[] => [...new Set(abilities.flatMap(a => [...ABILITIES[a]]))];
/** An ability counts when every tool of it is there. What is left over is shown as such. */
export function abilitiesOf(tools: readonly string[]): { abilities: Ability[]; other: string[] } {
  const abilities = (Object.keys(ABILITIES) as Ability[]).filter(a => ABILITIES[a].every(t => tools.includes(t)));
  const covered = new Set<string>(toolsFor(abilities));
  return { abilities, other: tools.filter(t => !covered.has(t)) };
}

type Row = {
  slug: string; name: string; prompt: string; tools: string[]; zweck: string | null; farbe: string; profil: string | null;
  vorschlaege: string[]; einsaetze: number; zuletzt_genutzt: Date | null;
};
export type Agent = {
  id: string; name: string; purpose: string; prompt: string; colour: string; profile: string | null;
  abilities: Ability[]; other: string[]; suggestions: string[]; builtIn: boolean; uses: number; lastUsed: string | null;
};

const own = (r: Row): Agent => ({
  id: r.slug, name: r.name, purpose: r.zweck ?? "", prompt: r.prompt, colour: r.farbe, profile: r.profil,
  ...abilitiesOf(helperTools(r.tools)), suggestions: r.vorschlaege, builtIn: false, uses: r.einsaetze,
  lastUsed: r.zuletzt_genutzt?.toISOString() ?? null,
});
/** The light of the basic roles. What else sets them apart is drawn by the dashboard (agent-look.ts). */
const LIGHT: Record<SubagentId, typeof COLOURS[number]> = {
  ideenpruefer: "violett", rechercheur: "eis", scraper: "minze", fehleranalyst: "koralle", coder: "lime",
  code_reviewer: "graphit", macher: "gold", analyst: "eis", texter: "rose",
};
const builtIn = (id: SubagentId, language: "de" | "en"): Agent => ({
  id, name: agentName(id, SUBAGENTS[id].name, language), purpose: (language === "en" ? purposesEn : purposesDe)[id], prompt: "", colour: LIGHT[id],
  profile: SUBAGENTS[id].profil ?? null, ...abilitiesOf(helperTools(SUBAGENTS[id].tools)), suggestions: [], builtIn: true, uses: 0, lastUsed: null,
});

export async function listAgents(language: "de" | "en"): Promise<Agent[]> {
  const { rows } = await pool.query<Row>("SELECT * FROM lukas_subagents ORDER BY zuletzt_genutzt DESC NULLS LAST, id DESC");
  return [...rows.map(own), ...(Object.keys(SUBAGENTS) as SubagentId[]).map(id => builtIn(id, language))];
}

const text = (value: unknown, max: number) => typeof value === "string" ? value.trim().slice(0, max) : "";
export const slugOf = (name: string) => name.toLowerCase()
  .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
  .normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "agent";

type Input = Record<"name" | "purpose" | "prompt" | "colour" | "profile" | "abilities" | "suggestions", unknown>;
function read(input: Partial<Input>, language: "de" | "en") {
  const say = language === "en" ? en : de;
  const name = text(input.name, 60), prompt = text(input.prompt, 6000);
  if (!name) throw new RangeError(say.nameMissing);
  if (!prompt) throw new RangeError(say.promptMissing);
  const abilities = Array.isArray(input.abilities) ? input.abilities : [];
  if (!abilities.every(ability)) throw new RangeError(say.unknownAbility);
  return {
    name, prompt, purpose: text(input.purpose, 300), abilities,
    colour: COLOURS.find(c => c === input.colour) ?? "eis",
    profile: PROFILES.find(p => p === input.profile) ?? null,
    suggestions: (Array.isArray(input.suggestions) ? input.suggestions : []).map(s => text(s, 200)).filter(Boolean).slice(0, 4),
  };
}

export async function buildAgent(input: Partial<Input>, language: "de" | "en"): Promise<Agent> {
  const a = read(input, language), base = slugOf(a.name);
  // "Lukas" takes part in groups under his own name, and the basic roles keep theirs.
  for (let n = 1; n < 100; n++) {
    const slug = n === 1 ? base : `${base}_${n}`;
    if (slug === "lukas" || slug === "user" || Object.hasOwn(SUBAGENTS, slug)) continue;
    const { rows } = await pool.query<Row>(
      `INSERT INTO lukas_subagents(slug, name, prompt, tools, zweck, farbe, profil, vorschlaege)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (slug) DO NOTHING RETURNING *`,
      [slug, a.name, a.prompt, JSON.stringify(toolsFor(a.abilities)), a.purpose || null, a.colour, a.profile, JSON.stringify(a.suggestions)]);
    if (rows[0]) return own(rows[0]);
  }
  throw new RangeError((language === "en" ? en : de).nameTaken);
}

/** Tools outside the abilities, which Lukas gave him in a chat, stay with him. */
export async function changeAgent(id: string, input: Partial<Input>, language: "de" | "en"): Promise<Agent | undefined> {
  const { rows: [before] } = await pool.query<Row>("SELECT * FROM lukas_subagents WHERE slug=$1", [id]);
  if (!before) return undefined;
  const now = own(before), a = read({ ...now, ...input }, language);
  const { rows: [after] } = await pool.query<Row>(
    `UPDATE lukas_subagents SET name=$2, prompt=$3, tools=$4, zweck=$5, farbe=$6, profil=$7, vorschlaege=$8 WHERE slug=$1 RETURNING *`,
    [id, a.name, a.prompt, JSON.stringify([...new Set([...toolsFor(a.abilities), ...now.other])]), a.purpose || null, a.colour, a.profile, JSON.stringify(a.suggestions)]);
  return after && own(after);
}

/** His goals go back to Lukas and wait there until the operator decides. */
export async function dismissAgent(id: string): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rowCount } = await client.query("DELETE FROM lukas_subagents WHERE slug=$1", [id]);
    if (rowCount) {
      await client.query("UPDATE lukas_goals SET agent=NULL, status=CASE WHEN status='active' THEN 'paused' ELSE status END, naechster_lauf=NULL WHERE agent=$1", [id]);
      await client.query("UPDATE lukas_gruppen SET mitglieder=mitglieder - $1::text WHERE mitglieder ? $1::text", [id]);
    }
    await client.query("COMMIT");
    return Boolean(rowCount);
  } catch (err) { await client.query("ROLLBACK").catch(() => {}); throw err; }
  finally { client.release(); }
}

/** The answer of the model is a suggestion for the form. Nothing is stored here. */
export function readDraft(answer: string) {
  const json = /\{[\s\S]*\}/.exec(answer)?.[0];
  let raw: Record<string, unknown>;
  try { raw = JSON.parse(json ?? ""); } catch { return undefined; }
  const name = text(raw.name, 60), prompt = text(raw.prompt, 6000);
  if (!name || !prompt) return undefined;
  return {
    name, prompt, purpose: text(raw.purpose, 300),
    abilities: (Array.isArray(raw.abilities) ? raw.abilities : []).filter(ability),
    colour: COLOURS.find(c => c === raw.colour) ?? "eis",
    suggestions: (Array.isArray(raw.suggestions) ? raw.suggestions : []).map(s => text(s, 200)).filter(Boolean).slice(0, 4),
  };
}

export async function draftAgent(idea: unknown, language: "de" | "en", signal?: AbortSignal) {
  const say = language === "en" ? en : de, wish = text(idea, 1500);
  if (!wish) throw new RangeError(say.ideaMissing);
  const [{ directRoute }, { callLukasModel }, { withUsageJob }] = await Promise.all([
    import("./ai/model-router"), import("./ai/model-client"), import("./usage-job"),
  ]);
  const reply = await withUsageJob("chat", undefined, () => callLukasModel({
    route: directRoute("fast"), quelle: "chat", tools: [], maxTokens: 1500, signal,
    messages: [
      { role: "system", content: say.draftPrompt(Object.keys(ABILITIES).join(", "), COLOURS.join(", ")) },
      { role: "user", content: wish },
    ],
  }));
  return readDraft(reply.content ?? "");
}

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

import { contextIndex, goalReferences, preferredSpace, originalPart, originalRequest } from "@workspace/lukas-core/agent/context-space";
import { memoryExcerpt } from "@workspace/lukas-core/agent/memory-relevance";
import { estimateTokens } from "@workspace/lukas-core/usage/work-budget";
import { styleDimensions, styleKeys } from "./conversation-style";
import type { Db } from "./db";
import { localEncode, type Encode } from "./memory-encoder";

export type Fact = { id: number; text: string };
type Candidate = Fact & { distance?: number; space?: string; goals?: number[] };
export type RecallBudget = { prompt: number; remaining: number };
type Context = { saving: boolean; free: boolean; hard: boolean; background: boolean; history: number };

export function recallBudget(question: string, context: Context): RecallBudget {
  const personal = /\b(?:mein\w*|unser\w*|erinner\w*|damals|früher|my|our|remember|previously)\b/i.test(question);
  const ceiling = context.saving ? 512 : context.background ? 1024 : context.free ? 1536 : 4096;
  const target = 640 + (personal ? 768 : 0) + (context.hard ? 2048 : 0) + Math.min(640, question.length);
  const pressure = 1 + Math.max(0, context.history - 3000) / 16000;
  const total = Math.max(384, Math.floor(Math.min(target, ceiling) / pressure));
  const prompt = Math.floor(total * 0.62);
  return { prompt, remaining: total - prompt };
}

// A bounded lexical path also works before the background encoder reaches a fact.
const aliases = [
  "mutter mama mutti mother mom mum", "vater papa vati father dad daddy",
  "hund hunde dog puppy", "katze katzen cat kitten", "beruf job arbeit occupation profession",
  "wohnort wohne wohnt zuhause hometown", "geburtstag birthday", "auto wagen car",
  "telefonnummer handynummer rufnummer phone", "rechnung invoice", "urlaub vacation holiday",
].map((line) => line.split(" "));
const stop = new Set("der die das mein meine meiner meinem meinen meines dein deine ich du mir mich sich ein eine einen was wo wie wann heißt heisst ist war mit und oder von noch nochmal bitte über wer welchen welche welcher für den dem hat habe hast dazu that the this what how where who when you your and was are is my our about with name".split(" "));

function concepts(query: string) {
  const words = [...new Set(query.slice(0, 2048).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])]
    .filter((w) => w.length >= 2 && w.length <= 48 && !stop.has(w)).slice(0, 16);
  return words.map((w) => aliases.find((group) => group.includes(w)) ?? [w]);
}

function searchExpression(groups: string[][]) {
  const tokens = new Set<string>();
  for (const word of groups.flat()) {
    // All terms come from the Unicode letter/digit whitelist. Prefixes handle e.g. Hund/Hundefutter.
    tokens.add(word.length >= 4 ? word + ":*" : word);
    if (word.length >= 7) tokens.add([...word].slice(0, 4).join(""));
  }
  return [...tokens].join(" | ");
}

function rank(facts: Candidate[], groups: string[][], recent: Set<number>, query: string, explicit: boolean) {
  const preferred = preferredSpace(query), goals = goalReferences(query);
  return facts.map((fact) => {
    const words: string[] = fact.text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
    const hits = groups.reduce((sum, group) => sum + Number(group.some((term) => words.some((word) =>
      term === word || Math.min(word.length, term.length) >= 4 && (term.startsWith(word) || word.startsWith(term))))), 0);
    const semantic = fact.distance === undefined ? 0 : Math.max(0, (154 - fact.distance) / 80);
    const space = fact.space ?? contextIndex(fact.text).contextSpace;
    const linked = goals.length > 0 && (fact.goals ?? goalReferences(fact.text)).some(id => goals.includes(id));
    const applicable = (!goals.length || linked) && (space !== "working" || linked || explicit || preferred === "working");
    const relevant = applicable && (hits > 0 || semantic > 0 || linked);
    const fresh = !goals.length && space === "personal" && recent.has(fact.id);
    // Stable preferences and explicit constraints break close ties, never create a match on their own.
    const important = /\b(?:immer|niemals|wichtig|bevorzug\w*|lieblings\w*|frist|deadline|prefer\w*|always|never|important)\b/i.test(fact.text);
    const score = Number(linked) * 3 + Number(space === preferred) + hits * 1.5 + semantic * 2 + Number(fresh) * 0.15 + Number(important) * 0.25;
    return { fact, score, include: relevant || fresh };
  }).filter((one) => one.include).sort((a, b) => b.score - a.score || b.fact.id - a.fact.id).map((one) => one.fact);
}

function pack(ranked: Candidate[], limit: number, query: string) {
  const facts: Fact[] = [];
  let used = 0;
  for (const row of ranked) {
    const { id } = row;
    const space = row.space ?? contextIndex(row.text).contextSpace;
    const prefix = space === "personal" ? "" : space === "document" ? `[document original:${id}] ` : `[${space}] `;
    let text = prefix + row.text;
    let cost = estimateTokens(`- [${id}] ${text}\n`);
    if (used + cost > limit && row.text.length > 300) {
      const excerpt = memoryExcerpt(query, row.text, Math.min(1200, limit - used));
      if (!excerpt) continue;
      text = prefix + excerpt;
      cost = estimateTokens(`- [${id}] ${text}\n`);
    }
    if (used + cost > limit) continue;
    facts.push({ id, text });
    used += cost;
  }
  return { facts, used };
}

async function signature(encode: Encode, text: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const bits = await Promise.race([
      encode([text.slice(0, 768)]),
      new Promise<undefined>((resolve) => { timer = setTimeout(() => resolve(undefined), 220); }),
    ]);
    return bits?.[0];
  } catch { return undefined; } finally { clearTimeout(timer); }
}

async function candidates(db: Db, account: string, query: string, includeRecent: boolean, encode: Encode, explicit = false) {
  const groups = concepts(query), expression = searchExpression(groups);
  const latest = (await db.query<Candidate & { indexed: boolean }>(
    "SELECT id::float8 AS id,text,context_space AS space,goal_refs AS goals,memory_bits IS NOT NULL AS indexed FROM facts WHERE account_id=$1 ORDER BY facts.id DESC LIMIT 5", [account])).rows;
  if (!latest.length) return { ranked: [], latest };
  const recent = new Set(includeRecent ? latest.slice(0, 3).map((row) => row.id) : []);
  const all = new Map<number, Candidate>(latest.map((row) => [row.id, row]));
  const indexed = latest.some((row) => row.indexed) || latest.length === 5;
  const trivial = /^(?:hi|hey|hallo|hello|danke|thanks|ok|okay|ja|nein|yes|no)[!. ]*$/i.test(query.trim());
  const vector = indexed && !trivial && query.trim().length >= 3 ? signature(encode, query) : undefined;
  const goals = goalReferences(query);
  if (goals.length) {
    const linked = await db.query<Candidate>(`SELECT id::float8 AS id,text,context_space AS space,goal_refs AS goals
      FROM facts WHERE account_id=$1 AND goal_refs && $2::int[] ORDER BY facts.id DESC LIMIT 64`, [account, goals]);
    for (const row of linked.rows) all.set(row.id, row);
  }
  if (expression) {
    const matches = await db.query<Fact>(`
      SELECT id::float8 AS id,text,context_space AS space,goal_refs AS goals FROM facts WHERE account_id=$1 AND to_tsvector('simple'::regconfig,text) @@ $2::tsquery
      ORDER BY ts_rank_cd(to_tsvector('simple'::regconfig,text),$2::tsquery) DESC,facts.id DESC LIMIT 128`, [account, expression]);
    for (const row of matches.rows) all.set(row.id, row);
  }
  const bits = await vector;
  if (bits) {
    // Exact distance for the recent window; probe indexed bands across the entire archive as well.
    const matches = await db.query<Required<Candidate>>(`
      WITH pool AS (
        (SELECT id,memory_bits FROM facts WHERE account_id=$1 ORDER BY id DESC LIMIT 1024)
        UNION ALL
        SELECT id,memory_bits FROM facts WHERE account_id=$1 AND memory_bits IS NOT NULL
          AND memory_bands(account_id,memory_bits) && memory_bands($1::uuid,$2::bit(384))
      ), nearest AS (
        SELECT id,min(bit_count(memory_bits # $2::bit(384)))::int AS distance FROM pool
        WHERE memory_bits IS NOT NULL GROUP BY id ORDER BY distance,id DESC LIMIT 96
      )
      SELECT f.id::float8 AS id,f.text,f.context_space AS space,f.goal_refs AS goals,n.distance FROM nearest n JOIN facts f ON f.id=n.id
      WHERE f.account_id=$1 AND n.distance < 154`, [account, bits]);
    for (const row of matches.rows) all.set(row.id, row);
  }
  return { ranked: rank([...all.values()], groups, recent, query, explicit), latest };
}

export async function recall(db: Db, account: string, query: string, budget: RecallBudget, context: Pick<Context,"saving" | "background">, encode: Encode = localEncode) {
  const { ranked, latest } = await candidates(db, account, query, !context.saving && !context.background, encode);
  const { facts, used } = pack(ranked, budget.prompt, query);
  budget.remaining += budget.prompt - used;
  // No count(*) per chat. Probe only until one more row than the bounded selection.
  const more = latest.length > facts.length || (latest.length === 5 && !!(await db.query(
    "SELECT 1 FROM facts WHERE account_id=$1 ORDER BY id DESC OFFSET $2 LIMIT 1", [account, facts.length])).rowCount);
  // Preserve the last setting in each category even if buried under years of other memories.
  const styleFacts = !latest.length || context.background ? [] : (await db.query<Fact>(`
    SELECT DISTINCT pref.id::float8 AS id,pref.text FROM unnest($2::text[]) AS dims(key)
    CROSS JOIN LATERAL (
      SELECT id,text FROM facts WHERE account_id=$1 AND context_space='personal' AND cardinality(style_keys)>0
        AND dims.key=ANY(style_keys) ORDER BY id DESC LIMIT 1
    ) pref ORDER BY 1`, [account, styleDimensions])).rows;
  return { facts, more, styleFacts };
}

export async function searchMemory(db: Db, account: string, query: string, budget: RecallBudget, encode: Encode = localEncode) {
  if (!query.trim() || budget.remaining < 8) return [];
  const request = originalRequest(query);
  if (request) {
    const { rows: [row] } = await db.query<Candidate>(`SELECT id::float8 AS id,text,context_space AS space
      FROM facts WHERE account_id=$1 AND id=$2`, [account, request.id]);
    if (!row || (row.space ?? contextIndex(row.text).contextSpace) !== "document") return [];
    for (let size = Math.min(2200, budget.remaining); size >= 2; size = Math.floor(size / 2)) {
      const text = originalPart(row.text, row.id, request.offset, size);
      if (!text) break;
      const used = estimateTokens(`- [${row.id}] ${text}\n`);
      if (used <= budget.remaining) {
        budget.remaining -= used;
        return [{ id: row.id, text }];
      }
    }
    return [];
  }
  const { ranked } = await candidates(db, account, query, false, encode, true);
  // Parallel helpers share the turn's remaining allowance. No await between reading and debiting.
  const { facts, used } = pack(ranked, Math.min(1536, budget.remaining), query);
  budget.remaining -= used;
  return facts;
}

export async function remember(db: Db, account: string, facts: string[]): Promise<number> {
  const input = facts.map((text, place) => {
    const { contextSpace, goalRefs } = contextIndex(text);
    return { text, place, space: contextSpace, goals: goalRefs, keys: contextSpace === "personal" ? styleKeys(text) : [] };
  });
  const saved = await db.query(
    `INSERT INTO facts(account_id,text,style_keys,managed,context_space,goal_refs)
      SELECT $1,t.text,t.keys,true,t.space,t.goals FROM (
        SELECT DISTINCT ON (lower(text)) text,place,keys,space,goals
        FROM jsonb_to_recordset($2::jsonb) AS u(text text,place int,keys text[],space text,goals int[]) ORDER BY lower(text),place
      ) t WHERE NOT EXISTS (SELECT 1 FROM facts f WHERE f.account_id=$1 AND md5(lower(f.text))=md5(lower(t.text)) AND lower(f.text)=lower(t.text))
      ORDER BY t.place ON CONFLICT DO NOTHING`, [account, JSON.stringify(input)]);
  return saved.rowCount!;
}

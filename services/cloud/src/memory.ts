// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

import { estimateTokens } from "@workspace/lukas-core/usage/work-budget";
import { styleDimensions, styleKeys } from "./conversation-style";
import type { Db } from "./db";
import { localEncode, type Encode } from "./memory-encoder";

export type Fact = { id: number; text: string };
type Candidate = Fact & { distance?: number };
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

function rank(facts: Candidate[], groups: string[][], recent: Set<number>) {
  return facts.map((fact) => {
    const words: string[] = fact.text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
    const hits = groups.reduce((sum, group) => sum + Number(group.some((term) => words.some((word) =>
      term === word || Math.min(word.length, term.length) >= 4 && (term.startsWith(word) || word.startsWith(term))))), 0);
    const semantic = fact.distance === undefined ? 0 : Math.max(0, (154 - fact.distance) / 80);
    const relevant = hits > 0 || semantic > 0;
    const fresh = recent.has(fact.id);
    // Stable preferences and explicit constraints break close ties, never create a match on their own.
    const important = /\b(?:immer|niemals|wichtig|bevorzug\w*|lieblings\w*|frist|deadline|prefer\w*|always|never|important)\b/i.test(fact.text);
    const score = hits * 1.5 + semantic * 2 + Number(fresh) * 0.15 + Number(important) * 0.25;
    return { fact, score, include: relevant || fresh };
  }).filter((one) => one.include).sort((a, b) => b.score - a.score || b.fact.id - a.fact.id).map((one) => one.fact);
}

function pack(ranked: Fact[], limit: number) {
  const facts: Fact[] = [];
  let used = 0;
  for (const { id, text } of ranked) {
    const cost = estimateTokens(`- [${id}] ${text}\n`);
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

async function candidates(db: Db, account: string, query: string, includeRecent: boolean, encode: Encode) {
  const groups = concepts(query), expression = searchExpression(groups);
  const latest = (await db.query<Fact & { indexed: boolean }>(
    "SELECT id::float8 AS id,text,memory_bits IS NOT NULL AS indexed FROM facts WHERE account_id=$1 ORDER BY facts.id DESC LIMIT 5", [account])).rows;
  if (!latest.length) return { ranked: [], latest };
  const recent = new Set(includeRecent ? latest.slice(0, 3).map((row) => row.id) : []);
  const all = new Map<number, Candidate>(latest.map((row) => [row.id, row]));
  const indexed = latest.some((row) => row.indexed) || latest.length === 5;
  const trivial = /^(?:hi|hey|hallo|hello|danke|thanks|ok|okay|ja|nein|yes|no)[!. ]*$/i.test(query.trim());
  const vector = indexed && !trivial && query.trim().length >= 3 ? signature(encode, query) : undefined;
  if (expression) {
    const matches = await db.query<Fact>(`
      SELECT id::float8 AS id,text FROM facts WHERE account_id=$1 AND to_tsvector('simple'::regconfig,text) @@ $2::tsquery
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
      SELECT f.id::float8 AS id,f.text,n.distance FROM nearest n JOIN facts f ON f.id=n.id
      WHERE f.account_id=$1 AND n.distance < 154`, [account, bits]);
    for (const row of matches.rows) all.set(row.id, row);
  }
  return { ranked: rank([...all.values()], groups, recent), latest };
}

export async function recall(db: Db, account: string, query: string, budget: RecallBudget, context: Pick<Context,"saving" | "background">, encode: Encode = localEncode) {
  const { ranked, latest } = await candidates(db, account, query, !context.saving && !context.background, encode);
  const { facts, used } = pack(ranked, budget.prompt);
  budget.remaining += budget.prompt - used;
  // No count(*) per chat. Probe only until one more row than the bounded selection.
  const more = latest.length > facts.length || (latest.length === 5 && !!(await db.query(
    "SELECT 1 FROM facts WHERE account_id=$1 ORDER BY id DESC OFFSET $2 LIMIT 1", [account, facts.length])).rowCount);
  // Preserve the last setting in each category even if buried under years of other memories.
  const styleFacts = !latest.length || context.background ? [] : (await db.query<Fact>(`
    SELECT DISTINCT pref.id::float8 AS id,pref.text FROM unnest($2::text[]) AS dims(key)
    CROSS JOIN LATERAL (
      SELECT id,text FROM facts WHERE account_id=$1 AND cardinality(style_keys)>0
        AND dims.key=ANY(style_keys) ORDER BY id DESC LIMIT 1
    ) pref ORDER BY 1`, [account, styleDimensions])).rows;
  return { facts, more, styleFacts };
}

export async function searchMemory(db: Db, account: string, query: string, budget: RecallBudget, encode: Encode = localEncode) {
  if (!query.trim() || budget.remaining < 8) return [];
  const { ranked } = await candidates(db, account, query, false, encode);
  // Parallel helpers share the turn's remaining allowance. No await between reading and debiting.
  const { facts, used } = pack(ranked, Math.min(1536, budget.remaining));
  budget.remaining -= used;
  return facts;
}

export async function remember(db: Db, account: string, facts: string[]): Promise<number> {
  const input = facts.map((text, place) => ({ text, place, keys: styleKeys(text) }));
  const saved = await db.query(
    `INSERT INTO facts(account_id,text,style_keys,managed)
      SELECT $1,t.text,t.keys,true FROM (
        SELECT DISTINCT ON (lower(text)) text,place,keys
        FROM jsonb_to_recordset($2::jsonb) AS u(text text,place int,keys text[]) ORDER BY lower(text),place
      ) t WHERE NOT EXISTS (SELECT 1 FROM facts f WHERE f.account_id=$1 AND lower(f.text)=lower(t.text))
      ORDER BY t.place ON CONFLICT DO NOTHING`, [account, JSON.stringify(input)]);
  return saved.rowCount!;
}

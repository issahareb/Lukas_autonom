// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { RATING } from "./experience-kind";
import { prepareMemoryQuery } from "./memory-relevance";
import { typedCorrection } from "./typed-corrections";
import { projectsInText } from "./project-aliases";
import { cleanKnowledge, privateKnowledgeAllowed } from "@workspace/lukas-core/agent/knowledge-privacy";
import { libLearningMessages as localizedCopy } from "../locales/de";
// Learn from observed outcomes without an extra model call. Context is
// deliberately coarse (domain, repository or program). Only repeated
// failures and current operator feedback belong in future prompts.
import { db } from "@workspace/db";
import { experiencesTable, type Experience } from "@workspace/db";
import { and, desc, eq, gte, ne, sql } from "drizzle-orm";
import { logger } from "./logger";

/*
 * What was being worked on? Deliberately rough. A URL with path and parameters would be a separate
 * key for each page — then there are never two experiences on the same thing and thus never a
 * teaching. The domain is the level at which something repeats itself: the same page behaves
 * tomorrow as today.
 */
export function extractToolContext(tool: string, inputValue: Record<string, unknown>): string {
  const domain = (value: unknown): string => {
    if (typeof value !== "string") return "";
    try {
      return new URL(value).hostname.replace(/^www\./, "");
    } catch {
      return "";
    }
  };

  if (tool === "browser_do") return String(inputValue.sitzung ?? "").slice(0, 60);
  if (tool === "browse_page" || tool === "fetch_url") return domain(inputValue.url);
  if (tool.startsWith("github_")) return String(inputValue.repo ?? inputValue.owner ?? "").slice(0, 60);
  if (tool === "execute_command" || tool === "execute_on_host") {
    // Only the program, not the arguments: "npm" is repeated, "npM run build --workspace=x" is not.
    return String(inputValue.command ?? "").trim().split(/\s+/)[0]?.slice(0, 40) ?? "";
  }
  if (tool === "send_sms" || tool === "ruf_an") return "";
  if (tool === "email_send") return domain(`mailto://${String(inputValue.to ?? "")}`) || "";
  if (tool.startsWith("mcp__")) {
    const rest = tool.slice("mcp__".length);
    const sep = rest.indexOf("__");
    return sep > 0 ? rest.slice(0, sep) : "";
  }
  return "";
}

/*
 * Is this tool result a failure? Tense, because a tool can do both: throw (then it's clear) OR
 * return a text that says the failure. "The page couldn't be used: ..." is a normal backup — and yet
 * a failure. Without this second case, the success rate would be consistently at 100%, and nothing
 * would be learned. Consciously conservative: in doubt, it is considered successful. A false
 * "failed" would be worse than a missed one — it would dissuade Lukas from something that works.
 */
import { isFailure } from "./tool-result";
export { isFailure, isFailure as istMisserfolg } from "./tool-result";

/** The first line of reason — more fits into no teaching. */
function reasonOff(result: string): string {
  return result.trim().split("\n")[0]?.slice(0, 200) ?? "";
}

/**
 * If you call for EVERY tool call and therefore never throw: a mistake in learning must not tip the
 * train.
 */
export async function recordExperience(input: {
  werkzeug: string;
  eingabe: Record<string, unknown>;
  ergebnis: string;
  gelungen?: boolean;
  conversationId?: number;
  episodeId?: number;
}): Promise<void> {
  if (!privateKnowledgeAllowed()) return;
  try {
    const succeeded = input.gelungen ?? !isFailure(input.ergebnis);
    await db.insert(experiencesTable).values({
      werkzeug: input.werkzeug.slice(0, 80),
      kontext: extractToolContext(input.werkzeug, input.eingabe),
      gelungen: succeeded,
      grund: succeeded ? "" : reasonOff(input.ergebnis),
      conversationId: input.conversationId ?? null,
      episodeId: input.episodeId ?? null,
    });
  } catch (err) {
    logger.debug({ err, werkzeug: input.werkzeug }, "Experience not taken");
  }
}

export type Lesson = {
  werkzeug: string;
  kontext: string;
  versuche: number;
  gelungen: number;
  quote: number;
  haeufigsterGrund: string;
};

/*
 * When is something a lesson? Not after the first failure. Once it fails means it may have been a
 * bad moment. From three attempts on the same thing, a pattern begins, and only then is it worth
 * spending the space in the prompt. And only if the quota is really bad. What works mostly doesn't
 * need to be told to anyone — it would be noise that grubs the real warnings.
 */
const MINIMUM_ATTEMPTS = 3;
const BAD_QUOTE = 0.5;
const WINDOW_DAYS = 30;

/**
 * What Lukas knows about his own experiments — aggregated, not told. Only failure comes back. A list
 * of what works would be long in the prompt: he realizes for himself that something works when it
 * works.
 */
/*
 * The count happens in TypeScript, not SQL. With GROUP BY, HAVING and mode() within group, this
 * would be one line less and much faster – but also no longer testable: a dummy can not execute a
 * Postgres unit, and exactly what Lukas experiences about himself is based on this calculation. With
 * a few thousand lines a month, the difference is not measurable anyway; the upper limit caps it.
 */
const AT_MOST_LINES = 4000;

function summarizeTogether(lines: Array<Pick<Experience, "werkzeug" | "kontext" | "gelungen" | "grund">>): Lesson[] {
  const after = new Map<string, { werkzeug: string; kontext: string; versuche: number; gelungen: number; gruende: Map<string, number> }>();

  for (const z of lines) {
    const key = `${z.werkzeug}\u0000${z.kontext}`;
    const entry = after.get(key) ?? {
      werkzeug: z.werkzeug,
      kontext: z.kontext,
      versuche: 0,
      gelungen: 0,
      gruende: new Map<string, number>(),
    };
    entry.versuche++;
    if (z.gelungen) entry.gelungen++;
    else if (z.grund) entry.gruende.set(z.grund, (entry.gruende.get(z.grund) ?? 0) + 1);
    after.set(key, entry);
  }

  return [...after.values()].map((e) => {
    let mostCommonReason = "";
    let highest = 0;
    for (const [reason, count] of e.gruende) {
      if (count > highest) {
        highest = count;
        mostCommonReason = reason;
      }
    }
    return {
      werkzeug: e.werkzeug,
      kontext: e.kontext,
      versuche: e.versuche,
      gelungen: e.gelungen,
      quote: e.versuche > 0 ? e.gelungen / e.versuche : 1,
      haeufigsterGrund: mostCommonReason,
    };
  });
}

/**
 * What Lukas knows about his own experiments — aggregated, not told. Only failure comes back. A list
 * of what works would be long in the prompt: he realizes for himself that something works when it
 * works.
 */
export async function badLessons(limitValue = 8): Promise<Lesson[]> {
  if (!privateKnowledgeAllowed()) return [];
  const since = new Date(Date.now() - WINDOW_DAYS * 24 * 3600 * 1000);
  const lines = await db
    .select({
      werkzeug: experiencesTable.werkzeug,
      kontext: experiencesTable.kontext,
      gelungen: experiencesTable.gelungen,
      grund: experiencesTable.grund,
    })
    .from(experiencesTable)
    .where(and(gte(experiencesTable.createdAt, since), ne(experiencesTable.werkzeug, RATING)))
    .limit(AT_MOST_LINES);

  return summarizeTogether(lines)
    .filter((l) => l.versuche >= MINIMUM_ATTEMPTS && l.quote < BAD_QUOTE)
    .sort((a, b) => a.quote - b.quote || b.versuche - a.versuche)
    .slice(0, limitValue);
}

/**
 * The block for the system prompt. Formulated for what it is: a count, not a prohibition. Lukas is to
 * conclude from this, disobey — a "you must not" would be a limit, and limits belong in policy.ts,
 * not in a learning note.
 */
export async function lessonsText(query = ""): Promise<string> {
  const [tools, corrections] = await Promise.all([
    toolLessonsText(),
    operatorCorrectionsText(6, query).catch(() => ""),
  ]);
  return [corrections, tools].filter(Boolean).join("\n\n");
}

/*
 * Operator evaluations — the only signal that doesn't come from Lukas himself. Tool experience tells
 * if something technically worked out. Only Operator knows if the answer was good. A thumb down with
 * a sentence ("too long", "I didn't ask," "price was wrong") is the most accurate correction there
 * is - and it was lost so far as the conversation ended. Filed in the same table as tool experiences
 * (tool "response") so that no migration is necessary.
 */
export { RATING };

export async function recordRating(input: {
  conversationId: number;
  messageId: number;
  gut: boolean;
  notiz?: string;
}): Promise<void> {
  if (!privateKnowledgeAllowed()) return;
  await db.insert(experiencesTable).values({
    werkzeug: RATING,
    kontext: `nachricht:${input.messageId}`,
    gelungen: input.gut,
    grund: correctionNote(input.notiz ?? ""),
    conversationId: input.conversationId,
  });
}

// An answer can be rated again after a reload. Decide which rating is current
// before filtering positive votes, empty notes or paused corrections. Otherwise
// an older negative note could come back when a user changes their mind.
function currentCorrections() {
  return and(
    eq(experiencesTable.werkzeug, RATING),
    eq(experiencesTable.gelungen, false),
    ne(experiencesTable.grund, ""),
    sql`${experiencesTable.createdAt} BETWEEN statement_timestamp() - interval '60 days' AND statement_timestamp()`,
    sql`EXISTS (
      SELECT 1 FROM lukas_messages AS reply
      WHERE reply.conversation_id = ${experiencesTable.conversationId}
        AND ${experiencesTable.kontext} = CASE reply.role WHEN 'assistant' THEN 'nachricht:' WHEN 'user' THEN 'eingabe:' END || reply.id::text
    )`,
    sql`NOT EXISTS (
      SELECT 1 FROM lukas_erfahrungen AS later
      WHERE later.werkzeug = ${RATING}
        AND later.kontext = ${experiencesTable.kontext}
        AND later.conversation_id = ${experiencesTable.conversationId}
        AND later.id > ${experiencesTable.id}
    )`,
  );
}

// Normalize only the copy used for learning. Keep audit entries separate.
function correctionNote(text: string): string {
  return cleanKnowledge(text.normalize("NFC").replace(/\s+/gu, " ").trim())
    .slice(0, 300).replace(/[\uD800-\uDBFF]$/, "");
}

/**
 * A correction typed in the chat counts like a thumbs-down with a note. It hangs on the operator's own
 * message, so rating a reply later does not remove it. Returns what was stored, for the chat to show.
 */
export async function recordTypedCorrection(input: { conversationId: number; messageId: number; content: string }) {
  if (!privateKnowledgeAllowed()) return null;
  const found = typedCorrection(input.content);
  const note = found ? correctionNote(found.note) : "";
  if (!found || !note) return null;
  const same = (await listReplyCorrections()).corrections.find(row => row.mode !== "paused" && row.note.toLowerCase() === note.toLowerCase());
  if (same) return same;
  const [row] = await db.insert(experiencesTable).values({
    werkzeug: RATING, kontext: `eingabe:${input.messageId}`, gelungen: false, grund: note,
    conversationId: input.conversationId, recallMode: found.mode,
  }).returning(correctionFields());
  return row ? publicCorrection(row) : null;
}

export type CorrectionMode = "recent" | "topic" | "paused";
const CORRECTION_WINDOW = 96;
function correctionFields() {
  return {
    id: experiencesTable.id,
    grund: experiencesTable.grund,
    mode: experiencesTable.recallMode,
    revision: experiencesTable.recallRevision,
    createdAt: experiencesTable.createdAt,
  };
}

function publicCorrection(row: Pick<Experience, "id" | "grund" | "createdAt"> & {mode: CorrectionMode; revision: number}) {
  return { id: row.id, note: correctionNote(row.grund), mode: row.mode, revision: row.revision, createdAt: row.createdAt.toISOString() };
}

export async function listReplyCorrections() {
  if (!privateKnowledgeAllowed()) return { corrections: [], more: false };
  const rows = await db.select(correctionFields())
    .from(experiencesTable)
    .where(currentCorrections())
    .orderBy(desc(experiencesTable.createdAt), desc(experiencesTable.id))
    .limit(CORRECTION_WINDOW + 1);
  return { corrections: rows.slice(0, CORRECTION_WINDOW).map(publicCorrection), more: rows.length > CORRECTION_WINDOW };
}

export async function setCorrectionRecall(id: number, mode: CorrectionMode, revision: number) {
  if (!privateKnowledgeAllowed()) return null;
  const [row] = await db.update(experiencesTable)
    .set({ recallMode: mode, recallRevision: sql`${experiencesTable.recallRevision} + 1` })
    .where(and(
      currentCorrections(),
      eq(experiencesTable.id, id),
      eq(experiencesTable.recallRevision, revision),
      ne(experiencesTable.recallMode, mode),
    ))
    .returning(correctionFields());
  if (!row || row.id !== id || row.mode !== mode || row.revision !== revision + 1) return null;
  return publicCorrection(row);
}

export async function operatorCorrectionsText(limitValue = 6, query = ""): Promise<string> {
  if (!privateKnowledgeAllowed() || !Number.isSafeInteger(limitValue) || limitValue <= 0) return "";
  // Management and recall share one window. An older note outside the list
  // cannot silently fill a slot when the operator pauses a recent note.
  const { corrections } = await listReplyCorrections();
  const task = query.slice(0, 4000);
  const terms = task.trim() ? prepareMemoryQuery(task) : null;
  const projects = projectsInText(task);
  // A shared word such as "invoice" is not authority to transfer customer
  // preferences. Only use project-specific notes for that single identity.
  const relevant = (note:string) => {
    if (!terms?.accepts(note)) return false;
    const owners = projectsInText(note);
    return !owners.length || (owners.length === 1 && projects.length === 1 && owners[0].id === projects[0].id);
  };
  const seen = new Set<string>();
  const unique = corrections.filter(({ note, mode }) => {
    if (mode !== "recent" && (mode !== "topic" || !relevant(note))) return false;
    if (projects.length && projectsInText(note).some(p=>!projects.some(t=>t.id===p.id))) return false;
    if (!note || seen.has(note)) return false;
    seen.add(note);
    return true;
  });
  if (!unique.length) return "";

  // Reserve at most two of the six slots for topical matches. With no
  // match, preserve the normal most-recent-first order and prompt budget.
  const limit = Math.min(6, limitValue);
  let selected = unique.slice(0, limit);
  if (terms && unique.length > limit) {
    const weight = terms.rarity(unique.map(row => row.note));
    const topical = unique
      .filter(row => relevant(row.note))
      .map(row => ({ row, score: terms.score(row.note, weight) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, Math.min(2, limit))
      .map(({ row }) => row);
    const keep = new Set([...new Set([...topical, ...unique])].slice(0, limit));
    selected = unique.filter(row => keep.has(row));
  }
  return (
    localizedCopy.operatorCorrectionsTextBetreiberGrossSCorrectionsLast +
    selected.map(z => `- ${z.createdAt.slice(0, 10)}: ${z.note}`).join("\n") +
    localizedCopy.operatorCorrectionsTextTakeSeriouslyHisDirectJudgment
  );
}

async function toolLessonsText(): Promise<string> {
  const lessons = await badLessons();
  if (lessons.length === 0) return "";

  const lines = lessons.map((l) => {
    const wo = l.kontext ? localizedCopy.woLines(`${l.kontext}`) : "";
    const onWhich = l.haeufigsterGrund ? ` — meist: ${l.haeufigsterGrund}` : "";
    return localizedCopy.linesToolLessonsAttemptsSucceeded(`${l.werkzeug}`, `${wo}`, `${l.gelungen}`, `${l.versuche}`, `${onWhich}`);
  });

  return (
    localizedCopy.toolLessonsTextWhatNotWorkedOwnAttempts(`${WINDOW_DAYS}`) +
    lines.join("\n") +
    localizedCopy.toolLessonsTextCountNotBanIfPlan +
    localizedCopy.toolLessonsTextChangeExactThingThatWas +
    localizedCopy.toolLessonsTextHasNotWorkedSoFar
  );
}

/** How many times has this gone wrong? For the hint on the train. */
export async function previousFailures(
  tool: string,
  inputValue: Record<string, unknown>,
): Promise<{ versuche: number; gelungen: number; grund: string }> {
  if (!privateKnowledgeAllowed()) return {versuche:0, gelungen:0, grund:""};
  const context = extractToolContext(tool, inputValue);
  const since = new Date(Date.now() - WINDOW_DAYS * 24 * 3600 * 1000);
  const lines = await db
    .select({
      werkzeug: experiencesTable.werkzeug,
      kontext: experiencesTable.kontext,
      gelungen: experiencesTable.gelungen,
      grund: experiencesTable.grund,
    })
    .from(experiencesTable)
    .where(
      and(
        eq(experiencesTable.werkzeug, tool),
        eq(experiencesTable.kontext, context),
        gte(experiencesTable.createdAt, since),
      ),
    )
    .limit(AT_MOST_LINES);

  const [lesson] = summarizeTogether(lines);
  return lesson
    ? { versuche: lesson.versuche, gelungen: lesson.gelungen, grund: lesson.haeufigsterGrund }
    : { versuche: 0, gelungen: 0, grund: "" };
}

/** For the dashboard and read_diagnostics: the last experiences in the raw state. */
export async function lastExperiences(limitValue = 50): Promise<Experience[]> {
  if (!privateKnowledgeAllowed()) return [];
  return db
    .select()
    .from(experiencesTable)
    .orderBy(desc(experiencesTable.createdAt))
    .limit(limitValue);
}

// Preserve the existing module API for consumers.
export { extractToolContext as kontextAus };
export { recordExperience as merkeErfahrung };
export type { Lesson as Lehre };
export { badLessons as schlechteLehren };
export { lessonsText as lehrenText };
export { RATING as BEWERTUNG };
export { recordRating as merkeBewertung };
export { operatorCorrectionsText as betreiberKorrekturenText };
export { previousFailures as bisherGescheitert };
export { lastExperiences as letzteErfahrungen };

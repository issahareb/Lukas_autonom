// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libSystemPromptMessages as localizedCopy } from "../locales/de";
import { workspaceChecks } from "./workspace-safety";
import { db } from "@workspace/db";
import { CACHE_SEPARATOR } from "./ai/cache-marker";
import { goalsTable, diaryTable } from "@workspace/db";
import { eq, desc } from "drizzle-orm";
import { chooseLukasPrompt } from "./lukas-prompt-selection";
import { getLukasStatus, DEFAULT_STATUS } from "./lukas-status";
import { getEmotionalContext, getCharacterContext } from "./emotion-engine";
import { lessonsText } from "./learning";
import { budgetHint } from "./daily-budget";
import { getProposalContext } from "./proposals";
import { logger } from "./logger";
import { withOperator, operatorFullName } from "./operator";
import { operatorSection } from "./profile-status";
import { ANSWER_FIGURES } from "./answer-figures";
import { authorHint } from "../../../../lib/lukas-core/src/author";

const CONTINUITY_PROMPT = localizedCopy.identityContinuityRulesNotTransactable;

function executionContext(): string {
  const execution = executionContextText();
  if (process.env.LUKAS_ISOLATED_WORKSPACE === "workspace") return execution;
  return execution + " In Personal chat, media export is a separate user action. Never use a shell, VPS or browser for media downloads. " +
    "For permitted media, suggest pasting one public HTTPS link or attaching one video and typing MP3, M4A or MP4 in the same draft. " +
    "The user must start the export and save the result. Do not claim a download succeeded or diagnose an SSH failure without evidence.";
}

function executionContextText(): string {
  if (process.env.LUKAS_ISOLATED_WORKSPACE === "workspace") {
    return "Only the isolated workspace is connected. Use mcp_call for its tools. " +
      "Group a few independent reads in one turn. Keep changes and dependent checks in order. " +
      "Prefer targeted excerpts and counts over repeated full dumps. Use lies_ergebnis for missing evidence in older results. " +
      "Use the listed skill paths. Check the interpreter and dependencies before relying on a script. " +
      "For research, verify each candidate against every required constraint using primary evidence. " +
      "Keep uncertain matches separate. A failed search is not proof of absence. " +
      "Verify deliverables in the workspace. Do not assume access to personal accounts, the host or other environments.";
  }
  /*
   * The same standard as in code-sandbox.ts. Here it said "e2b" — a backend that is no longer
   * supported there (it throws). So without a set variable, Lukas was told he was working in an E2B
   * sandbox while his commands were running in a Docker container on the droplet.
   */
  const backend = (process.env.LUKAS_EXECUTION_BACKEND ?? "docker").trim().toLowerCase();
  if (backend === "ssh") {
    return localizedCopy.executionContextTextExecutionEnvironmentExecuteCommandDirectly;
  }
  if (backend === "host") {
    return localizedCopy.executionContextTextImplementingEnvironmentExecuteCommandDirectly;
  }
  if (backend === "railway") {
    return "Railway runs each approved command in a fresh, offline, unprivileged Node.js sandbox. No persistent files, SSH or host access. Never put secrets in commands.";
  }
  if (backend && backend !== "docker") {
    return "Shell execution is unavailable. Do not retry commands or suggest changing SSH credentials.";
  }
  return localizedCopy.executionContextTextImplementingEnvironmentExecuteCommandRuns;
}

/*
 * `ohne ZieleUndDibuch` is for the autonomous run. Its order text contains the goals already in
 * detail (with description and status) and the last three diary entries. If you come here a second
 * time, it is twice in the same call — it is paid twice, and the model must rhyme, why.
 */
export async function buildSystemPrompt(
  userQuery?: string,
  opts: { ohneZieleUndTagebuch?: boolean; routingTask?: string; conversationId?: number | null; progressKey?: string; /** The surface draws charts and calculators. */ figures?: boolean } = {},
): Promise<string> {
  // A dedicated workspace keeps the shared instructions and host checks.
  // Never query personal accounts, goals, diary, mood or prior proposals.
  if (process.env.LUKAS_ISOLATED_WORKSPACE === "workspace") {
    const prompt = chooseLukasPrompt("");
    return withOperator(localizedCopy.buildSystemPromptCheckFactualClaimsJobItself(
      prompt.stabil, CONTINUITY_PROMPT, executionContext(), "",
      authorHint({betreiberName:null,privat:true}), CACHE_SEPARATOR,
      workspaceChecks(opts.routingTask ?? userQuery ?? ""),
      "", "", "", "", "", "", "", "", "", "",
    ));
  }
  const task = [userQuery, opts.routingTask].filter(Boolean).join(" ");
  const prompt = chooseLukasPrompt(task);
  // Keep the full credit, identity, safety and approval sections. Skip pending
  // code proposal text only on clearly unrelated, self-contained tasks.
  const proposalRelevant = !prompt.module.some(m => ["telefon","sms","email","video"].includes(m)) ||
    prompt.module.some(m => ["code","diagnose","team","autonomie"].includes(m)) ||
    /vorschl|proposal|revision|freigab|approval|änderung|patch|pull.request|\bpr\b|\b(das|dazu|diese[snmr]?|weiter|it|that|continue)\b|#\d/i.test(task);
  const shortVersion = opts.ohneZieleUndTagebuch === true;
  const needsGoals = !shortVersion && /ziel|plan|woche|priorit|fortschritt|aufgab/i.test(userQuery ?? "");
  const needsDiary = !shortVersion && /tagebuch|rückblick|recap|gestern|letzte.*woche/i.test(userQuery ?? "");
  // Only task-relevant memories enter the prompt. No second broad memory feed.
  // It asks for an embedding, the slowest step here, so it starts first and runs beside the rest.
  // Keep the original question together with the tail of long instructions
  // so semantic retrieval sees corrections and project references at the end.
  const full = opts.routingTask?.trim();
  const recallQuery = userQuery && full && full.startsWith(userQuery) && full.length > userQuery.length
    ? userQuery + "\n" + full.slice(Math.max(userQuery.length, full.length - 800))
    : userQuery;
  const recall = recallQuery
    ? import("./memory-retrieval")
        .then(({ memoryContextWithout }) =>
          memoryContextWithout(recallQuery, 6, new Set(), async () => {
            const { markExternalContent } = await import("./source-exposure");
            await markExternalContent(opts.conversationId, "external_memory_recall", opts.progressKey);
          }),
        )
        .then((block) =>
          block
            ? localizedCopy.catchRelevantContextRelevantKnowledgeNoticeEvidenceStatus(`${block}`)
            : "",
        )
        .catch((err) => {
          logger.warn({ err }, "Memory Retrieval Failed");
          return "";
        })
    : Promise.resolve("");
  const [
    statusRow,
    activeGoals,
    recentDiary,
    emotionalContext,
    characterContext,
    proposalContext,
    budget,
    lessons,
    skills,
  ] = await Promise.all([
    getLukasStatus(),
    needsGoals ? db.select().from(goalsTable).where(eq(goalsTable.status, "active")).limit(5) : Promise.resolve([]),
    needsDiary ? db.select().from(diaryTable).orderBy(desc(diaryTable.createdAt)).limit(1) : Promise.resolve([]),
    getEmotionalContext(),
    getCharacterContext(),
    proposalRelevant ? getProposalContext().catch(() => "") : Promise.resolve(""),
    /*
     * What he knows from his own experiments. What's different from everything else here: Memories,
     * goals, and diary are things that someone told him or wrote down himself. This is counted —
     * what actually worked out and what didn't. It's the only thing in the prompt that he can't come
     * up with, only failures, and only three attempts at a time, a list of what works would be long
     * and would bury the few lines that really change a little.
     */
    budgetHint().catch(() => ""),
    lessonsText(userQuery).catch((err) => {
      logger.warn({ err }, "Teachings not loaded");
      return "";
    }),
    // Only name + one sentence per shared skill; the manual gets skill_read if necessary.
    import("./skills").then((m) => m.skillPromptText()).catch(() => ""),
  ]);

  const status = statusRow ?? { ...DEFAULT_STATUS, updatedAt: new Date() };

  const relevantContext = await recall;

  const goalsContext = activeGoals.length > 0
    ? localizedCopy.goalsContextBuildActiveObjectives(`${activeGoals
        .map((g) => `- #${g.id} [${g.priority}] ${g.title}: ${g.progress?.slice(0, 400) ?? ""}${g.erledigtWenn ? localizedCopy.completionCriteria(`${g.erledigtWenn.slice(0, 200)}`) : ""}`)
        .join("\n")}`)
    : "";

  const diaryContext = recentDiary.length > 0
    ? localizedCopy.diaryContextBuildLastDaybookEntry(`${recentDiary[0].content.slice(0, 1200)}`)
    : "";

  /*
   * THE SEPARATE MARKET — and it's why the cache can even grab. Anthropic compares prefixes only to
   * set cache brands. So far, there was one, at the END of the whole system prompt. But it ends with
   * feelings, memories, budget, goals, diary — everything that changes between two messages. Thus,
   * the cached block was different for each new message, and the hit was: within ONE turn it grabbed
   * (the prompt is built once), between two messages NEVER. The approximately 11,600 tokens of soul,
   * continuity and tool list, which were byte-equal, were also paid each time. Everything changes
   * afterwards and is paid fresh — that's inevitable and right: it's the part that makes the answer
   * current. Whoever pulls something up here makes the cache worthless without it crashing anywhere
   * – that’s why it’s here and why it checks check-caching.mjs.
   */
  // The core remains stable for prompt caching, special instructions deliberately follow only AFTER
  // the separating mark.

  logger.info({ module: prompt.module, kernZeichen: prompt.stabil.length,
    spezialZeichen: prompt.dynamisch.length }, "Lukas Promptmodule selected");
  // Operator and author are in the stable part: they rarely change.
  return withOperator(localizedCopy.buildSystemPromptCheckFactualClaimsJobItself(`${prompt.stabil}`, `${CONTINUITY_PROMPT}`, `${executionContext()}${opts.figures ? "\n\n" + ANSWER_FIGURES : ""}`, `${operatorSection()}`, `${authorHint({ betreiberName: operatorFullName(), privat: true })}`, `${CACHE_SEPARATOR}`, `${workspaceChecks(opts.routingTask ?? userQuery ?? "")}${prompt.dynamisch ? "AUFGABENSPEZIFISCHE REGELN:\n" + prompt.dynamisch + "\n" : ""}`, `${emotionalContext.slice(0, 1000)}`, `${status.obsession.slice(0, 300)}`, `${characterContext ? `\n${characterContext.slice(0, 1200)}` : ""}`, `${proposalContext ? `\n${proposalContext.slice(0, 1500)}` : ""}`, `${skills ? `\n${skills}\n` : ""}`, `${budget ? `\n${budget}\n` : ""}`, `${lessons ? `\n${lessons.slice(0, 2600)}\n` : ""}`, `${goalsContext}`, `${diaryContext}`, `${relevantContext}`));
}

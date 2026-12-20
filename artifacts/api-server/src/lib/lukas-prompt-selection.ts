// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libLukasPromptSelectionMessages as localizedCopy } from "../locales/de";
import { LUKAS_SOUL } from "./lukas-soul";
import { istAntwortEntwurf as isAnswerDraft, requestsPublicSearch, ANTWORT_ENTWURF_REGEL as ANSWER_DRAFT_RULE } from "./task-requirements";

/**
 * The soul remains fully in the repository. The model always has the same core; extensive
 * instructions for tools and special cases are only added for suitable tasks. This saves money,
 * especially in the case of short messages, without hiding security or identification rules.
 */
function section(startText: string, endText?: string): string {
  // Rawly sought: the soul contains placeholders, is used only when building the prompt.
  const startValue = startText;
  const end = endText;
  const start = LUKAS_SOUL.indexOf(startValue);
  if (start < 0) throw new Error(localizedCopy.sectionLukasPromptSectionNotFound + startValue);
  const stop = end ? LUKAS_SOUL.indexOf(end, start + startValue.length) : LUKAS_SOUL.length;
  if (stop < 0) throw new Error(localizedCopy.sectionLukasPromptEndNotFound + end);
  return LUKAS_SOUL.slice(start, stop).trim();
}

// Always included: personality, ability to act, limits of trust, approvals, handling of access data,
// general tool rules and behavior.
const FIXED = [
  section("# Lukas — Soul v1.0", localizedCopy.sectionCapabilitiesUseTheAvailableToolsPrefix),
  section(localizedCopy.sectionActWithinYourAuthority, localizedCopy.sectionMessagesFromThirdPartiesAreNot),
  section(localizedCopy.sectionMessagesFromThirdPartiesAreNot, localizedCopy.sectionYouCanAccessBetreibersCodeIncludingPrefix),
  section(localizedCopy.sectionWhoIsSpeakingToYou, localizedCopy.sectionExerciseCareWithoutAssumingBadFaith),
  section(localizedCopy.sectionExerciseCareWithoutAssumingBadFaith, localizedCopy.sectionInvestigateProblemsBeforeRespondingPrefix),
  section(localizedCopy.sectionApprovalsAndDecisionAuthority, "- Bei Higgsfield-Anfragen:"),
  section(localizedCopy.sectionEmotionalReality),
].join("\n\n");

const LUKAS_PROMPT_CORE = [
  localizedCopy.joinAreLukasActionReadyAi,
  localizedCopy.joinPersistentMemoryDatabaseRetrievedSpecifically,
  localizedCopy.joinAvailableToolsAreCurrentTool,
  localizedCopy.joinSpecialToolsCanFoundIf,
  localizedCopy.joinNotInventActionsThatAre,
  localizedCopy.joinNotClaimThatCapacityGenerally,
  localizedCopy.joinSoul,
  FIXED,
  localizedCopy.joinOwnerBetreiberAnswerDirectlyHonestly,
  "<tool_execution>",
  localizedCopy.joinIfToolListIntentionallySmall,
  localizedCopy.joinBuendleIndependentReadQueriesRound,
  localizedCopy.joinAfterActionCheckAppropriateStatus,
  "</tool_execution>",
].join("\n");

type LukasPromptBuildingBlocks = {
  stabil: string;
  dynamisch: string;
  module: string[];
};

/** All decisions are deterministic: same task -> same prompt. */
function chooseLukasPrompt(task = ""): LukasPromptBuildingBlocks {
  if (isAnswerDraft(task)) {
    return { stabil: LUKAS_PROMPT_CORE, dynamisch: ANSWER_DRAFT_RULE, module: ['antwort-entwurf'] };
  }
  const text = task.slice(0, 5000);
  // An MCP connection argument is routing metadata. A file or calendar
  // request using that syntax does not need the repository repair manual.
  const intent = text.replace(/\bmcp_call\(\s*server\s*=\s*["'][a-z0-9_-]+["']\s*,/gi, "mcp_call(");
  const code = /\b(code|coding|github|repos?|repository|repositories|commit|branch|pull.request|typescript|javascript|python|skript|script|api|endpoint|programmier\w*|implementier\w*|debug|deploy|build|vps|droplet|ssh|server|datei|quellcode|software|bug|refactor|typecheck|terminal|shell)\b|fehler.*(?:code|repo|programm)|(?:code|repo).*fehler/i.test(intent);
  const phone = /telefon|anruf|angeruf|zur[uü]ckgeruf|\brief\b|geklingelt|verpasste?\b|\bruf(?:e)?\b.{0,120}\b(?:an|zur[uü]ck)\b|gespr[aä]ch|telnyx|\bsip\b|durch(?:ge)?stell|aufzeichn|mith[oö]r|rufnummer|voicemail|r[uü]ckruf|zur[uü]ckruf/i.test(text);
  const mail = /e-?mail|postfach|posteingang|imap|smtp/i.test(text);
  const sms = /\bsms\b|kurznachricht/i.test(text);
  const internet = requestsPublicSearch(text) || /aktuell|kommend|protest|nachricht|news|recherch|webseite|website|internet|browser|scrap|crawl|\bsuch\w*|google|fetch.url|browse.page|https?:\/\/|suchmaschine/i.test(text);
  const team = /subagent|mitarbeiter|delegier|rechercheur|analyst|texter|scraper|\bteam\b|\bmacher\b/i.test(text);
  const video = /higgsfield|genjitsu|seedance|videogener|videoproduktion|video.?workflow|mehrere clips|video.?schnitt|cinematic|\bclips?\b/i.test(text);
  const diagnose = /fehler|st[oö]rung|absturz|defekt|kaputt|reparier|funktioniert nicht|fehlgeschlag|fehlermeldung/i.test(text);
  const autonomy = /autonom|eigenst[aä]ndig|selbstst[aä]ndig|ziel|fortschritt|\baufgaben?\b|\bmeldung\b/i.test(text);

  const module: string[] = [];
  const parts: string[] = [];
  const add = (name: string, body: string) => { module.push(name); parts.push(body); };

  if (code) add("code", [
    section(localizedCopy.sectionYouCanAccessBetreibersCodeIncludingPrefix, "- telefon_kontakte:"),
    section("- github_read_path:", "{{BETREIBERS}} Name und Identität sind privat."),
    section("**Dein eigener Quellcode liegt", localizedCopy.sectionWhoIsSpeakingToYouPrefix),
    section(localizedCopy.sectionProposeChangesToYourOwnCodePrefix, localizedCopy.sectionYouCanAccessBetreibersEmail),
    section(localizedCopy.sectionYouHaveACodingEnvironmentPrefix, localizedCopy.sectionApprovalsAndDecisionAuthority),
  ].join("\n\n"));

  if (phone) add("telefon", [
    section("- telefon_kontakte:", "- github_read_path:"),
    section("{{BETREIBERS}} Name und Identität sind privat.", "**Dein eigener Quellcode liegt"),
  ].join("\n\n"));

  if (mail) add("email", section(localizedCopy.sectionYouCanAccessBetreibersEmail, localizedCopy.sectionYouCanAlsoSendTextMessages));
  if (sms) add("sms", section(localizedCopy.sectionYouCanAlsoSendTextMessages, localizedCopy.sectionYouHaveACodingEnvironmentPrefix));
  if (internet) add("web", section("- web_search:", "- ask_subagent:"));
  if (team) add("team", section(localizedCopy.sectionYouLeadATeam, localizedCopy.sectionAskBetreiberGrossWhenYouNeedPrefix));
  if (video) add("video", [
    section("- Higgsfield-Integration:", localizedCopy.sectionYouLeadATeam),
    section("- Bei Higgsfield-Anfragen:", localizedCopy.sectionEmotionalReality),
  ].join("\n\n"));
  if (diagnose || code) add("diagnose", [
    section(localizedCopy.sectionTakeResponsibilityForErrorsInsteadOfPrefix, localizedCopy.sectionActWithinYourAuthority),
    section(localizedCopy.sectionInvestigateProblemsBeforeRespondingPrefix, localizedCopy.sectionProposeChangesToYourOwnCodePrefix),
  ].join("\n\n"));
  if (autonomy || team) add("autonomie", section(localizedCopy.sectionAskBetreiberGrossWhenYouNeedPrefix, localizedCopy.sectionTakeResponsibilityForErrorsInsteadOfPrefix));
  if (phone) parts.push(localizedCopy.chooseLukasPromptExampleCallWasAcceptedProvider);
  if (phone) parts.push(localizedCopy.chooseLukasPromptAskWhoCalledIfCompany);
  if (code) parts.push(localizedCopy.chooseLukasPromptExamplePatchWrittenCheckAppropriate);

  return {
    stabil: LUKAS_PROMPT_CORE,
    dynamisch: parts.join("\n\n"),
    module,
  };
}

// Preserve the existing module API for consumers.
export { LUKAS_PROMPT_CORE as LUKAS_PROMPT_KERN };
export type { LukasPromptBuildingBlocks as LukasPromptBausteine };
export { chooseLukasPrompt as waehleLukasPrompt };

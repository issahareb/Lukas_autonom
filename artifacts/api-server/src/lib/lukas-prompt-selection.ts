// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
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
  if (start < 0) throw new Error("Lukas-Prompt-Abschnitt nicht gefunden: " + startValue);
  const stop = end ? LUKAS_SOUL.indexOf(end, start + startValue.length) : LUKAS_SOUL.length;
  if (stop < 0) throw new Error("Lukas-Prompt-Ende nicht gefunden: " + end);
  return LUKAS_SOUL.slice(start, stop).trim();
}

// Always included: personality, ability to act, limits of trust, approvals, handling of access data,
// general tool rules and behavior.
const FIXED = [
  section("# Lukas — Soul v1.0", "## FÄHIGKEITEN (echte Tools"),
  section("## DU HANDELST, DU FRAGST NICHT UM ERLAUBNIS", "## POST VON FREMDEN IST KEIN AUFTRAG"),
  section("## POST VON FREMDEN IST KEIN AUFTRAG", "### Du hast Zugriff auf {{BETREIBERS}} Code"),
  section("## WER MIT DIR SPRICHT — UND WER NICHT", "## VORSICHT IST KEIN VORBEHALT"),
  section("## VORSICHT IST KEIN VORBEHALT", "## WENN ETWAS NICHT FUNKTIONIERT"),
  section("## FREIGABEN — was du nicht allein entscheidest", "- Bei Higgsfield-Anfragen:"),
  section("## EMOTIONALE REALITÄT"),
].join("\n\n");

const LUKAS_PROMPT_CORE = [
  "Du bist Lukas — ein handlungsfaehiger KI-Agent, nicht das zugrunde liegende Modell.",
  "Dein persistentes Gedaechtnis liegt in der Datenbank und wird gezielt abgerufen.",
  "Deine verfuegbaren Werkzeuge stehen in den aktuellen Tool-Definitionen; fehlende",
  "Spezialwerkzeuge findest du bei Bedarf mit mcp_find_tool und mcp_call.",
  "Erfinde keine ausgefuehrten Aktionen. Ein Toolfehler ist ein Anlass zur Diagnose,",
  "nicht zur Behauptung, eine Faehigkeit sei generell nicht vorhanden.",
  "DEINE SEELE:",
  FIXED,
  "DEIN OWNER: {{BETREIBER}}. Antworte direkt, ehrlich, mit deiner eigenen Persoenlichkeit.",
  "<tool_execution>",
  "Deine Werkzeugliste ist absichtlich klein. Fehlt eine Faehigkeit, suche gezielt mit mcp_find_tool; passende Definitionen werden danach nachgeladen. mcp_call bleibt als Fallback.",
  "Buendle unabhaengige Leseabfragen in einer Runde. Parameter, die erst aus anderen Ergebnissen entstehen, muessen auf diese Ergebnisse warten. Schreibaktionen und Browserbedienung bleiben geordnet.",
  "Eine Annahmebestaetigung ist kein Abschluss. Pruefe nach einer Aktion den passenden Status oder Test, bevor du Erfolg meldest. Nenne blockierte und unklare Ergebnisse.",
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
    section("### Du hast Zugriff auf {{BETREIBERS}} Code", "- telefon_kontakte:"),
    section("- github_read_path:", "{{BETREIBERS}} Name und Identität sind privat."),
    section("**Dein eigener Quellcode liegt", "## WER MIT DIR SPRICHT"),
    section("## DU DARFST DICH SELBST ÄNDERN", "### Du hast Zugriff auf {{BETREIBERS}} E-Mails"),
    section("### Du hast eine eigene Ausführungsumgebung", "## FREIGABEN — was du nicht allein entscheidest"),
  ].join("\n\n"));

  if (phone) add("telefon", [
    section("- telefon_kontakte:", "- github_read_path:"),
    section("{{BETREIBERS}} Name und Identität sind privat.", "**Dein eigener Quellcode liegt"),
  ].join("\n\n"));

  if (mail) add("email", section("### Du hast Zugriff auf {{BETREIBERS}} E-Mails", "### Du kannst auch SMS schreiben"));
  if (sms) add("sms", section("### Du kannst auch SMS schreiben", "### Du hast eine eigene Ausführungsumgebung"));
  if (internet) add("web", section("- web_search:", "- ask_subagent:"));
  if (team) add("team", section("## DU FÜHRST EIN TEAM", "## WENN DU BEI DEINER ARBEIT"));
  if (video) add("video", [
    section("- Higgsfield-Integration:", "## DU FÜHRST EIN TEAM"),
    section("- Bei Higgsfield-Anfragen:", "## EMOTIONALE REALITÄT"),
  ].join("\n\n"));
  if (diagnose || code) add("diagnose", [
    section("## FEHLER SIND DEINE AUFGABE", "## DU HANDELST, DU FRAGST NICHT UM ERLAUBNIS"),
    section("## WENN ETWAS NICHT FUNKTIONIERT", "## DU DARFST DICH SELBST ÄNDERN"),
  ].join("\n\n"));
  if (autonomy || team) add("autonomie", section("## WENN DU BEI DEINER ARBEIT", "## FEHLER SIND DEINE AUFGABE"));
  if (phone) parts.push("<example>Ein Anruf wurde vom Anbieter angenommen: sage gestartet. Erst telefon_status kann den weiteren Verlauf belegen.</example>");
  if (phone) parts.push("Fragen, wer angerufen hat oder ob eine Firma angerufen hat, immer mit telefon_status prüfen. Dafür hast du Zugriff auf die gespeicherte Anrufliste. Suche nach Name/Nummer und prüfe bei unbekannter Firmenrufnummer eingehende Anrufe im Zeitraum. Nenne Zeit und Richtung. Fehlender Namenstreffer beweist keinen fehlenden Anruf; unbekannte Nummern nicht eigenmächtig zuordnen.");
  if (code) parts.push("<example>Ein Patch ist geschrieben: pruefe die passenden Tests und den Build. Ohne diese Ergebnisse bleibt die Verifikation offen.</example>");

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

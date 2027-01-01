// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { requestsFormFill } from "@workspace/lukas-core/model/task-demand";
import { isCheckFollowup } from "@workspace/lukas-core/agent/follow-up";
import { omitSmsSend, parseSmsStatusQuestion } from "./sms-status-question";
import { fileOnlyWorkspace, WorkspaceExitError, workspaceSchema } from "./workspace-tools";
import type OpenAI from "openai";
import { inputOnlyDraft, isAnswerDraft, requestsPublicSearch } from "./task-requirements";

const WEBSITE_METRICS = /aufrufzahl|\baufrufe\b|seitenaufruf|besucher|pageviews?|scrolltiefe|verweildauer|analytics|website.{0,30}(?:statistik|kennzahl|traffic)|(?:statistik|kennzahl|traffic).{0,30}website/i;
// Routing hints only. Permission and approval checks still apply.
const INBOX = /\binbox\b|\b(?:my|our)\s+(?:e-?mails?|messages)\b/i;
const INQUIRIES = /\b(?:customer|client|sales)\s+(?:[ie]nquir(?:y|ies)|requests?)\b/i;
const COMPANY = /\b(?:our|company|internal)\s+(?:price\s*lists?|pricing|services|company knowledge|knowledge base)\b/i;
// Distinguish an operation inside a UI from reading its public page.
// A locator or person mentioned in an instruction is not an approval.
const PORTAL = /\b(?:[\p{L}-]*portal|webanwendung|webapp|dashboard|kundenmaske|web app)\b/iu;
const UI_ACTION = /\b(?:klick\w*|tipp\w*|wähl\w*|waehl\w*|auswähl\w*|auswaehl\w*|markier\w*|trag[e]?\b.{0,80}\bein|vor(?:merk|gemerk)\w*|merk[e]?\b.{0,100}\bvor|buch\w*|reservier\w*|füll\w*|fuell\w*|click|tap|type|select|fill|book|reserve|submit|flag|mark)\b/i;
const READ_ONLY = /\b(?:nur (?:lesen|ansehen|prüfen|erklären|beschreiben)|keine (?:Aktionen|Änderungen|Buchung|Vormerkung)|read[ -]only|do not (?:change|click|submit|book|mark|reserve)|don't (?:change|click|submit|book|mark|reserve))\b/i;
const GROUPS: Array<[RegExp, string[]]> = [
  [/\b(?:weather|rain forecast|temperature (?:in|for))\b/i, ["web_search"]],
  [/\b(?:click|tap|type|fill|select|submit|sign in|log in)\b.{0,90}\b(?:browser|page|button|form|field|website)\b|\b(?:browser|page|website)\b.{0,90}\b(?:click|tap|type|fill|select|submit|sign in|log in)\b/i, ["browser_do"]],
  [INBOX, ["email_search", "email_read"]],
  [/\bsend\b.{0,60}\be-?mail\b|\be-?mail\s+(?:this|it|the report)\s+to\b/i, ["email_send"]],
  [/\b(?:(?:missed|incoming|outgoing|recent) calls?|call history|phone status)\b/i, ["telefon_status"]],
  [/\bcall[ -]?backs?\b/i, ["rueckruf_status"]],
  [/\b(?:schedule|book|arrange|plan)\b.{0,50}\bcall[ -]?back\b|\bcall me back\b/i, ["plane_rueckruf"]],
  [/\b(?:cancel|remove)\b.{0,50}\bcall[ -]?back\b/i, ["storniere_rueckruf"]],
  [INQUIRIES, ["lese_anfragen"]],
  [COMPANY, ["firmenwissen_lesen"]],
  [/^(?:(?:please|can you|could you)\s+)?(?:remember|save in memory|keep in mind)\s+(?:my|that|this|our|I)\b/i, ["save_memory"]],
  [/\b(?:what (?:do you|can you) (?:remember|know)|recall|remember about|my preferences)\b/i, ["query_memory"]],
  [/\b(?:schedule|create|generate|send|run|prepare)\b.{0,90}\b(?:every (?:weekday|day|week|month|morning|evening|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|daily|weekly|monthly)\b/i, ["plane_dauerauftrag", "schedule_goal"]],
  // Registering, signing in and ordering happen in the browser, with what the wallet holds.
  [/\b(?:konto|account|profil)\b.{0,50}\b(?:erstell|anleg|eröffn|eroeffn|registrier)|\b(?:erstell|leg|eröffn|eroeffn|registrier|mach)\w*\b.{0,50}\b(?:konto|account)\b|\bregistriere?n?\s+(?:mich|dich|uns)\b|\b(?:create|open|register|set up|make)\b.{0,50}\baccount\b|\bsign\s+(?:me |us )?up\b/i, ["browser_do", "wallet"]],
  [/\b(?:melde?|logge?)\s+dich\b.{0,60}\b(?:an|ein)\b|\b(?:log|sign)\s+(?:in|into)\b/i, ["browser_do", "wallet"]],
  [/\b(?:bestelle?n?|kaufe?n?|bezahle?n?)\b.{0,80}\b(?:bei|beim|auf|im|online|shop|karte)\b|\b(?:order|buy|purchase|pay)\b.{0,80}\b(?:from|at|on|online|shop|card)\b/i, ["browser_do", "wallet"]],
  [/\bwallet\b|\b(?:passw[oö]rt(?:er|en)?|anmeldedaten|zugangsdaten|kreditkarten?|lieferadresse|passwords?|credit card|shipping address)\b/i, ["wallet"]],
  [/browser_uebergabe|browser.*(?:[uü]bernehm|[uü]bergeb|steuer)|(?:[uü]bergib|[uü]bergeb|\bgib|\bgive|\bhand|\btake)\b.{0,60}\bbrowser|captcha/i, ["browser_do", "browser_uebergabe"]],
  [/frage_betreiber|r[uü]ckfrag|frage? mich|entscheidungsfrage|auswahlfenster/i, ['frage_betreiber']],
  [WEBSITE_METRICS, ["lese_website_kennzahlen", "website_diagnose"]],
  [/website.{0,40}(?:diagnos|auswert|verbesser|analysier|abspr[iu]ng|ausstieg)|(?:diagnos|auswert|verbesser|analysier).{0,40}website|\b(?:diagnose|analy[sz]e|improve)\b.{0,40}\b(?:web)?site\b/i, ["website_diagnose", "lese_website_kennzahlen"]],
  // His own notices in the inbox. "Sag mir Bescheid" and "melde dich" are something else.
  [/\bmeldung(?:en)?\b|tagesbericht|\b(?:notices?|notifications?|daily report)\b/i, ["lese_meldungen"]],
  [/anfrag|interessent|kunden?anliegen|leads?\b|eingegangen|eingänge|eingange|telefonnotiz|gesprächsnotiz|gespraechsnotiz|(?:anruf|telefonat).*(?:gesagt|wollt|anliegen)|(?:gesagt|wollt|anliegen).*(?:anruf|telefonat)/i, ["lese_anfragen"]],
  [/such|recherch|aktuell|quelle|preis|kostet|internet|öffnungszeit|kommend|protest|news|wetter|ceo|präsident|\bmorgen\b|\bheute\b/i, ["web_search"]],
  [/https?:|webseite|website|fetch|url|link/i, ["fetch_url"]],
  [/browser|scrap|crawl|render|seite.*(?:öffn|oeffn|anseh|les)/i, ["browse_page"]],
  // A film about a company or product, made from its website.
  [/\bmotion[- ]?(?:video|design|graphic|clip|film)|\b(?:werbe|erklär|erklaer|produkt|image|promo|launch|teaser)-?(?:video|film|clip|spot)|\b(?:product|explainer|promo(?:tional)?|launch|marketing|advertising|teaser) (?:video|film|clip|spot)\b|\b(?:video|film|clip|reel|spot)s?\b.{0,80}\b(?:für|über|aus|von|zur?|zum|for|about|from)\b.{0,60}(?:https?:|www\.|webseite|website|homepage|firma\b|unternehmen|company|produkt|product)/i, ["motion_video"]],
  [/browser.*(?:bedien|klick|tipp|anmeld|login|formular)|(?:klick|tipp|anmeld|login|formular).*browser/i, ["browser_do"]],
  [/\brepo(?:s|sitor(?:y|ies))?\b|package\.json|quellcode|programmier|build|typecheck|skript|python|javascript|typescript|implement|debug|reparier|\.(?:tsx?|jsx?|py)\b/i, ["github_list_repos", "github_read_path", "github_search_code"]],
  [/(?:vorschl(?:ag|äge|aege)|proposal|#\s*\d+|prüf.{0,12}werkzeuge|check.{0,12}tools)/i, ["read_code_proposal"]],
  [/implement|programmier|debug|reparier|behebe|refactor|deploy|(?:schreib|erstell|änder|aender|bau).*?(?:code|skript|repo|typescript)|(?:führ|fuehr).*?(?:test|build|befehl)/i, ["execute_command", "propose_code_change", "fix_error"]],
  [/mail|postfach|posteingang/i, ["email_search", "email_read"]],
  [/(?:schreib|sende|schick|versend).*?(?:mail|e-mail)|(?:mail|e-mail).*?(?:sende|schick|versend)/i, ["email_send"]],
  [/telefon|anruf|angeruf|zur[uü]ckgeruf|durchgestellt|rufnummer|\brief\b|geklingelt|verpasste?\b|gespräch|gespraech|\bkontakte?\b|\bruf(?:e)?\b.{0,120}\ban\b/i, ["telefon_status", "telefon_kontakte"]],
  [/telefon\w*.{0,60}(?:einricht|anbind|verbind|konfigur)|(?:einricht|anbind).{0,60}telefon|telnyx|twilio/i, ["telefon_einrichtung"]],
  [/\banrufen\b|\bruf(?:e)?\b.*\ban\b|starte.*anruf/i, ["ruf_an"]],
  [/r[uü]ckruf|zur[uü]ckruf|\bruf(?:e)?\b.{0,120}\bzur[uü]ck\b/i, ["rueckruf_status"]],
  [/\b(?:plane?|terminier\w*)\b.*r[uü]ckruf|\bruf(?:e)?\b.{0,120}\bzur[uü]ck\b|\b(?:in|um)\b.*zur[uü]ckrufen/i, ["plane_rueckruf"]],
  [/(?:stornier|absag|abbrechen).*r[uü]ckruf|r[uü]ckruf.*(?:stornier|absag|abbrechen)/i, ["storniere_rueckruf"]],
  [/fl[uü]ster|whisper|(?:sag|hinweis).*?(?:telefon|gespr[aä]ch|anruf)/i, ["telefon_hinweis"]],
  [/\bziele?\b|\bplan\b|\bplane\b|aufgab|fortschritt/i, ["create_goal", "update_goal"]],
  [/\bziele?\b.{0,80}\b(?:setz|anleg|verfolg|beobacht)|\b(?:setz|leg|verfolg|beobacht)\w*\b.{0,80}\bziele?\b|\bgoals?\b|\b(?:dauerhaft|stetig|laufend|fortlaufend|continuously|constantly)\b/i, ["schedule_goal", "create_goal", "update_goal"]],
  [/\b(?:merk(?:e|en)?\s+(?:dir|mir)|speicher(?:e|n)?|abspeichern|einprägen|einpraegen|remember this)\b/i, ["save_memory", "query_memory"]],
  [/\b(?:korrektur|korrigiere|aktualisiere|ändere|aendere|correct|update)\b.{0,70}(?:ged[aä]chtnis|gedaechtnis|erinnerung|memory)\b/i, ["save_memory", "query_memory"]],
  [/\b(?:welche\w*|wann|was|wo|which|when|what)\b.{0,100}\b(?:projekte?|projects?)\b/i, ["query_memory"]],
  [/firmenwissen|firmeninfo|unser(?:e)? (?:preise?|leistungen|angebot|referenzen)|preisliste|über (?:meine|unsere) firma/i, ["firmenwissen_lesen", "firmenwissen_speichern"]],
  [/lies_ergebnis|gekürzt|gekuerzt/i, ["lies_ergebnis"]],
  [/skill|anleitung|ablauf|checkliste|wie immer|wie letztes mal|vorgehen/i, ["skill_lesen","computer_status","skill_install"]],
  [/\b(?:rechner|computer|pc|sandbox|mcp|tooling|werkzeug[e]?|dependencies|abhängigkeiten)\b/i, ["computer_status","skill_lesen"]],
  [/(?:skill|ablauf|vorgehen).*(?:fest|speicher|merk|anleg)|(?:fest|speicher|merk|anleg).*(?:skill|ablauf|vorgehen)/i, ["skill_entwerfen"]],
  [/skill\.md|(?:lern|import|install|hinzuf[uü]g|übernimm|uebernimm)\w*.{0,60}skill|skill.{0,60}(?:lern|import|install|hinzuf[uü]g)/i, ["skill_importieren"]],
  [/dauerauftrag|jeden (?:tag|morgen|abend|montag|dienstag|mittwoch|donnerstag|freitag)|werktags|täglich|taeglich|wöchentlich|woechentlich|regelmäßig|regelmaessig|alle \d+ (?:minuten|stunden)/i, ["plane_dauerauftrag", "schedule_goal"]],
  [/erinner|gedächtnis|gedaechtnis|wei[ßs]t.*(?:noch|mich)|wei[ßs].*über mich|vorliebe|damals|vorhin|wer bin ich|mein name/i, ["query_memory"]],
  [/tagebuch|rückblick|recap/i, ["write_diary"]],
  [/diagnos|störung|fehler/i, ["read_diagnostics"]],
  [/(?:setz|änder|aender).*status|status.*(?:setz|änder|aender)/i, ["set_status"]],
  [/verbrauch|token|budget|kosten/i, ["read_usage"]],
  [/trading|trade|bankroll/i, ["get_trading_stats"]],
  [/moltbook/i, ["get_moltbook_activity"]],
  [/sms|nachricht.*schick|\bsend (?:a |the )?text message\b/i, ["send_sms"]],
  [/gefühl|fühl|fuehl/i, ["feel"]],
  [/gesicht|mimik|ausdruck|guck|schau.*(?:böse|boese|traurig|fröhlich)|lächel|laechel/i, ["set_expression"]],
  [/autonom|eigenständig|selbstständig|melde.*(?:betreiber|dich)|fortschritt|freigabe|blockiert/i, ["melde_dich_beim_betreiber"]],
  [/\b(?:host|hosts|vps|droplet|sandbox|ssh)\b|hostsystem|hostrechner/i, ["execute_command", "execute_on_host", "reset_sandbox"]],
  [/team|agent|mitarbeiter|analyst|texter/i, ["ask_subagent", "list_subagents", "create_subagent"]],
];

export function isToolFreeTask(task: string): boolean {
  return /^(?:hallo|hi|hey|guten (?:morgen|tag|abend)|(?:vielen )?dank(?:e)?(?: dir)?)[.!\s]*$/i.test(task.trim());
}

const OWN_MATTERS = /anfrag|postfach|posteingang|\be-?mails?\b|tokenverbrauch|anrufstatus|\b(?:anrufe?|telefonat\w*|rückruf\w*)\b/i;
const NO_WEB = /\boffline\b|\b(?:ohne|kein(?:e|en)?|nicht(?:\s+im)?|without|no|don['’]t\s+(?:use|search)|do not\s+(?:use|search))\s+(?:the\s+|das\s+)?(?:web\w*|internet\w*|online|recherch\w*|such\w*|search\w*)|\b(?:nicht|nichts)\s+(?:suchen|googeln|recherchieren|nachschlagen)\b|\b(?:do not|don['’]t)\s+(?:search|google|browse|look (?:it|this|that) up)\b/i;
/**
 * May the answer need the web? In a chat that is the rule and not something a list of words decides:
 * "Wie teier isz das" names no price, and yet nobody can answer it from memory. The model still chooses.
 */
export function mayNeedWeb(task: string): boolean {
  const text = task.trim();
  if (isToolFreeTask(text) || inputOnlyDraft(text) || isAnswerDraft(text) || parseSmsStatusQuestion(text) || NO_WEB.test(text)) return false;
  return !(INBOX.test(text) || INQUIRIES.test(text) || COMPANY.test(text) || OWN_MATTERS.test(text) || WEBSITE_METRICS.test(text));
}

/** Does a line name the first word and one of the others behind it? The time grows only with the length of the text. */
function inOrder(text: string, first: string, ...then: string[]): boolean {
  return text.toLowerCase().split(/[\n\r\u2028\u2029]/).some((line) => {
    const start = line.indexOf(first);
    return start >= 0 && then.some((word) => line.includes(word, start + first.length));
  });
}

export function selectTools(tools: OpenAI.Chat.Completions.ChatCompletionTool[], task?: string) {
  // Missing task context must never mean loading the complete catalogue.
  const text = task?.trim() ?? "";
  if (isToolFreeTask(text) || inputOnlyDraft(text) || parseSmsStatusQuestion(text)) return [];
  if (isAnswerDraft(text)) {
    return tools.filter(t => t.type === 'function' &&
      ['mcp_find_tool', 'mcp_call', 'query_memory'].includes(t.function.name));
  }
  // Discovery remains available, so a missed synonym does not remove a capability.
  const names = new Set(["mcp_find_tool", "mcp_call"]);
  if (isCheckFollowup(text) || text.includes("Read-only follow-up. Previous task for context only:")) {
    names.add("computer_status");
    names.add("skill_lesen");
  }
  if (requestsPublicSearch(text)) names.add("web_search");
  for (const [pattern, group] of GROUPS) if (pattern.test(text)) group.forEach(n => names.add(n));
  if (names.has("skill_lesen") && /install|einrichten|nachrüsten|set up/i.test(text)) names.add("skill_install");
  if (requestsFormFill(text) && !READ_ONLY.test(text)) {
    names.add("browser_do");
    if (!/ohne (?:mein )?gedächtnis|keine erinnerungen|without memory/i.test(text)) names.add("query_memory");
  }
  if (READ_ONLY.test(text)) names.delete("browser_do");
  if (PORTAL.test(text)) {
    if (UI_ACTION.test(text) && !READ_ONLY.test(text)) names.add("browser_do");
    if (/\b(?:zeige?|lies|öffne|oeffne|prüfe|ansehen|read|open|view|inspect)\b/i.test(text)) names.add("browse_page");
    if (/\b(?:frage? (?:zuerst |vorher )?nach|rückfrage|ask (?:me |first)|clarify)\b/i.test(text)) names.add("frage_betreiber");
  }
  // Prefer the sandbox for explicit local shell instructions. A filename
  // alone or a request for documentation is not an execution request.
  const cli = /\b(?:befehle?n?|kommandos?|konsole|kommandozeile|terminal|cli|shell|commands?|command line)\b/i;
  const operate = /\b(?:nutze|verwende|starte|führe|fuehre|ausführen|ausfuehren|rufe?|run|execute|invoke|use|start)\b/i;
  const noCommands = /\b(?:nicht ausführen|nicht ausfuehren|keine? (?:befehle?|kommandos?)|nur (?:erklären|beschreiben|auflisten)|do not (?:run|execute)|without (?:running|executing)|don['’]t run)\b/i.test(text);
  if (cli.test(text) && operate.test(text) && !noCommands) names.add("execute_command");
  if (cli.test(text) && noCommands) {
    names.delete("execute_command");
    names.delete("execute_on_host");
  }
  if (/\b(?:nur lesen|nichts speichern|nicht (?:speichern|merken)|do not (?:remember|save)|don['’]t (?:remember|save))\b/i.test(text)) names.delete("save_memory");
  if (names.has("query_memory") && /\b(?:projekte?|projects?)\b/i.test(text) &&
      !/\b(?:web|internet|online|recherche|public|quellen|news)\b/i.test(text)) names.delete("web_search");
  if ((INBOX.test(text) || INQUIRIES.test(text) || COMPANY.test(text)) &&
      !/\b(?:web|internet|online|public sources|weather)\b/i.test(text)) names.delete("web_search");
  if (/\b(?:do not|don['’]t|never|without|no)\s+(?:actually\s+)?(?:send(?:ing)?|email(?:ing)?)\b|\b(?:draft only|only draft|nur (?:einen )?entwurf|nicht (?:senden|schicken|versenden))\b/i.test(text)) {
    names.delete("email_send");
    names.delete("send_sms");
    names.delete("plane_dauerauftrag");
    names.delete("schedule_goal");
  }
  if (/\b(?:do not|don['’]t|never|without)\s+(?:schedule|scheduling|book|booking|arrange|planning|call)\b/i.test(text)) {
    names.delete("plane_rueckruf");
    names.delete("plane_dauerauftrag");
    names.delete("schedule_goal");
  }
  if (/\b(?:do not|don['’]t|never|without)\s+cancel(?:ling|ing)?\b/i.test(text)) names.delete("storniere_rueckruf");
  if (/\b(?:do not|don['’]t|never|without)\s+(?:click|tap|type|fill|select|submit)\w*\b/i.test(text)) names.delete("browser_do");
  if (WEBSITE_METRICS.test(text) && !/internet|recherch|quelle/i.test(text) && !inOrder(text, "vergleich", "konkurrenz")) {
    names.delete("web_search"); names.delete("fetch_url");
  }
  if (/anfrag|postfach|posteingang|tokenverbrauch|anrufstatus/i.test(text) &&
      !/web|internet|recherch|quelle|öffnungszeit|wetter/i.test(text.replace(/websites?/gi, ""))) names.delete("web_search");
  if (/anfrag|postfach|posteingang/i.test(text) && !/https?:|\burl\b|verlink/i.test(text) && !inOrder(text, "webseite", "les", "prüf", "pruef")) names.delete("fetch_url");
  if (omitSmsSend(text)) names.delete("send_sms");
  return tools.filter(t => t.type === "function" && commandAvailable(t.function.name) && names.has(t.function.name));
}

/*
 * Cache-stable toolset per conversation. Tool definitions are in the prefix before the system prompt
 * at the provider. If the set changes from message to message, each move is a cache miss, even for
 * the stable part of the system prompt behind it. So the set of conversations is just monotonous
 * (old tools stay in their order, new ones come back). Cache reading costs about a tenth of fresh
 * input, so some additional definitions are cheaper than a new prefix. Above the upper limit, the
 * set starts again so that the selection remains sharp.
 */
export function commandAvailable(name: string) {
  const backend = process.env.LUKAS_EXECUTION_BACKEND?.trim().toLowerCase();
  if (name==="skill_install") return !backend || backend==="docker";
  if (backend === "railway") {
    if (name === "execute_on_host" || name === "reset_sandbox") return false;
    return !!process.env.LUKAS_BROWSER_URL?.trim() || !["browse_page","browser_do"].includes(name);
  }
  if (backend !== "disabled") return true;
  if (["execute_command","execute_on_host","reset_sandbox"].includes(name)) return false;
  return !!process.env.LUKAS_BROWSER_URL?.trim() || !["browse_page","browser_do"].includes(name);
}

/** Every conversation has these. In this order they stand in front of the instructions. */
export const SHARED_TOOLS: readonly string[] = ["frage_betreiber", "mcp_find_tool", "mcp_call"];

const STABILE_SENTENCES = new Map<string, string[]>();
const MAX_SENTENCES = 500;
export function stableToolSet(key: string | undefined, selected: string[], max = Number(process.env.LUKAS_STABILE_WERKZEUGE_MAX ?? 24)): string[] {
  selected = selected.filter(commandAvailable);
  if (!key || selected.length === 0) return selected;
  const before = (STABILE_SENTENCES.get(key) ?? []).filter(commandAvailable);
  const newValue = selected.filter(n => !before.includes(n));
  let sentence = [...before, ...newValue];
  if (sentence.length > max) sentence = selected;
  STABILE_SENTENCES.delete(key);
  STABILE_SENTENCES.set(key, sentence);
  if (STABILE_SENTENCES.size > MAX_SENTENCES) STABILE_SENTENCES.delete(STABILE_SENTENCES.keys().next().value!);
  return sentence;
}

// Only accept complete records from mcp_find_tool. A description, a schema
// property or a list of alternatives must never act as a load instruction.
function singleMatch(result: string): { mcp_match: string; args: unknown } | undefined {
  if (!result.startsWith('{"mcp_match":') || result.length > 10000) return;
  try {
    const row = JSON.parse(result);
    if (typeof row.mcp_match === "string" && /^mcp__[a-zA-Z0-9_-]+__[a-zA-Z0-9_-]+$/.test(row.mcp_match)
        && row.via === "mcp_call" && row.args && typeof row.args === "object" && !Array.isArray(row.args)) return row;
  } catch { /* An incomplete result stays visible, without loading anything. */ }
  return undefined;
}

export function compactLoadedMatch(result: string, offered: OpenAI.Chat.Completions.ChatCompletionTool[], blocked: Set<string>): string {
  const match = singleMatch(result);
  if (!match || blocked.has(match.mcp_match)) return result;
  const loaded = offered.some(t => t.type === "function" && t.function.name === match.mcp_match
    && JSON.stringify(t.function.parameters) === JSON.stringify(match.args));
  return loaded ? JSON.stringify({ loaded: match.mcp_match }) : result;
}

/** Names come only from the controlled discovery tool's output. */
export function discoveredToolNames(result: string): string[] {
  if (result.startsWith("{")) {
    const match = singleMatch(result);
    return match ? [match.mcp_match] : [];
  }
  // A broad catalogue without schemas is for browsing, not an eager load.
  if (!result.includes("Schema:")) return [];
  return [...new Set([...result.matchAll(/■ ([a-zA-Z0-9_-]+)\s+\[/g)].map(match => match[1]))].slice(0, 8);
}

export function mergeDiscoveredTools(
  current: OpenAI.Chat.Completions.ChatCompletionTool[], loaded: OpenAI.Chat.Completions.ChatCompletionTool[],
  blocked: Set<string>,
) {
  const names = new Set(current.filter(t => t.type === "function").map(t => t.function.name));
  return [...current, ...loaded.filter(t => t.type === "function" && commandAvailable(t.function.name) && !blocked.has(t.function.name) && !names.has(t.function.name))];
}

// Preserve the established export and the wire-level tool identifiers.
export { inputOnlyDraft, selectTools as waehleWerkzeuge };

export function accessError(name: string, error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error);
  const status = (error as {status?: unknown} | null)?.status;
  if (typeof status === "number") return status === 401 || status === 403;
  if (/EMAIL_USER|EMAIL_APP_PASSWORD|VPS_SSH_KEY|All configured authentication methods failed|Anmeldung erforderlich|Unauthorized/.test(text)) return true;
  // Do not disable an entire tool just because a record ID or count is 403.
  return /^(?:401|403)(?:$|[ :])|(?:\bHTTP(?:\/\d(?:\.\d)?)?|\bstatus(?: code)?|\bGitHub API)\s*[:=]?\s+(?:401|403)\b/i.test(text);
}

/** Include unavailable siblings even when task routing omitted their schemas. */
export function blockedToolNames(name: string, error: unknown): Set<string> {
  if (!accessError(name, error)) return new Set();
  const text = error instanceof Error ? error.message : String(error);
  return /VPS_SSH_KEY|authentication methods failed/.test(text)
    ? new Set(["execute_command", "execute_on_host", "reset_sandbox", ...(process.env.LUKAS_BROWSER_URL?.trim() ? [] : ["browse_page", "browser_do"])])
    : /EMAIL_USER|EMAIL_APP_PASSWORD/.test(text)
    ? new Set(["email_search", "email_read", "email_send"])
    : new Set([name]);
}

export function toolsAfterError(tools: OpenAI.Chat.Completions.ChatCompletionTool[], name: string, error: unknown) {
  const blocked = blockedToolNames(name, error);
  if (process.env.LUKAS_ISOLATED_WORKSPACE === "workspace" && name === "mcp_call" &&
      error instanceof WorkspaceExitError && !("status" in error) && blocked.has(name)) {
    // The failed subprocess is denied for the rest of the turn. Keep independent
    // file operations, with the original policy and only the known file schema.
    return tools.flatMap((t): OpenAI.Chat.Completions.ChatCompletionTool[] => {
      if (t.type !== "function" || t.function.name !== name) return [t];
      const parameters = fileOnlyWorkspace(t.function.parameters);
      if (!parameters) return [];
      return [{...t, function: {...t.function, parameters,
        description: (t.function.description ?? "").replace(workspaceSchema.description,
          "Command access denied for this turn. Do not retry. Independent files only: read_file, write_file, view_image. Use path and, for writes, content.")}}];
    });
  }
  return tools.filter(t => t.type !== "function" || !blocked.has(t.function.name));
}

// Preserve the existing module API for consumers.
export { stableToolSet as stabilerWerkzeugsatz };
export { accessError as zugangsFehler };
export { blockedToolNames as gesperrteWerkzeugNamen };
export { toolsAfterError as werkzeugeNachFehler };

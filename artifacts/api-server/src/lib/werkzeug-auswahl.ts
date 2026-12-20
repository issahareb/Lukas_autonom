// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { fileOnlyWorkspace, WorkspaceExitError, workspaceSchema } from "./workspace-tools";
import type OpenAI from "openai";
import { istAntwortEntwurf, requestsPublicSearch } from "./aufgaben-bedarf";

const WEBSITE_KENNZAHLEN = /aufrufzahl|\baufrufe\b|seitenaufruf|besucher|pageviews?|scrolltiefe|verweildauer|analytics|website.{0,30}(?:statistik|kennzahl|traffic)|(?:statistik|kennzahl|traffic).{0,30}website/i;
const GRUPPEN: Array<[RegExp, string[]]> = [
  [/frage_betreiber|r[uü]ckfrag|frage? mich|entscheidungsfrage|auswahlfenster/i, ['frage_betreiber']],
  [WEBSITE_KENNZAHLEN, ["lese_website_kennzahlen"]],
  [/anfrag|interessent|kunden?anliegen|leads?\b|eingegangen|eingänge|eingange|telefonnotiz|gesprächsnotiz|gespraechsnotiz|(?:anruf|telefonat).*(?:gesagt|wollt|anliegen)|(?:gesagt|wollt|anliegen).*(?:anruf|telefonat)/i, ["lese_anfragen"]],
  [/such|recherch|aktuell|quelle|preis|kostet|internet|öffnungszeit|kommend|protest|news|wetter|ceo|präsident|\bmorgen\b|\bheute\b/i, ["web_search"]],
  [/https?:|webseite|website|fetch|url|link/i, ["fetch_url"]],
  [/browser|scrap|crawl|render|seite.*(?:öffn|oeffn|anseh|les)/i, ["browse_page"]],
  [/browser.*(?:bedien|klick|tipp|anmeld|login|formular)|(?:klick|tipp|anmeld|login|formular).*browser/i, ["browser_do"]],
  [/\brepo(?:s|sitor(?:y|ies))?\b|package\.json|quellcode|programmier|build|typecheck|skript|python|javascript|typescript|implement|debug|reparier|\.(?:tsx?|jsx?|py)\b/i, ["github_list_repos", "github_read_path", "github_search_code"]],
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
  [/merk|speicher/i, ["save_memory", "query_memory"]],
  [/firmenwissen|firmeninfo|unser(?:e)? (?:preise?|leistungen|angebot|referenzen)|preisliste|über (?:meine|unsere) firma/i, ["firmenwissen_lesen", "firmenwissen_speichern"]],
  [/lies_ergebnis|gekürzt|gekuerzt/i, ["lies_ergebnis"]],
  [/skill|anleitung|ablauf|checkliste|wie immer|wie letztes mal|vorgehen/i, ["skill_lesen"]],
  [/(?:skill|ablauf|vorgehen).*(?:fest|speicher|merk|anleg)|(?:fest|speicher|merk|anleg).*(?:skill|ablauf|vorgehen)/i, ["skill_entwerfen"]],
  [/skill\.md|(?:lern|import|install|hinzuf[uü]g|übernimm|uebernimm)\w*.{0,60}skill|skill.{0,60}(?:lern|import|install|hinzuf[uü]g)/i, ["skill_importieren"]],
  [/dauerauftrag|jeden (?:tag|morgen|abend|montag|dienstag|mittwoch|donnerstag|freitag)|werktags|täglich|taeglich|wöchentlich|woechentlich|regelmäßig|regelmaessig|alle \d+ (?:minuten|stunden)/i, ["plane_dauerauftrag"]],
  [/erinner|gedächtnis|gedaechtnis|wei[ßs]t.*(?:noch|mich)|wei[ßs].*über mich|vorliebe|damals|vorhin|wer bin ich|mein name/i, ["query_memory"]],
  [/tagebuch|rückblick|recap/i, ["write_diary"]],
  [/diagnos|störung|fehler/i, ["read_diagnostics"]],
  [/(?:setz|änder|aender).*status|status.*(?:setz|änder|aender)/i, ["set_status"]],
  [/verbrauch|token|budget|kosten/i, ["read_usage"]],
  [/trading|trade|bankroll/i, ["get_trading_stats"]],
  [/moltbook/i, ["get_moltbook_activity"]],
  [/sms|nachricht.*schick/i, ["send_sms"]],
  [/gefühl|fühl|fuehl/i, ["feel"]],
  [/gesicht|mimik|ausdruck|guck|schau.*(?:böse|boese|traurig|fröhlich)|lächel|laechel/i, ["set_expression"]],
  [/autonom|eigenständig|selbstständig|melde.*(?:betreiber|dich)|fortschritt|freigabe|blockiert/i, ["melde_dich_beim_betreiber"]],
  [/host|vps|droplet|sandbox|\bssh\b/i, ["execute_command", "execute_on_host", "reset_sandbox"]],
  [/team|agent|mitarbeiter|analyst|texter/i, ["ask_subagent", "list_subagents", "create_subagent"]],
];

export function isToolFreeTask(task: string): boolean {
  return /^(?:hallo|hi|hey|guten (?:morgen|tag|abend)|(?:vielen )?dank(?:e)?(?: dir)?)[.!\s]*$/i.test(task.trim());
}

export function waehleWerkzeuge(tools: OpenAI.Chat.Completions.ChatCompletionTool[], task?: string) {
  // Missing task context must never mean loading the complete catalogue.
  const text = task?.trim() ?? "";
  if (isToolFreeTask(text)) return [];
  if (istAntwortEntwurf(text)) {
    return tools.filter(t => t.type === 'function' &&
      ['mcp_find_tool', 'mcp_call', 'query_memory'].includes(t.function.name));
  }
  // Discovery remains available, so a missed synonym does not remove a capability.
  const names = new Set(["mcp_find_tool", "mcp_call"]);
  if (requestsPublicSearch(text)) names.add("web_search");
  for (const [pattern, group] of GRUPPEN) if (pattern.test(text)) group.forEach(n => names.add(n));
  if (WEBSITE_KENNZAHLEN.test(text) && !/internet|recherch|quelle|vergleich.*konkurrenz/i.test(text)) {
    names.delete("web_search"); names.delete("fetch_url");
  }
  if (/anfrag|postfach|posteingang|tokenverbrauch|anrufstatus/i.test(text) &&
      !/web|internet|recherch|quelle|öffnungszeit|wetter/i.test(text.replace(/websites?/gi, ""))) names.delete("web_search");
  if (/anfrag|postfach|posteingang/i.test(text) && !/https?:|\burl\b|verlink|webseite.*(?:les|prüf|pruef)/i.test(text)) names.delete("fetch_url");
  return tools.filter(t => t.type === "function" && names.has(t.function.name));
}

/*
 * Cache-stabiler Werkzeugsatz pro Unterhaltung.
 *
 * Werkzeugdefinitionen stehen beim Provider VOR dem Systemprompt im Praefix.
 * Wechselt der Satz von Nachricht zu Nachricht, ist jeder Zug ein Cache-Fehlschuss,
 * auch fuer den stabilen Teil des Systemprompts dahinter. Deshalb waechst der
 * Satz einer Unterhaltung nur monoton (alte Werkzeuge bleiben in ihrer Reihenfolge,
 * neue kommen hinten dran). Cache-Lesen kostet etwa ein Zehntel frischer Eingabe,
 * ein paar zusaetzliche Definitionen sind also billiger als ein neuer Praefix.
 * Ueber der Obergrenze beginnt der Satz neu, damit die Auswahl scharf bleibt.
 */
const STABILE_SAETZE = new Map<string, string[]>();
const MAX_SAETZE = 500;
export function stabilerWerkzeugsatz(key: string | undefined, gewaehlt: string[], max = Number(process.env.LUKAS_STABILE_WERKZEUGE_MAX ?? 24)): string[] {
  if (!key || gewaehlt.length === 0) return gewaehlt;
  const vorher = STABILE_SAETZE.get(key) ?? [];
  const neu = gewaehlt.filter(n => !vorher.includes(n));
  let satz = [...vorher, ...neu];
  if (satz.length > max) satz = gewaehlt;
  STABILE_SAETZE.delete(key);
  STABILE_SAETZE.set(key, satz);
  if (STABILE_SAETZE.size > MAX_SAETZE) STABILE_SAETZE.delete(STABILE_SAETZE.keys().next().value!);
  return satz;
}

/** Names come only from the controlled discovery tool's output. */
export function discoveredToolNames(result: string): string[] {
  // A broad catalogue without schemas is for browsing, not an eager load.
  if (!result.includes("Schema:")) return [];
  return [...new Set([...result.matchAll(/■ ([a-zA-Z0-9_-]+)\s+\[/g)].map(match => match[1]))].slice(0, 8);
}

export function mergeDiscoveredTools(
  current: OpenAI.Chat.Completions.ChatCompletionTool[], loaded: OpenAI.Chat.Completions.ChatCompletionTool[],
  blocked: Set<string>,
) {
  const names = new Set(current.filter(t => t.type === "function").map(t => t.function.name));
  return [...current, ...loaded.filter(t => t.type === "function" && !blocked.has(t.function.name) && !names.has(t.function.name))];
}

// Preserve the established export and the wire-level tool identifiers.
export { waehleWerkzeuge as selectTools };

export function zugangsFehler(name: string, error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error);
  const status = (error as {status?: unknown} | null)?.status;
  if (typeof status === "number") return status === 401 || status === 403;
  if (/EMAIL_USER|EMAIL_APP_PASSWORD|VPS_SSH_KEY|All configured authentication methods failed|Anmeldung erforderlich|Unauthorized/.test(text)) return true;
  // Do not disable an entire tool just because a record ID or count is 403.
  return /^(?:401|403)(?:$|[ :])|(?:\bHTTP(?:\/\d(?:\.\d)?)?|\bstatus(?: code)?|\bGitHub API)\s*[:=]?\s+(?:401|403)\b/i.test(text);
}

/** Include unavailable siblings even when task routing omitted their schemas. */
export function gesperrteWerkzeugNamen(name: string, error: unknown): Set<string> {
  if (!zugangsFehler(name, error)) return new Set();
  const text = error instanceof Error ? error.message : String(error);
  return /VPS_SSH_KEY|authentication methods failed/.test(text)
    ? new Set(["execute_command", "execute_on_host", "reset_sandbox", ...(process.env.LUKAS_BROWSER_URL?.trim() ? [] : ["browse_page", "browser_do"])])
    : /EMAIL_USER|EMAIL_APP_PASSWORD/.test(text)
    ? new Set(["email_search", "email_read", "email_send"])
    : new Set([name]);
}

export function werkzeugeNachFehler(tools: OpenAI.Chat.Completions.ChatCompletionTool[], name: string, error: unknown) {
  const blocked = gesperrteWerkzeugNamen(name, error);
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

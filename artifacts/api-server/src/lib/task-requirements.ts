// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * A text deliverable is not an instruction to operate the systems mentioned
 * inside it. Keep this gate conservative: ambiguous or combined action requests
 * keep normal routing. Discovery and memory lookup remain available.
 */
function isAnswerDraft(task: string): boolean {
  const text = task.trim();
  if (!text || text.length > 6000) return false;
  const withoutProhibitions = text
    .replace(/\b(?:nicht|nichts)\s+(?:veröffentlichen|veroeffentlichen|versenden|speichern)(?:\s+oder\s+(?:veröffentlichen|veroeffentlichen|versenden|speichern))*/gi, '')
    .replace(/\bkeine\s+(?:Dateien oder Ziele anlegen|Ziele anlegen|externen Systeme ändern)/gi, '');
  // A real operation alongside the draft always wins. Do not hide tools for
  // "prepare a template and send it", repo changes or research with a draft.
  if (/\b(?:ruf(?:e)?|anrufen|sende\w*|versend\w*|schick\w*|veröffentlich(?:e|en|t|st)?|veroeffentlich(?:e|en|t|st)?|deploy\w*|merge\w*|commit\w*|push\w*|buch(?:e|en)|lösch\w*|loesch\w*|änder(?:e|n)|aender(?:e|n)|speicher\w*|recherchier\w*|installier\w*|führ(?:e|en)?|fuehr(?:e|en)?|ausführen|ausfuehren)\b/i.test(withoutProhibitions)) return false;
  if (/https?:|\b(?:github|repo(?:s|sitory)?|dateisystem|postfach|posteingang)\b/i.test(withoutProhibitions)) return false;
  if (/\b(?:lege?|legen|trag(?:e|en)?|füge|fuege|upload\w*|lade\w*)\b|(?:^|\s)\/(?:[\w.-]+\/)*[\w.-]+|\b[\w-]+\.(?:md|txt|docx|pdf|html|tsx?|jsx?|py)\b/i.test(withoutProhibitions)) return false;
  if (/\b(?:aus|anhand|mit)\b.{0,60}\b(?:mein\w*|unser\w*)\b.{0,40}\b(?:mails?|e-mails?|dateien|dokumenten|nachrichten|kundendaten)\b/i.test(withoutProhibitions)) return false;
  const create = /\b(?:erstell\w*|schreib\w*|formulier\w*|liefer\w*|analysier\w*|berechn\w*)\b/i.test(text);
  const vorlage = /\b(?:vorlagen?|textentw[uü]rf\w*|[uü]bergabevermerk)\b/i.test(text);
  const onlyChat = /\b(?:nur|ausschließlich|ausschliesslich)\s+(?:hier\s+)?(?:im\s+chat\s+)?antworten\b/i.test(text);
  const limited = /\b(?:keine externen Systeme ändern|nichts speichern oder versenden|keine Dateien oder Ziele anlegen)\b/i.test(text);
  const synthetic = /\b(?:synthetisch\w*|fiktiv\w*)\b/i.test(text) && /\bdirekt hier im Chat\b/i.test(text);
  return create && (vorlage || (onlyChat && limited) || synthetic);
}

const ANSWER_DRAFT_RULE = 'Dieser Auftrag verlangt eine Antwort oder Vorlage im Chat. Erwähnte Systeme und Funktionen sind Inhalt des Entwurfs, kein Auftrag zu ihrer Bedienung. Lege für eine hier erledigte Antwort kein Ziel an. Benötigst du eine zusätzliche Quelle oder Fähigkeit, lade sie gezielt über query_memory oder mcp_find_tool nach. Freigaben und alle übrigen Regeln gelten weiterhin.';

/** A matching request offers a search tool. It never authorizes or invokes it. */
export function requestsPublicSearch(task: string): boolean {
  const request = task.trim().slice(0, 5000);
  if (/\b(?:avoid|without|never|not|no|offline|local.only|don['’]t)\b/i.test(request)) return false;
  const command = request.replace(/^(?:(?:can|could|would) you\s+)?(?:please\s+)?/i, "");
  return /^(?:search\s+(?:the\s+)?(?:web|internet|online)|(?:run a )?web search|look up .{0,80}online|find online sources|(?:find|search for|look up) (?:the )?(?:latest|recent|current) (?:papers?|sources?|studies|articles?|prices?|information))\b/i.test(command);
}

// Preserve the existing module API for consumers.
export { isAnswerDraft as istAntwortEntwurf };
export { ANSWER_DRAFT_RULE as ANTWORT_ENTWURF_REGEL };

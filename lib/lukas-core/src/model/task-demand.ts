// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
/*
 * What does this task need? Calculated before every request, on this server, without asking a model.
 * The kind of work gives the base points, everything that makes it harder adds some, and the sum is
 * the level:
 *
 *   0-1 small   small talk, one fact, a question about the operator's own data, a quick web lookup
 *   2-3 medium  texts, e-mails, calls, everything that goes out in the operator's name
 *   4-6 large   analysis, planning, code, very long input
 *   7+  top     work for a frontier model; whether one may run is decided by the person (frontier.ts)
 *
 * Looking something up is small even if the answer matters: the number comes from a tool, not from the
 * model. The points of every factor are returned, so that tests and the dashboard can show the sum.
 */
import type { ModelProfile } from "./model-router";

export type TaskKind = "chat" | "question" | "data" | "web" | "text" | "effect" | "code" | "analysis" | "long";
export type TaskLevel = "small" | "medium" | "large" | "top";
export type DemandFactor = { factor: TaskKind | "thorough" | "product" | "steps" | "length" | "wanted" | "rounds" | "stuck"; points: number };
export type TaskDemand = { browser?: "routine" | "complex"; kind: TaskKind; level: TaskLevel; points: number; factors: DemandFactor[]; profile: ModelProfile };
export type DemandInput = {
  /** The task itself: for "continue" the one being continued. */
  task: string;
  /** The message is only a "continue". */
  continuation?: boolean;
  usedTools?: Iterable<string>;
  /** Round of the current turn, from 1. */
  iteration?: number;
  /** The model at this level failed repeatedly or stopped unfinished. */
  stuck?: boolean;
};

const BASE: Record<TaskKind, number> = { chat: 0, question: 1, data: 1, web: 1, text: 2, effect: 2, code: 4, analysis: 4, long: 4 };
/** From this round on a "quick" task was evidently not quick. */
export const LONGER_THAN_EXPECTED = 7;

const TECH = /\b(typescript|javascript|python|react|npm|pnpm|github|repository|docker|stacktrace|nginx|caddy|systemd|ssh|sql|commit|pull request|merge|refactor|regex|json|yaml|bash|shell|cli|migration|cron|async|await|webpack|vite|eslint|tsc|code|api|endpoint|bug|fehler|build|deploy|server|vps|funktion|klasse|branch|repo|git|node|test|tests|skript|script|logik|container)\b/i;
const CODE_ACTION = /\b(schreib|schreibe|baue?|bauen|implement|programmier|debugg?e?|fix|behebe?|beheben|analysier|pruef|teste?n?|aendere?|refactor|deploye?|installier|erstell|setz|konfigurier|mock|erklaer|indexier|optimier)\w*/i;
const CODE_PROBLEM = /\b(stacktrace|konflikt|conflict|error|exception|rejection|failed|fehlschlag)\b|schlaegt fehl|schlagen fehl|wirft|(?:startet|laeuft|funktioniert) nicht/i;
// Short read-only extraction can be a step of a larger delegated job. Never
// let extraction vocabulary mask analysis, a second instruction or an effect.
const ONLY_FIELDS = /^(?:bitte\s+)?(?:extrahiere?|lies|ermittle|extract|read)\s+(?:nur|ausschliesslich|only)\s+(?:die |den |das |the )?(?:anzahl|datum|betrag|summe|status|preis|name|titel|nummer|date|amount|total|price|title|number)\b[^.!?;\n]{0,135}[.!?]?$/i;
// Business words such as job, file, column and import also occur in plain lookups.
const MODULE_LINE = /^\s*(?:from\s+[\w.]+\s+import\s+|import\s+[\w.]+(?:\s+as\s+\w+)?\s*;?\s*$)/m;
const CODE_SYNTAX = /(=>|;\s*$|\{\s*$|\b(?:const|let|var)\s+[\w$]+\s*[:=]|\bfunction\s*[\w$]*\s*\(|\bimport\s*(?:[({*'"]|\w+\s+from\b)|\bexport\s+(?:default\b|type\b|class\b|interface\b|async\b|enum\b|[{*])|^\s*return\s+(?:[({["\x27]|[\w$]+(?:\(|\.\w+))|`{3}|\bSELECT\b.*\bFROM\b|\.(ts|tsx|js|jsx|mjs|py|sh|sql|go|rs|java|css|html)\b|[A-Za-z]+Error\b|\bexit code\b|\bmodule not found\b)/im;
/** "Program me a snake game", "kannst du mir einen Rechner programmieren": programming, whatever it becomes. */
const PROGRAMMING = /\b(?:programmier(?:e|en|t)?\s+(?:mir|uns|bitte|mal|doch|ein|eine|einen|das|den|die|mein\w*|unser\w*)\b|(?:ein|eine|einen|das|den|die|mein\w*|unser\w*)\s+(?:\S+\s+){1,6}programmier(?:en|t|st)?\b|(?:program|code)\s+(?:me|us|a|an|the|my|our)\b)/i;
const REVIEW = /\b(?:pruef|check|review|audit|bewert|kontrollier)\w*\b[^.!?\n]{0,60}(?:vertr(?:a|ae)g|risik|recht|\bagb\b|datenschutz|sicherheit|bilanz|jahresabschluss|web-?seite|website|konkurren|wettbewerb|contract|risks?\b|security|legal|competitor)/i;
const COMPLEX = /(\b(?:find\w*|krieg\w*) (?:bitte )?heraus,? (?:warum|wieso|weshalb|woran)\b|\bfind out why\b|\b(?:business|marketing|projekt|finanz|vertriebs|zeit|wachstums)plan\w*|\b(analysier|analyse|analyz|begruend|vergleich|compar|justif|evaluat|plan|beweis|research|reason|debug|ursach)\w*|\w*(strategie|strategy|architektur|architecture|konzept|analyse|analysis)\b|\btrade-?offs?\b|\bkomplex\w*|\bwarum genau\b|\bzerlege\b|\babwaeg\w*)/i;
// Close definition questions. "What is the cause of the failure?" remains analysis.
const DEFINITION = /^(?:(?:kurz|einfach)[,:]?\s*)?(?:was (?:ist|sind|bedeutet|heisst)|wofuer steht|what (?:is|are)|define|erklaere? mir(?: kurz)?)\s+(?:(?:ein|eine|einen|der|die|das)\s+)?(?:python|typescript|javascript|json|yaml|react|docker|github|sql|ssh|api|regex|commit|merge|repository|plan|strategie|architektur|konzept)\s*[?.!]*$/i;
const THANKS = /^(?:vielen\s+)?dank(?:e)?(?:\s|[,.!]|$)/i;
const EXTERNAL_EFFECT = /\b(e-?mail\w*|mail\w*|sms|anruf\w*|anrufen|ruf\w*\s+(?:\S+\s+){0,3}an\b|rueckruf\w*|angebot\w*|rechnung\w*|kuendig\w*|antworte\w*\s+(?:ihm|ihr|dem|der)|buche?\b|buchen\b|bestell\w*|bezahl\w*|ueberweis\w*|storn\w*|loesch\w*|sag\w*\s+(?:\S+\s+){0,5}ab\b|verschieb\w*|veroeffentlich\w*|poste?\b|book|pay|order|cancel|delete|publish|reschedule)\b/i;
/** Somebody wants something made, judged or explained: more than small talk. */
const WORK = /\b(?:schreib\w*|formulier\w*|fass\w*|zusammenfass\w*|zusammenfassung|erklaer\w*|beschreib\w*|uebersetz\w*|erstell\w*|entwirf|entwerfe\w*|entwurf|gestalt\w*|ueberarbeit\w*|verbesser\w*|optimier\w*|berechne\w*|kalkulier\w*|organisier\w*|kuemmer\w*|bereite?\b|vorbereit\w*|recherchier\w*|pruef\w*|empfiehl\w*|empfehl\w*|ideen?|vorschl(?:ag|aege)\w*|warum|wieso|weshalb|haeltst du|meinst du|soll(?:te|ten)?\s+(?:ich|wir|man)|(?:ich|wir) sollten?|mach(?:e|t)?\s+(?:mir|uns|einen?|eine|mein\w*|unser\w*|den|die|das)\s+\S+|bau(?:e|en)?|write|explain|summari[sz]e|translate|create|design|improve|calculate|prepare|recommend|ideas?|why|should (?:i|we)|make (?:me|a|an|my|our))\b/i;
/** "Sum that up briefly": a short answer from what is already there. */
const BRIEF = /\b(?:fass\w*|erklaer\w*|uebersetz\w*|summari[sz]e|explain|translate)\b[^.!?\n]{0,60}\b(?:kurz|knapp|briefly)\b|\b(?:kurz|briefly)\s+(?:erklaer\w*|zusammenfass\w*|explain|summari[sz]e)/i;
/** Entries in the operator's own calendar, notes and reminders: a single tool call. */
const ENTRY = /\b(?:erinner\w*\s+(?:mich|uns)|remind me|merk\w*\s+dir|notier\w*|trag\w*\s+(?:\S+\s+){1,8}ein\b|note down|add (?:\S+\s+){1,6}to my calendar)\b/i;
const EFFECT_TOOLS = new Set(["email_send", "send_sms", "ruf_an", "plane_rueckruf", "propose_code_change", "execute_on_host", "create_subagent"]);

/*
 * A plain lookup: it starts like a question or "show me", wants nothing changed and no opinion. The
 * word lists only have to agree on the level, which is why one missing noun changes nothing.
 */
const ASKS = /^(?:(?:hey|hi|hallo|moin|lukas|sag mal|sag mir|kurz|kurze frage|eine frage|und|ok|okay|bitte|kannst du(?: mir| mal)*|please|can you|tell me)[,:.!]*\s+)*(?:wie ?viele?\w*|wie (?:hoch|oft|lange?|teuer|weit|alt|spaet|gross|wird|ist|war|sind|waren|heisst|lautet|steht)|wann|wer|wem|wo|woher|wohin|welche[rsnm]?|was (?:steht|stand|ist|sind|war|waren|kostet|kosten|kam|haben?|hat|gibt|gab|laeuft|liegt|fehlt)|ha(?:be?n?|tten?|s?t) (?:ich|wir|du|es|jemand|sich|der|die|das)|gibt es|gab es|(?:ist|sind|war|waren) (?:heute|morgen|gestern|der|die|das|mein\w*|unser\w*)|zeige?n?|nenne?n?|liste?n?|such\w*|finde?n?|schau\w*|sieh\w*|googl\w*|how (?:much|many|often|long|high|old|far)|when|who|where|which|what|do (?:i|we) have|did (?:i|we)|(?:is|are|was|were) there|show|list|find|search|look up|google)\b/i;
const WANTS_MORE = /\b(?:analys\w*|analyz\w*|begruend\w*|vergleich\w*|compar\w*|strateg\w*|architektur|konzept\w*|ursach\w*|warum|wieso|weshalb|why|trade-?offs?|komplex\w*|abwaeg\w*|beweis\w*|debug\w*|optimier\w*|verbesser\w*|empfiehl\w*|empfehl\w*|recommend\w*|sollten?|soll ich|sollen wir|should|sinnvoll\w*|besser|better|bewert\w*|evaluat\w*|erklaer\w*|explain|idee\w*|ideas?|formulier\w*|entwirf|entwurf|draft)\b/i;
const CHANGES = /\b(?:schick\w*|versend\w*|sende?n?|schreibe?n?|antworte\w*|beantworte\w*|buche?n?|bezahl\w*|ueberweis\w*|storn\w*|loesch\w*|aender\w*|erstell\w*|verschieb\w*|verleg\w*|trage?n?|lege?|richte|kuendige?n?|veroeffentlich\w*|poste?n?|bestelle?n?|erinner\w*|ruf|ruft|anrufen|send|write|reply|call|book|pay|cancel|delete|remove|change|create|move|schedule|publish|post|order|remind)\b/i;
const OWN_DATA = /\b(?:umsatz\w*|umsaetze\w*|einnahm\w*|ausgaben|gewinn\w*|verlust\w*|kosten|kontostand|saldo|budget\w*|rechnung\w*|angebot\w*|mahnung\w*|zahlung\w*|termin\w*|kalender\w*|aufgabe\w*|to-?dos?|(?:e-?)?mails?|postfach|nachricht\w*|anrufe?|anrufer\w*|kunden?|kundin\w*|kontakt\w*|leads?|buchung\w*|bestellung\w*|projekte?n?|freigabe\w*|notiz\w*|erinnerung\w*|plan|statistik\w*|kennzahl\w*|vertrag|vertraege\w*|mitarbeiter\w*|revenue|income|expenses|profit|invoices?|quotes?|appointments?|calendar|tasks?|messages?|calls?|customers?|contacts?|bookings?|orders?|projects?|notes?|contracts?)\b/i;
const WEB = /\b(?:im (?:internet|netz|web)|online|googl\w*|google|wetter\w*|temperatur\w*|regnet|regen|schnee|news|schlagzeilen|kurs|kurse|aktien?\w*|goldpreis\w*|benzinpreis\w*|preise? (?:von|fuer)|kostet|oeffnungszeit\w*|geoeffnet|offen|adresse von|telefonnummer von|nummer von|website von|webseite von|feiertag\w*|spielstand|gewonnen|bundesliga|einwohner\w*|fl(?:ug|uege)\w*|hotels?|zugverbindung\w*|restaurants?|weather|forecast|stock|opening hours|exchange rate|score|on the web|web search)\b/i;
const EXPLICIT_WEB = /\b(?:im (?:internet|netz|web)|googl\w*|google|on the web|online)\b/i;

const THOROUGH = /\b(?:komplex\w*|gruendlich\w*|ausfuehrlich\w*|umfassend\w*|tiefgehend\w*|detaillierte?[rsn]?|strategie\w*|architektur\w*|gesamtkonzept|businessplan|gutachten|beweis\w*|migration\w*|migrier\w*|refactor\w*|von grund auf|complex|thorough\w*|in[- ]depth|comprehensive|architecture|strategy|from scratch|prove|proof|end[- ]to[- ]end)\b/gi;
const PRODUCT = /(?:\b(?:programmier|entwickel|entwickl|bau|implementier|erstell|gestalt|mach|ueberarbeit|verbesser|build|develop|implement|creat|redesign)\w*\b[^.!?\n]{0,90}\b(?:web-?app|app|web-?site|web-?seite|landing-?page|homepage|plattform|platform|software|system|online-?shop|shop|anwendung|application|backend|compiler|engine)\b|\b(?:web-?app|app|web-?site|web-?seite|landing-?page|homepage|online-?shop|software|plattform)\s+(?:\S+\s+){0,3}(?:bauen|programmieren|entwickeln|erstellen)\b)/i;
const HOW_QUESTION = /^(?:wie|was|warum|wieso|welche\w*|wer|wann|how|what|why|which|who|when)\b/i;
const WANTED = /\b(?:(?:sehr |richtig |ziemlich |echt )?(?:schwere?|schwierige?|knifflige?)[rsn]? (?:aufgabe|problem|fall)|(?:hard|difficult|tricky) (?:task|problem)|(?:bestes?|beste[ns]?|staerkste[ns]?|best|strongest) (?:ki-?)?modell?|frontier|premium-?modell?)\b/i;

/** The rules above are written without umlauts: \b does not know them, and many people type "ue". */
const fold = (text: string) => text.replace(/[äöüÄÖÜß]/g, (c) => ({ ä: "ae", ö: "oe", ü: "ue", ß: "ss" })[c.toLowerCase()] ?? c);

/** Only looking something up? Then from where. */
function lookup(text: string): "data" | "web" | "question" | null {
  if (text.length > 400 || !ASKS.test(text) || WANTS_MORE.test(text) || CHANGES.test(text)) return null;
  if (EXPLICIT_WEB.test(text)) return "web";
  return OWN_DATA.test(text) ? "data" : WEB.test(text) ? "web" : "question";
}

function kindOf(text: string): TaskKind {
  if (text.length > 12000) return "long";
  if (DEFINITION.test(text)) return "chat";
  if (text.length < 160 && THANKS.test(text) && !CODE_ACTION.test(text) && !text.includes("?")) return "chat";
  if (MODULE_LINE.test(text) || CODE_SYNTAX.test(text) || (TECH.test(text) && (CODE_ACTION.test(text) || CODE_PROBLEM.test(text)))) return "code";
  if (ONLY_FIELDS.test(text) && !/\b(?:und|oder|dann|danach|and|or|then)\b/i.test(text) &&
      !WANTS_MORE.test(text) && !CHANGES.test(text) && !COMPLEX.test(text) && !REVIEW.test(text)) return "data";
  const found = lookup(text);
  if (found) return found;
  if ((PRODUCT.test(text) || PROGRAMMING.test(text)) && !HOW_QUESTION.test(text)) return "code";
  if (text.length > 1200 || COMPLEX.test(text) || REVIEW.test(text)) return "analysis";
  if (ENTRY.test(text)) return "data";
  if (text.length < 160 && BRIEF.test(text) && !EXTERNAL_EFFECT.test(text)) return "question";
  if (EXTERNAL_EFFECT.test(text)) return "effect";
  return text.length < 160 && !WORK.test(text) && !/[?].*[?]/s.test(text) ? "chat" : "text";
}

// Classify the person's instructions, never HTML, field values or URL paths.
// Only hands-on work qualifies. Building or debugging a form is still coding.
const FORM = /\b(?:\w*formular(?:e|en|s)?|bewerbung(?:sfragen?)?|antrag|form[s]?|application(?: questions?)?|fields?|feld(?:er)?)\b/i;
const NAVIGATE = /\b(?:oeffne\w*|auf(?:rufen?|machen?)|ruf\w* .{0,80}\bauf|geh\w* (?:auf|zu)|besuch\w*|klick\w*|open|visit|navigate|click|go to)\b/i;
const FILL = /\b(?:(?:aus|ein|vor)?fuell\w*|auszufuell\w*|eintrag\w*|trag\w* .{0,80}\bein|(?:pre)?fill\w*|complete|enter|submit|absende\w*)\b/i;
const QUESTIONS = /\b(?:bewerbungsfragen?|motivation\w*|anschreiben|cover letter|application questions?|essay\w*|ueberzeugend\w*|persuasive|tailor\w*|justify|begruend\w*)\b/i;
const DEVELOP = /\b(?:bau(?:e|en)?|implement\w*|programmier\w*|debug\w*|beheb\w*|entwick\w*|fix|build|develop\w*|refactor\w*)\b/i;

/** An offer of tools only. Read-only instructions and permissions still apply. */
export function requestsFormFill(task: string): boolean {
  const request = fold(task).replace(/https?:\/\/\S+/gi, " URL ");
  return (FORM.test(request) || /\b(?:browser|url|link)\b/i.test(request)) && FILL.test(request) &&
    !DEVELOP.test(request) && !/\b(?:nicht|kein\w*|ohne)\s+(?:aus)?fuell\w*|\b(?:do not|don['’]t|never|without) (?:pre)?fill\w*/i.test(request);
}

function browserWork(text: string): TaskDemand["browser"] {
  const request = text.replace(/https?:\/\/\S+/gi, " URL ");
  if (WANTED.test(request) && /\b(?:modell?|frontier|premium-?modell?)\b/i.test(request)) return;
  const form = FORM.test(request);
  const target = /\b(?:browser|web-?seite|web-?site|seite|page|url|link)\b/i.test(request);
  const answers = form && QUESTIONS.test(request) && /\b(?:beantwort\w*|formulier\w*|schreib\w*|answer|draft|write)\b/i.test(request);
  if (!answers && !((target || form) && (FILL.test(request) || NAVIGATE.test(request)))) return;
  if (DEVELOP.test(request) || MODULE_LINE.test(request) || CODE_SYNTAX.test(request) || PROGRAMMING.test(request)) return;
  return answers || COMPLEX.test(request) || REVIEW.test(request) || QUESTIONS.test(request) ? "complex" : "routine";
}

export function taskDemand(input: DemandInput): TaskDemand {
  const text = fold((input.task ?? "").trim());
  const tools = new Set(input.usedTools ?? []);
  const browser = browserWork(text);
  let kind: TaskKind = browser === "routine" ? "effect" : browser === "complex" ? "analysis" : kindOf(text);
  // Work that is already running says more than the wording.
  if (kind !== "long" && (tools.has("execute_command") || tools.has("github_search_code") ||
      (tools.has("github_read_path") && (kind === "code" || input.continuation)))) kind = "code";
  if (BASE[kind] < BASE.effect && [...tools].some((tool) => EFFECT_TOOLS.has(tool))) kind = "effect";

  const heavy = BASE[kind] >= 4;
  const factors: DemandFactor[] = [{ factor: kind, points: BASE[kind] }];
  const add = (factor: DemandFactor["factor"], points: number) => { if (points > 0) factors.push({ factor, points }); };
  // Many fields, long pasted details and successful navigation are not failures.
  // Stronger evidence (actual code tools or an explicit model request) wins.
  if (browser && kind !== "code") {
    if (input.stuck && !heavy) add("stuck", 4 - BASE[kind]);
    const large = heavy || !!input.stuck;
    return { browser, kind, factors, points: large ? 4 : BASE[kind],
      level: large ? "large" : "medium", profile: large ? "reasoning" : "general" };
  }
  const thorough = new Set((text.match(THOROUGH) ?? []).map((word) => word.toLowerCase().slice(0, 7))).size;
  // "Explain in detail" is a longer answer. "Analyse in detail" is harder work.
  add("thorough", thorough > 1 ? 3 : thorough ? (heavy ? 2 : 1) : 0);
  add("product", PRODUCT.test(text) && heavy ? 2 : 0);
  add("steps", (text.match(/^\s*(?:[-*•]|\d{1,2}[.)])\s+\S/gm) ?? []).length >= 3 ? 1 : 0);
  // Above 12000 characters the length is already the kind of work.
  add("length", kind === "long" ? 0 : (text.length >= 400 ? 1 : 0) + (text.length >= 1500 ? 1 : 0));
  add("rounds", !heavy && (input.iteration ?? 0) >= LONGER_THAN_EXPECTED ? 2 : 0);
  add("wanted", WANTED.test(text) ? 7 : 0);
  let points = factors.reduce((sum, factor) => sum + factor.points, 0);
  if (input.stuck && points < 4) { add("stuck", 4 - points); points = 4; }

  const level: TaskLevel = points <= 1 ? "small" : points <= 3 ? "medium" : points <= 6 ? "large" : "top";
  const profile: ModelProfile = kind === "code" ? "code" : kind === "long" ? "long_context"
    : level === "small" ? "fast" : level === "medium" ? "general" : "reasoning";
  return { kind, level, points, factors, profile };
}

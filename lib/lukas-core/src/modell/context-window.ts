// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type OpenAI from "openai";
import { logger } from "../logger";
import { BILD_MARKE } from "./bild-marke";
import { activeRoutingTask, previousRoutingTask } from "./model-router";
import { kontextObergrenze } from "./kontext-stufe";

/*
 * Wie viel Gespraech ueberhaupt mitgeschickt wird.
 *
 * Der Wert stand auf 220.000 Zeichen — rund 60.000 Tokens. Erreicht ein Thread
 * diese Groesse, wird er ab dann jede Runde in voller Laenge erneut bezahlt,
 * und ein Zug mit zehn Werkzeugrunden zehnmal. Fuer ein Modellfenster war das
 * grosszuegig gedacht; fuer die Rechnung ist es der teuerste Posten ueberhaupt.
 *
 * Kurze Unterhaltungen brauchen standardmaessig nur 32.000 Zeichen.
 * Code, Analysen, Recherchen und komplexe Auftraege behalten 60.000.
 * Was davor liegt, ist NICHT verloren: der Rohverlauf bleibt vollstaendig in
 * der Datenbank, relevante Stellen kommen per gezieltem Memory-Retrieval zurueck.
 * Beide Grenzen sind per Umgebungsvariable anpassbar.
 */
const DEFAULT_MAX_CONTEXT_CHARS = 32_000;
const DEFAULT_COMPLEX_CONTEXT_CHARS = 60_000;
const SCHNITT_STUFE = 4;

function contentCost(content: unknown): number {
  if (typeof content === "string") return content.length;
  if (!Array.isArray(content)) return 200;

  let total = 0;
  for (const part of content as any[]) {
    if (part?.type === "text") total += String(part.text ?? "").length;
    else if (part?.type === "image_url") total += 2500; // Bildtokens statt Base64-Laenge schaetzen.
    else if (part?.type === "file") total += 8000;
    else total += 500;
  }
  return total;
}

function messageCost(message: OpenAI.Chat.Completions.ChatCompletionMessageParam): number {
  const m = message as any;
  let total = 100 + contentCost(m.content);
  if (Array.isArray(m.tool_calls)) {
    total += m.tool_calls.reduce(
      (sum: number, tc: any) =>
        sum + String(tc?.function?.name ?? "").length + String(tc?.function?.arguments ?? "").length + 100,
      0,
    );
  }
  return total;
}

/*
 * WAS DIE GRENZE ZAEHLT — und warum sich das geaendert hat.
 *
 * Bisher zaehlte der System-Prompt mit. Der ist mit Seele, Werkzeugregeln,
 * Erinnerungen und Zustand 16.000 bis 25.000 Zeichen lang; von 32.000 blieben
 * damit fuer den eigentlichen Verlauf oft unter 10.000 — zwei, drei Wechsel.
 * Lukas "vergass" so mitten im Gespraech, worueber gerade geredet wurde, und
 * das war kein Modellfehler, sondern diese Rechnung.
 *
 * Jetzt gelten die Standardgrenzen (32k/60k) NUR fuer den Verlauf. Wer
 * LUKAS_CONTEXT_MAX_CHARS setzt, setzt weiterhin eine GESAMTgrenze inklusive
 * System-Prompt — eine ausdrueckliche Kostengrenze bleibt eine.
 */
function kontextGrenze(messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[], faktor = 1): { grenze: number; gesamt: boolean } {
  const explizit = Number(process.env.LUKAS_CONTEXT_MAX_CHARS);
  const basis = Number.isFinite(explizit) && explizit > 0
    ? { grenze: Math.max(12_000, Math.floor(explizit)), gesamt: true }
    : { grenze: maxContextChars(messages), gesamt: false };
  // Hoehere Kontextstufe: Grundgrenze mal Faktor, gedeckelt durch die
  // Obergrenze, aber nie unter der Grundgrenze (kontext-stufe.ts).
  if (!(faktor > 1)) return basis;
  return { ...basis, grenze: Math.max(basis.grenze, Math.min(Math.floor(basis.grenze * faktor), kontextObergrenze())) };
}

function maxContextChars(messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[]): number {

  // Die letzten echten Nutzer-Nachrichten bestimmen die Tiefe. Ein kurzes
  // "weiter" nach einer Code-Recherche darf den erforderlichen Kontext
  // nicht wegwerfen. Die History und alle Memories bleiben unveraendert.
  const users = messages.filter(m => m.role === "user" && !isToolImage(m));
  const current = users.at(-1);
  const text = typeof current?.content === "string" ? current.content : Array.isArray(current?.content)
    ? current.content.filter(p => p.type === "text").map(p => (p as { text: string }).text).join("\n") : "";
  const aufgabe = activeRoutingTask(text, previousRoutingTask(users, text)).slice(-4000);
  const komplex = /repo|github|typescript|javascript|python|code|programmier|implementier|skript|debug|deploy|fehler|recherch|analys|strategie|architektur|verglei|audit|projekt|website|webseite|https?:|datei|dokument|konzept|mehrere|schritt.fuer.schritt/i.test(aufgabe) ||
    Boolean(current && typeof current.content !== "string");
  if (!komplex) return DEFAULT_MAX_CONTEXT_CHARS;
  const configured = Number(process.env.LUKAS_CONTEXT_COMPLEX_MAX_CHARS ?? DEFAULT_COMPLEX_CONTEXT_CHARS);
  return Number.isFinite(configured) && configured > 0
    ? Math.max(DEFAULT_MAX_CONTEXT_CHARS, Math.floor(configured))
    : DEFAULT_COMPLEX_CONTEXT_CHARS;
}

function isToolImage(message: OpenAI.Chat.Completions.ChatCompletionMessageParam): boolean {
  return Array.isArray(message.content) && message.content.some((p: any) =>
    p?.type === "text" && String(p.text ?? "").includes(BILD_MARKE));
}

/**
 * Alles bleibt dauerhaft in DB/Memory. Nur wenn ein Thread groesser als das
 * aktive Modellfenster wird, wird fuer DIESEN Modellaufruf ein Suffix gepackt.
 * Der aktuelle Turn bleibt immer drin; alte relevante Stellen kommen bereits
 * ueber buildSystemPrompt -> memoryContextFor aus dem Originalarchiv zurueck.
 */
export function fitLukasContext(
  messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[],
  faktor = 1,
): OpenAI.Chat.Completions.ChatCompletionMessageParam[] {
  return passeKontextAn(messages, faktor).messages;
}

/** Wie fitLukasContext, meldet aber zusaetzlich, wie viele Nachrichten weggefallen sind. */
export function passeKontextAn(
  messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[],
  faktor = 1,
): { messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[]; weggelassen: number } {
  const { grenze, gesamt } = kontextGrenze(messages, faktor);
  const systemMessages = messages.filter((m) => m.role === "system");
  const nonSystem = messages.filter((m) => m.role !== "system");
  const systemCost = systemMessages.reduce((sum, message) => sum + messageCost(message), 0);
  const verlaufCost = nonSystem.reduce((sum, message) => sum + messageCost(message), 0);
  if ((gesamt ? systemCost + verlaufCost : verlaufCost) <= grenze) return { messages, weggelassen: 0 };

  const budget = gesamt ? Math.max(0, grenze - systemCost - 1500) : grenze;
  // Ganze Dialogzuege statt einzelner Nachrichten: aktuelle Frage und alle
  // zusammengehoerigen Werkzeugaufrufe/-ergebnisse bleiben beieinander.
  const groups: typeof nonSystem[] = [];
  for (const message of nonSystem) {
    const toolImage = isToolImage(message);
    if ((message.role === "user" && !toolImage) || groups.length === 0) groups.push([]);
    groups[groups.length - 1].push(message);
  }
  const kosten = groups.map((g) => g.reduce((sum, m) => sum + messageCost(m), 0));
  let start = groups.length;
  let used = 0;
  for (let i = groups.length - 1; i >= 0; i--) {
    // Protect the immediately preceding exchange as well as the current one.
    // Optional memory must not displace the answer a follow-up refers to.
    if (groups.length - i > 2 && used + kosten[i] > budget) break;
    start = i;
    used += kosten[i];
  }
  /*
   * SCHNITT IN STUFEN statt Zug um Zug.
   *
   * Rueckt der Anfang des Verlaufs mit jeder Nachricht um einen Wechsel nach,
   * ist der Praefix jedes Mal ein anderer — der Anbieter-Cache trifft den
   * Verlauf dann NIE, und jeder Zug zahlt ihn voll. Der Schnitt springt
   * deshalb in Schritten von SCHNITT_STUFE Wechseln: ein paar Nachrichten lang
   * bleibt der Anfang byte-gleich und wird zum Cache-Preis gelesen. Es wird nur
   * MEHR gekuerzt als noetig, nie weniger — die Grenze haelt.
   */
  const stufe = Math.ceil(start / SCHNITT_STUFE) * SCHNITT_STUFE;
  start = Math.min(stufe, Math.max(0, groups.length - 2));
  const kept = groups.slice(start).flat();
  used = kosten.slice(start).reduce((a, b) => a + b, 0);
  while (kept[0]?.role === "tool") kept.shift();
  if ((gesamt ? systemCost : 0) + used > grenze) {
    logger.info({ systemCost, currentTurnCost: used, grenze }, "Aktueller Zug ueberschreitet Kontextziel; bleibt vollstaendig");
  }

  const dropped = nonSystem.length - kept.length;
  // No eviction in a long single turn. Keep the original prefix, including
  // the position of safety and progress messages. No spurious archive hint.
  if (dropped === 0) return { messages, weggelassen: 0 };
  const archiveHint: OpenAI.Chat.Completions.ChatCompletionSystemMessageParam = {
    role: "system",
    content:
      `KONTEXTFENSTER-HINWEIS: ${dropped} ältere Nachrichten dieses Threads sind aus Platzgründen ` +
      `nicht wörtlich in diesem einzelnen Modellaufruf enthalten. Sie sind NICHT vergessen oder gelöscht: ` +
      `sie liegen im kanonischen Chat-Archiv und im Lukas-Gedächtnis. Relevante alte Originalstellen wurden ` +
      `für die aktuelle Frage bereits per Memory-Retrieval gesucht; bei weiterer Unsicherheit nutze query_memory.`,
  };

  logger.info({ verlaufCost, systemCost, grenze, gesamt, dropped, kept: kept.length }, "Lukas context window packed");
  return { messages: [...systemMessages, archiveHint, ...kept], weggelassen: dropped };
}

/*
 * DER WECHSELNDE TEIL GEHOERT HINTER DEN VERLAUF.
 *
 * Der System-Prompt endet auf Gefuehlszustand, Erinnerungen, Budget — Dinge,
 * die sich mit jeder Nachricht aendern. Stand das vor dem Verlauf, war der
 * Praefix ab dort jedes Mal neu: der Verlauf (bei langen Gespraechen der
 * groesste Posten) wurde zwischen zwei Nachrichten NIE aus dem Cache gelesen.
 *
 * Jetzt: stabiler Kern -> Verlauf -> aktueller Stand -> aktuelle Frage. Der
 * Kern und alle frueheren Wechsel sind byte-gleich zur letzten Nachricht.
 * Inhaltlich ist es eher besser: Erinnerungen zur Frage stehen direkt vor ihr.
 *
 * Nur fuer Anbieter, die System-Eintraege mitten im Verlauf sauber annehmen
 * (OpenAI). Anthropic sammelt alle System-Teile ohnehin oben ein und hat dafuer
 * eigene Cache-Marken; lokale Chat-Vorlagen vertragen es nicht immer.
 */
export function wechselndenTeilHinterVerlauf(
  messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[],
  trenner: string,
): OpenAI.Chat.Completions.ChatCompletionMessageParam[] {
  const idx = messages.findIndex((m) => m.role === "system" && typeof m.content === "string" && m.content.includes(trenner));
  if (idx < 0) return messages;
  const [stabil, ...rest] = (messages[idx].content as string).split(trenner);
  const wechselnd = rest.join("\n").trim();
  let ziel = -1;
  for (let i = messages.length - 1; i > idx; i--) {
    if (messages[i].role === "user" && !isToolImage(messages[i])) { ziel = i; break; }
  }
  const out = [...messages];
  if (ziel < 0 || !wechselnd) {
    out[idx] = { role: "system", content: wechselnd ? `${stabil}\n${wechselnd}` : stabil };
    return out;
  }
  out[idx] = { role: "system", content: stabil.trimEnd() };
  out.splice(ziel, 0, { role: "system", content: `AKTUELLER STAND (gilt für die folgende Nachricht):\n${wechselnd}` });
  return out;
}

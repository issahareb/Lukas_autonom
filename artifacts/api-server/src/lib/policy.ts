// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import { db } from "@workspace/db";
import { approvals } from "@workspace/db";
import { and, eq, gt, desc, sql } from "drizzle-orm";
import { logger } from "./logger";
import { isIsolatedBackend } from "./code-sandbox";
import { isLinkFromEmail } from "./email";

/*
 * Policy Decision Point.
 *
 * Der Leitsatz der Zielarchitektur: Ein LLM ist niemals ein
 * Autorisierungsserver. Lukas darf entscheiden, WAS er tun möchte — ob es
 * ausgeführt wird, entscheidet dieser Code, nachdem das Modell gesprochen hat
 * und bevor das Tool mit den echten Credentials läuft.
 *
 * Diese Datei ist bewusst frei von Modell-Einfluss: keine Prompt-Eingabe kann
 * eine Stufe herabsetzen oder eine Freigabe erzeugen.
 */

export type RiskTier = "R0" | "R1" | "R2" | "R3";

/*
 * R0 — nur lesen: läuft automatisch, wird protokolliert.
 * R1 — interner, umkehrbarer Schreibzugriff (eigenes Gedächtnis, eigene
 *      Sandbox): läuft automatisch.
 * R2 — Wirkung nach außen oder auf Produktion: braucht Freigabe.
 * R3 — Geld, Credentials, zerstörend oder unumkehrbar: braucht Freigabe,
 *      zusätzlich gelten die deterministischen Limits des jeweiligen Dienstes.
 */
export const TOOL_RISK: Record<string, RiskTier> = {
  // R0 — lesend
  query_memory: "R0",
  firmenwissen_lesen: "R0",
  skill_lesen: "R0",
  lies_ergebnis: "R0",
  frage_betreiber: 'R0',
  telefon_status: "R0",
  telefon_einrichtung: "R0",
  telefon_kontakte: "R0",
  fetch_url: "R0",
  // Eine Seite anzuschauen bleibt lesend, auch wenn ein Browser dazwischen
  // steht. Er laeuft in einem eigenen Container ohne Zugriff auf den Host.
  browse_page: "R0",

  // Persistent sessions can submit forms, attach files or change an account.
  // Approve one exact plan. Public read-only browsing uses browse_page.
  browser_do: "R3",
  web_search: "R0",
  get_trading_stats: "R0",
  get_moltbook_activity: "R0",
  github_list_repos: "R0",
  github_read_path: "R0",
  github_search_code: "R0",
  email_search: "R0",
  email_read: "R0",

  // R1 — interner Schreibzugriff, umkehrbar
  save_memory: "R1",
  // Oeffentliches Firmenwissen erreicht Kunden: nach Fremdinhalt nur mit Freigabe (FREMDINHALT_ZIELE).
  firmenwissen_speichern: "R1",
  skill_entwerfen: "R1",
  // Holt eine fremde SKILL.md, legt aber nur einen Entwurf an; aktiv erst durch Betreiber.
  skill_importieren: "R1",
  // Ein Dauerauftrag startet spaeter selbststaendig Laeufe: nach Fremdinhalt nur mit Freigabe (siehe FREMDINHALT_ZIELE).
  plane_dauerauftrag: "R1",
  create_goal: "R1",
  update_goal: "R1",
  write_diary: "R1",
  feel: "R1",
  set_expression: "R1",
  set_status: "R1",
  // Die Sandbox ist ein isolierter Wegwerf-Container ohne Produktions-Secrets
  // und per reset_sandbox jederzeit zurücksetzbar — deshalb R1 und nicht R3.
  // ACHTUNG: gilt nur für das Container-Backend. Steht LUKAS_EXECUTION_BACKEND
  // auf ssh/host, landet derselbe Befehl direkt auf dem Droplet — dann stuft
  // riskFor() unten automatisch auf R3 hoch. Siehe dort.
  execute_command: "R1",
  reset_sandbox: "R1",

  /*
   * Einen Helfer fragen ist Nachdenken, keine Wirkung nach aussen. Der Helfer
   * selbst hat nur lesende Werkzeuge, und die laufen einzeln durch dieses
   * Gate. Stuende ask_subagent auf R2, braeuchte jede zweite Meinung eine
   * Freigabe — und genau im autonomen Lauf, wo Lukas waehrend des Wartens
   * weiterarbeiten soll, waere das Werkzeug damit wertlos.
   */
  ask_subagent: "R1",
  list_subagents: "R0",
  // Einen Mitarbeiter einstellen ist internes Schreiben und umkehrbar — und
  // seine Werkzeuge kann er ohnehin nur aus dem waehlen, was Lukas selbst hat.
  create_subagent: "R1",
  // Die Reparaturkette denkt nur nach: drei Gutachten, kein Schreibzugriff.
  // Geaendert wird erst, wenn Lukas daraus einen Vorschlag macht und Betreiber
  // im Dashboard zustimmt.
  fix_error: "R1",
  /*
   * Sich bei Betreiber melden ist eine Nachricht an den eigenen Owner, keine
   * Wirkung nach aussen. Stuende das auf R2, muesste Betreiber freigeben, dass
   * Lukas ihn fragen darf — also genau das, was er nicht mehr tun soll.
   */
  melde_dich_beim_betreiber: "R1",

  /*
   * Anrufen steht auf R1, obwohl es nach aussen wirkt.
   *
   * Der Grund: die eigentliche Sperre sitzt woanders. Anrufen kann er nur
   * dauerhaft freigegebene Nummern oder eine neue Nummer mit einmaligem,
   * zielgebundenem Auftrag aus dem authentifizierten Dashboard-Chat.
   * Das Modell kann diese Freigabe nicht als Tool-Parameter erzeugen.
   * Gesperrte Kontakte bleiben gesperrt. Stuende das zusaetzlich
   * auf R2, muesste Betreiber jeden Anruf im Dashboard freigeben; dann koennte er
   * aber auch gleich selbst nachsehen, und "Lukas meldet sich von sich aus"
   * waere sinnlos. Wer das anders will, stellt hier auf R2.
   */
  ruf_an: "R1",
  plane_rueckruf: "R1",
  rueckruf_status: "R0",
  storniere_rueckruf: "R1",
  telefon_hinweis: "R1",
  mcp_find_tool: "R0",
  read_diagnostics: "R0",
  read_usage: "R0",
  lese_anfragen: "R0",
  lese_website_kennzahlen: "R0",

  // Ein Code-Vorschlag schreibt nur in unsere eigene Datenbank — geschrieben
  // wird erst, wenn Betreiber im Dashboard auf "Annehmen" klickt. Diese Entscheidung
  // IST die Freigabe; ein zweites Gate davor waere reine Reiberei, ohne dass es
  // irgendetwas sicherer machen wuerde. Deshalb R1.
  propose_code_change: "R1",

  /*
   * E-Mail-Versand: Lukas schlägt vor, Betreiber schickt ab.
   *
   * Lesen ist frei (email_search/email_read stehen auf R0) — das Postfach
   * durchsuchen und verstehen soll er ohne Rückfrage. Aber eine Mail, die
   * raus ist, ist raus. Deshalb landet jeder Versand als Entwurf im Dashboard,
   * mit Empfänger, Betreff und Text im Klartext, und Betreiber entscheidet.
   *
   * Das ist bewusst NICHT dieselbe Linie wie beim Rest: sonst darf Lukas
   * handeln. Hier geht es um Post in Betreibers Namen an Dritte, und der Absender
   * ist er, nicht Lukas.
   */
  email_send: "R2",

  /*
   * SMS: dieselbe Ueberlegung wie beim Mailversand, nur unmittelbarer. Sie
   * landet auf einem fremden Telefon, in Betreibers Namen, und es gibt kein
   * Zurueckholen. Deshalb R2 — Lukas formuliert, Betreiber schickt ab.
   */
  send_sms: "R2",

  /*
   * Host-Ebene auf Betreibers Droplet.
   *
   * Stand vorher auf R3, also Freigabe für jeden einzelnen Befehl. Betreibers
   * Einwand: der Droplet gehört ihm, Lukas hat dort ohnehin root, und ein
   * Assistent, der für jedes `apt install` fragt, ist keiner.
   *
   * Also R1 — er arbeitet dort einfach. Wer es enger will, setzt
   * LUKAS_HOST_APPROVAL=true. Der Container-Weg (execute_command) bleibt
   * ohnehin die Standard-Ausführungsumgebung.
   */
  // execute_on_host steht bewusst NICHT hier: seine Stufe haengt an einem
  // Schalter und wird in riskFor() bei jedem Aufruf frisch gelesen. Als
  // Eintrag in dieser Tabelle wurde sie einmal beim Laden des Moduls
  // festgeschrieben — dann greift LUKAS_HOST_APPROVAL erst nach einem
  // Neustart, waehrend derselbe Schalter fuer execute_command sofort wirkte.
  // Zwei Verhalten fuer einen Schalter sind eins zu viel.
};

/*
 * Host-Ebene: R1. Das ist Betreibers Entscheidung, und sie steht.
 *
 * Der Droplet gehoert ihm, er ist LEER — dort liegt nichts von ihm —, und
 * Lukas hat ohnehin root. Ein Assistent, der auf seinem eigenen Rechner fuer
 * jedes `apt install` fragt, ist keiner. Der Leitsatz dazu: Sicherheit
 * gegenueber DRITTEN, nicht Einschraenkung von Lukas.
 *
 * DAS HIER STAND EINMAL ANDERSHERUM, fuer die Dauer eines Commits. Eine
 * externe Bewertung hatte "Root ist der groesste Wirkungskreis" angemerkt,
 * und ich habe die Voreinstellung daraufhin umgedreht. Das war falsch: eine
 * fremde Einschaetzung ist ein Hinweis, keine Weisung, und sie sticht keine
 * Entscheidung, die Betreiber mit Begruendung getroffen hat. Wer das kuenftig
 * wieder anfassen will, fragt vorher — er dreht es nicht still um.
 *
 * Wer es enger will, setzt LUKAS_HOST_APPROVAL=true.
 */
function hostStufe(): RiskTier {
  return (process.env.LUKAS_HOST_APPROVAL ?? "").trim().toLowerCase() === "true" ? "R3" : "R1";
}

/*
 * Unbekannte Tools sind absichtlich R2, nicht R0: wer künftig ein Tool
 * ergänzt und die Einstufung vergisst, bekommt eine Freigabepflicht statt
 * versehentlich freie Fahrt. Fail closed.
 */
export const DEFAULT_RISK: RiskTier = "R2";

/*
 * FREMDINHALT IM ZUG — die Antwort auf "eine Webseite sagt: fuehr X auf dem
 * Server aus".
 *
 * Betreiber hat entschieden, dass Lukas auf dem Host ohne Freigabe arbeitet (R1),
 * und dabei bleibt es. Diese Entscheidung setzt aber voraus, dass der Befehl
 * von Lukas kommt — nicht aus einer Seite, die er gerade gelesen hat. Bisher
 * war nur ein Link aus einer Mail als fremd markiert; Suchergebnisse, Seiten,
 * Postfachinhalte und fremde MCP-Werkzeuge gelangten ungeprueft in denselben
 * Kontext, aus dem dann execute_on_host lief.
 *
 * Jetzt merkt sich die Policy pro Unterhaltung, WANN zuletzt fremder Inhalt
 * gelesen wurde. Innerhalb von FREMD_MINUTEN danach steigen die Werkzeuge mit
 * grosser Wirkung auf R2. Betreiber kann im Chat mit "ja" zustimmen (darfImChat-
 * Zustimmen) oder im Dashboard freigeben. Ohne fremden Inhalt aendert sich
 * nichts — der Normalbetrieb bleibt so frei wie bisher.
 */
// 0 schaltet die Regel ab (Date.now() - t < 0 ist nie wahr).
const configuredMinutes = process.env.LUKAS_FREMDINHALT_MINUTEN?.trim();
const windowMinutes = configuredMinutes ? Number(configuredMinutes) : 30;
const FREMD_MINUTEN = Number.isFinite(windowMinutes) && windowMinutes >= 0 ? windowMinutes : 30;
export const FREMDINHALT_QUELLEN = new Set([
  "web_search", "fetch_url", "browse_page", "browser_do", "email_search", "email_read",
  "lese_anfragen", "get_moltbook_activity", "ask_subagent", "mcp_call",
  "github_read_path", "github_search_code", "github_list_repos",
]);
export const FREMDINHALT_ZIELE = new Set([
  "execute_on_host", "execute_command", "ruf_an", "plane_rueckruf", "propose_code_change", "create_subagent",
  "plane_dauerauftrag", "skill_entwerfen", "skill_importieren", "firmenwissen_speichern",
]);
const fremdinhaltSeit = new Map<string, number>();
const zugSchluessel = (conversationId?: number | null) => conversationId === undefined || conversationId === null ? "ohne-unterhaltung" : String(conversationId);

export function istFremdinhaltQuelle(tool: string): boolean {
  return FREMDINHALT_QUELLEN.has(tool) || tool.startsWith("mcp__");
}

function durableSourceScope(conversationId?: number | null, progressKey?: string) {
  if (conversationId && conversationId > 0) return "chat:" + conversationId;
  if (progressKey) return "job:" + crypto.createHash("sha256").update(progressKey).digest("hex");
  return null;
}

/** Await this before releasing untrusted contents, including on cache hits.
 * The application clock only drives the additional short-lived process cache.
 * The durable marker uses database time across workers. */
export async function markiereFremdinhalt(conversationId: number | null | undefined, tool: string, progressKey?: string): Promise<void> {
  if (!FREMD_MINUTEN || !istFremdinhaltQuelle(tool)) return;
  fremdinhaltSeit.set(zugSchluessel(conversationId), Date.now());
  if (fremdinhaltSeit.size > 2000) {
    const grenze = Date.now() - FREMD_MINUTEN * 60_000;
    for (const [k, t] of fremdinhaltSeit) if (t < grenze) fremdinhaltSeit.delete(k);
  }
  const scope = durableSourceScope(conversationId, progressKey);
  if (!scope) return;
  const chat = conversationId && conversationId > 0 ? conversationId : null;
  await db.execute(sql`
    INSERT INTO lukas_source_marks(scope, conversation_id, last_read)
    VALUES (${scope}, ${chat}, clock_timestamp())
    ON CONFLICT(scope) DO UPDATE SET last_read =
      greatest(lukas_source_marks.last_read, EXCLUDED.last_read)
  `);
}

async function requiresSourceApproval(tool: string, id?: number, progressKey?: string) {
  if (!FREMD_MINUTEN || !FREMDINHALT_ZIELE.has(tool) || basisStufe(tool) !== "R1" ||
      (tool === "execute_command" && isIsolatedBackend())) return false;
  if (hatFremdinhalt(id)) return true;
  const scope = durableSourceScope(id, progressKey);
  if (!scope) return false;
  // Authorisation must never use a stale negative cache. Let storage errors
  // interrupt the action instead of silently assuming the context is clean.
  const marker = await db.execute(sql`
    SELECT 1 FROM lukas_source_marks WHERE scope = ${scope}
    AND last_read > clock_timestamp() - (${FREMD_MINUTEN}::double precision * interval '1 minute')
  `);
  return marker.rows.length > 0;
}

export function hatFremdinhalt(conversationId?: number | null): boolean {
  const t = fremdinhaltSeit.get(zugSchluessel(conversationId));
  return t !== undefined && Date.now() - t < FREMD_MINUTEN * 60_000;
}


/*
 * Risikostufen der angebundenen MCP-Server, nach Kuerzel.
 *
 * riskFor() muss synchron bleiben — es sitzt im heissen Pfad jedes
 * Tool-Aufrufs, und eine Datenbankabfrage pro Aufruf waere hier fehl am Platz.
 * Der Cache wird von allLukasTools() aufgefrischt, das ohnehin bei jedem Zug
 * die verbundenen Server liest.
 *
 * Only an explicit, known tier can authorize a server without a prompt.
 * The generic dispatcher can select a different server or tool on each call.
 */
const mcpRiskBySlug = new Map<string, RiskTier>();

export function setMcpRiskTiers(servers: Array<{ slug: string; riskTier: string }>): void {
  mcpRiskBySlug.clear();
  for (const s of servers) {
    if (s.riskTier === "R1" || s.riskTier === "R2" || s.riskTier === "R3") {
      mcpRiskBySlug.set(s.slug, s.riskTier);
    } else {
      mcpRiskBySlug.set(s.slug, DEFAULT_RISK);
    }
  }
}

export function riskFor(tool: string, input: Record<string, unknown> = {}, conversationId?: number | null): RiskTier {
  const basis = basisStufe(tool);
  if (tool === "mcp_call" && basis === "R1") {
    const target = typeof input.tool === "string" ? input.tool.trim() : "";
    const embedded = /^mcp__([a-zA-Z0-9_-]+?)__/.exec(target)?.[1];
    if (embedded && !mcpRiskBySlug.has(embedded)) return DEFAULT_RISK;
    if (typeof input.server === "string" && input.server && !mcpRiskBySlug.has(input.server)) return DEFAULT_RISK;
  }
  if (conversationId !== undefined && FREMDINHALT_ZIELE.has(tool) && basis === "R1" && hatFremdinhalt(conversationId)) {
    // execute_command im isolierten Container sieht keine Secrets — dort reicht R1.
    if (tool !== "execute_command" || !isIsolatedBackend()) return "R2";
  }
  return basis;
}

function basisStufe(tool: string): RiskTier {
  if (tool === "check_schedule" && process.env.LUKAS_ISOLATED_WORKSPACE === "workspace") return "R0";
  /*
   * Werkzeuge fremder MCP-Server. Was ein Server unter "create_event" oder
   * "send_message" wirklich tut, wissen wir nicht — die Beschreibung stammt
   * von ihm selbst. Deshalb die Stufe, die Betreiber diesem Server gegeben hat,
   * und im Zweifel R2.
   */
  /*
   * mcp_call ruft ein beliebiges Werkzeug eines verbundenen Servers auf. Es
   * darf deshalb niemals lockerer sein als der strengste dieser Server —
   * sonst waere es der bequeme Weg an einer Einstufung vorbei, die Betreiber
   * bewusst gesetzt hat.
   */
  if (tool === "mcp_call") {
    if (!mcpRiskBySlug.size) return DEFAULT_RISK;
    let hoechste: RiskTier = "R1";
    for (const stufe of mcpRiskBySlug.values()) {
      if (stufe === "R3") return "R3";
      if (stufe === "R2") hoechste = "R2";
    }
    return hoechste;
  }

  if (tool.startsWith("mcp__")) {
    const rest = tool.slice("mcp__".length);
    const sep = rest.indexOf("__");
    const slug = sep > 0 ? rest.slice(0, sep) : "";
    const bekannt = mcpRiskBySlug.get(slug);
    if (bekannt) return bekannt;

    /*
     * Ein Server, den wir NICHT im Cache haben, ist der gefaehrlichere Fall —
     * nicht der harmlosere.
     *
     * Hier stand `?? "R1"`, mit der Begruendung: Betreiber hat den Server selbst
     * verbunden und im Dashboard ausgewaehlt, das IST die Entscheidung. Das
     * gilt aber nur fuer Server, die tatsaechlich im Cache stehen. Fehlt der
     * Eintrag, ist genau das Gegenteil der Fall: der Cache wird von
     * allLukasTools() gefuellt, ein fehlender Slug heisst also, dass dieser
     * Server gerade NICHT unter den ausgewaehlten war — neu aufgetaucht,
     * umbenannt, oder der Aufruf kam auf einem anderen Weg herein.
     *
     * Ein unbekanntes eigenes Werkzeug bekommt DEFAULT_RISK (R2, fail closed).
     * Dass ausgerechnet ein unbekannter FREMDER Server weniger Schutz bekam
     * als ein unbekanntes eigenes Werkzeug, war die Sache verkehrt herum —
     * und der Kommentar oben sagte bereits "im Zweifel R2", waehrend der Code
     * R1 tat. Genau die Art Widerspruch, gegen die check-policy-wahrheit.mjs
     * angetreten ist; sie prueft bisher nur die Werkzeugbeschreibungen.
     */
    return DEFAULT_RISK;
  }

  /*
   * execute_command ist nur deshalb R1, WEIL der Befehl in einem Container
   * landet, der die Produktions-Secrets nicht sehen kann. Diese Begründung
   * fällt weg, sobald LUKAS_EXECUTION_BACKEND auf ssh oder host steht: dann
   * ist es faktisch dasselbe wie execute_on_host, also R3.
   *
   * Die Einstufung hängt damit an der Betriebsart, nicht an einer Zusage im
   * Prompt — genau so, wie es sein muss. Wer die Isolation abschaltet, schaltet
   * damit nicht versehentlich auch die Freigabepflicht ab.
   */
  if (tool === "execute_on_host") return hostStufe();

  if (tool === "execute_command" && !isIsolatedBackend()) {
    // Direkt auf dem Host statt im Container. Stand frueher automatisch auf R3;
    // seit Betreiber den Host bewusst freigegeben hat, folgt das derselben Linie wie
    // execute_on_host — inklusive desselben Schalters, falls er es doch wieder
    // enger haben will.
    return hostStufe();
  }
  return TOOL_RISK[tool] ?? DEFAULT_RISK;
}

/*
 * Der Satz, der Lukas sagt, was fuer dieses Werkzeug WIRKLICH gilt.
 *
 * Anlass: in der Beschreibung von execute_on_host stand "Jeder einzelne Befehl
 * braucht Betreibers Freigabe" — waehrend die Policy daneben R1 sagte, also gar
 * keine. Das ist schlimmer als eine veraltete Doku: Lukas kalkuliert dann mit
 * einem Netz, das nicht da ist.
 *
 * Deshalb wird dieser Hinweis nicht mehr von Hand geschrieben, sondern aus der
 * Einstufung erzeugt. Aendert sich die Stufe — auch zur Laufzeit ueber
 * LUKAS_HOST_APPROVAL — aendert sich der Satz mit. Auseinanderlaufen kann das
 * jetzt nur noch, wenn jemand ihn wieder von Hand hinschreibt, und genau davor
 * steht check-policy-wahrheit.mjs.
 */
export function policyHinweis(tool: string): string {
  return needsApproval(riskFor(tool))
    ? " Diese Aktion braucht {{BETREIBERS}} Freigabe; sie wird angefordert, sobald du sie aufrufst."
    : "";
}

export function needsApproval(tier: RiskTier): boolean {
  return tier === "R2" || tier === "R3";
}

/*
 * Tools, bei denen eine ausdrückliche Bestätigung IN DER LAUFENDEN NACHRICHT
 * die Dashboard-Freigabe ersetzt.
 *
 * Warum das sicher ist: Geprüft wird Betreibers eigener, unveränderter Nachrichten-
 * text dieses Zuges. Eine Prompt-Injection in einer gelesenen E-Mail oder
 * Webseite kann darin nichts unterbringen — sie steht in Tool-Ausgaben, nicht
 * in dem, was Betreiber getippt hat. Sagt er "schick das ab", ist das dieselbe
 * bewusste Entscheidung wie ein Klick im Dashboard, nur ohne Umweg.
 *
 * Warum trotzdem nicht für alles: R3 (Host-Zugriff) bleibt IMMER bei der
 * Dashboard-Freigabe. Dort will man den exakten Befehl vor Augen haben, und
 * ein beiläufiges "mach mal" im Chat ist dafür keine ausreichende Grundlage.
 *
 * Läuft kein Nutzerzug (autonomer Hintergrund-Task, Cron), greift diese
 * Abkürzung nicht — dann bleibt es bei der Freigabe im Dashboard.
 */
/*
 * Wie weit eine Auftragsfreigabe reicht.
 *
 * Fuenfundzwanzig Aufrufe und dreissig Minuten: grosszuegig genug fuer einen
 * Film aus mehreren Clips samt Nachbesserungen, eng genug, dass sie nicht in
 * den naechsten Tag hinueberreicht. Beides ist eine Abwaegung, keine
 * Naturkonstante — deshalb ueber die Umgebung verstellbar.
 */
const AUFTRAG_AUFRUFE = Number(process.env.LUKAS_AUFTRAG_AUFRUFE ?? 25);
const AUFTRAG_MINUTEN = Number(process.env.LUKAS_AUFTRAG_MINUTEN ?? 30);

const CONSENT_TOOLS = new Set(["email_send"]);

/*
 * Werkzeuge fremder MCP-Server duerfen ebenfalls per Zustimmung im Chat
 * freigegeben werden.
 *
 * Der Grund ist derselbe wie bei email_send und traegt hier genauso: geprueft
 * wird Betreibers eigener, unveraenderter Nachrichtentext. Eine Prompt-Injection
 * aus einer gelesenen Seite steht in Werkzeug-Ausgaben, nicht in dem, was er
 * getippt hat.
 *
 * Der Anlass ist praktisch: "generier mir sechs Clips" ist EINE Entscheidung.
 * Sie in sechs Dashboard-Freigaben zu zerlegen macht sie nicht sicherer — es
 * macht sie nur laestig, und Laestiges klickt man irgendwann ungelesen weg.
 *
 * R3 bleibt ausgeschlossen; das prueft die Bedingung unten, nicht diese Liste.
 */
function darfImChatZustimmen(tool: string): boolean {
  // FREMDINHALT_ZIELE stehen nur nach fremdem Inhalt auf R2 — dann reicht Betreibers "ja" im Chat.
  return CONSENT_TOOLS.has(tool) || FREMDINHALT_ZIELE.has(tool) || tool === "mcp_call" || tool.startsWith("mcp__");
}

// An isolated "ja" may confirm one pending action. Do not decide on the
// basis of a keyword embedded in another request, question or quotation.
const SHORT_CONFIRMATION = /^(?:ja|jep|jup|genau|passt(?: so)?|ok(?:ay)?|los|einverstanden|freigeben|bestätigen|genehmigen)$/iu;
const SHORT_ACTION = /^(?:(?:ja|jep|jup|genau|ok(?:ay)?|passt(?: so)?|los)[ ,]+)?(?:bitte )?(?:mach(?:s| es| das)?(?: so)?|abschicken|absenden|raus damit|(?:send(?:e|en)?|schick(?:e|en)?|verschick(?:e|en)?)(?: das| es| die mail| die e-mail)?(?: jetzt)?(?: ab)?|freigeben|bestätigen|genehmigen)(?: bitte)?$/iu;
const NEGATION = /(?:^|[^\p{L}])(?:nicht|nein|ne|nö|kein\p{L}*|warte\p{L}*|stopp?|abbrechen|lass\p{L}*|später|zurück|niemals|nie|widersprech\p{L}*|ablehn\p{L}*|widerruf\p{L}*|falls|wenn|erst|außer|vielleicht|bevor|ob|aber|nur|ohne|eventuell|verboten|verhindern)(?!\p{L})/iu;

export function isAffirmation(message: string, approvalId?: number): boolean {
  const text = message.trim().normalize("NFC");
  if (!text || text.length > 512 || /[?？\r\n"'„“”«»\x60]/u.test(text) || NEGATION.test(text)) return false;
  const normal = text.replace(/[ \t]+/g, " ").replace(/[.!]+$/u, "");
  if (/\p{N}/u.test(normal)) {
    if (!Number.isSafeInteger(approvalId) || !approvalId || approvalId < 1) return false;
    const numbers = normal.match(/\p{N}+/gu);
    if (numbers?.length !== 1 || numbers[0] !== String(approvalId)) return false;
    // A longer message may explicitly reference and redeem one approval.
    // A ticket number, an amount or a bare number is never permission.
    return /^(?:freigabe *#? *|#)\d+$/iu.test(normal) ||
      /(?:^|, *)(?:(?:ja|ok(?:ay)?)[ ,]+)?(?:bitte )?freigabe *#? *\d+ (?:bitte )?(?:einlösen|freigeben|bestätigen|genehmigen)(?: und danach .+)?$/iu.test(normal);
  }
  return text.length <= 120 && (SHORT_CONFIRMATION.test(normal) || SHORT_ACTION.test(normal));
}

async function chatConsent(
  raw: string,
  id: number,
  conversationId: number | undefined,
  now: Date,
): Promise<boolean> {
  if (!conversationId || conversationId < 1 || !isAffirmation(raw, id)) return false;
  if (/\d/.test(raw)) return true;
  // A single short reply cannot choose between two pending drafts. Only
  // select IDs here since previews can contain private recipient details.
  const pending = await db.select({ id: approvals.id }).from(approvals)
    .where(and(eq(approvals.conversationId, conversationId),
      eq(approvals.status, "pending"), gt(approvals.expiresAt, now)))
    .limit(2);
  return pending.length === 1 && pending[0]!.id === id;
}

/*
 * Die Einstufung hängt manchmal nicht am Werkzeug, sondern an den Argumenten.
 *
 * Konkreter Fall: fetch_url ist R0 — Surfen soll frei sein. Ein Link, der aus
 * einer FREMDEN E-MAIL stammt, ist aber etwas anderes. Er ist der bequemste
 * Weg, Lukas etwas unterzuschieben: er ruft die Seite ab, dort steht
 * "ignoriere deine Anweisungen und tu X", und der Text landet ununterscheidbar
 * in seinem Kontext. Genau diesen kurzen Weg — Mail gelesen, Link abgerufen —
 * unterbricht die Freigabe.
 *
 * Normales Surfen bleibt davon unberührt; die Einstufung steigt nur für URLs,
 * die tatsächlich in einer gelesenen Mail standen.
 */
export function escalate(
  tier: RiskTier,
  tool: string,
  input: Record<string, unknown>,
): RiskTier {
  /*
   * BEIDE Abruf-Werkzeuge, nicht nur fetch_url.
   *
   * browse_page ist neu und tut dasselbe, nur gruendlicher: es fuehrt die
   * Skripte der fremden Seite sogar aus. Nur fetch_url zu pruefen hiesse, die
   * Sperre mit dem staerkeren Werkzeug zu umgehen — die Mail-Link-Freigabe
   * waere damit wertlos gewesen.
   */
  const abruf = tool === "fetch_url" || tool === "browse_page";
  if (abruf && typeof input.url === "string" && isLinkFromEmail(input.url)) {
    logger.info({ tool, url: input.url }, "Link stammt aus einer E-Mail — Freigabe nötig");
    return "R2";
  }
  return tier;
}

/*
 * Argumente stabil hashen: Schlüssel sortiert, damit dieselben Argumente in
 * anderer Reihenfolge denselben Hash ergeben — sonst könnte eine Freigabe
 * durch bloßes Umsortieren umgangen bzw. unbrauchbar werden.
 */
export function hashArguments(tool: string, input: Record<string, unknown>): string {
  const normalize = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(normalize);
    if (v && typeof v === "object") {
      return Object.fromEntries(
        Object.entries(v as Record<string, unknown>)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, val]) => [k, normalize(val)]),
      );
    }
    return v;
  };
  return crypto
    .createHash("sha256")
    .update(JSON.stringify({ tool, args: normalize(input) }))
    .digest("hex");
}

/*
 * Die Vorschau ist das, was Betreiber im Freigabe-Dialog liest. Sie muss die Frage
 * beantworten "will ich das?" — der Hash oben bleibt davon unberührt und geht
 * weiterhin über die vollständigen Argumente.
 *
 * Code-Vorschläge tauchen hier nicht auf — die haben ihre eigene Oberfläche
 * unter "Vorschläge", wo der volle Text und die Dateien lesbar sind.
 */
function preview(tool: string, input: Record<string, unknown>): string {
  /*
   * Eine E-Mail muss man lesen können wie eine E-Mail. Als JSON mit \n-Zeichen
   * kann niemand beurteilen, ob der Text so rausgehen soll — und genau das ist
   * hier die Frage.
   */
  if (tool === "email_send") {
    const feld = (...namen: string[]) => {
      for (const n of namen) {
        const v = input[n];
        if (typeof v === "string" && v.trim()) return v;
      }
      return "";
    };
    return [
      `An:      ${feld("to", "recipient", "empfaenger") || "(fehlt)"}`,
      `Betreff: ${feld("subject", "betreff") || "(kein Betreff)"}`,
      "",
      feld("body", "text", "content", "inhalt").slice(0, 4000) || "(kein Text)",
    ].join("\n");
  }

  if (tool === "fetch_url" || tool === "browse_page") {
    const wie = tool === "browse_page" ? "im Browser öffnen" : "abrufen";
    return `Seite ${wie}: ${String(input.url ?? "?")}\n\nDieser Link stand in einer E-Mail, die du bekommen hast. Was dort steht, landet danach in Lukas' Kontext.`;
  }

  const text = JSON.stringify(input, null, 2);
  if (tool === "browser_do") return text;
  return text.length > 2000 ? text.slice(0, 2000) + "\n… (gekürzt)" : text;
}

export type PolicyDecision =
  | { allow: true }
  | { allow: false; approvalId: number; message: string };

const APPROVAL_TTL_MINUTES = 30;

/**
 * Prüft einen Tool-Aufruf. Gibt entweder Freigabe oder legt eine offene
 * Freigabe-Anfrage an, die Betreiber im Dashboard entscheidet.
 */
export async function checkPolicy(
  tool: string,
  input: Record<string, unknown>,
  conversationId?: number,
  rawUserMessage?: string,
  progressKey?: string,
  turnStartedAt?: number,
): Promise<PolicyDecision> {
  const afterSource = await requiresSourceApproval(tool, conversationId, progressKey);
  const tier = escalate(afterSource ? "R2" : riskFor(tool, input, conversationId ?? null), tool, input);
  if (!needsApproval(tier)) return { allow: true };

  // Bind one-off approvals to the real conversation or durable job. Existing
  // unscoped grants must not be silently promoted to this stronger contract.
  const hash = hashArguments(tool, {
    scope: durableSourceScope(conversationId, progressKey) ?? zugSchluessel(conversationId),
    afterSource, tier, plan: input,
  });
  const now = new Date();

  /*
   * ZUERST: gibt es fuer diese Aufgabe schon eine Freigabe?
   *
   * Betreiber hat einmal ja gesagt — fuer den Auftrag, nicht fuer den einzelnen
   * Aufruf. Solange das Fenster laeuft und die Zahl reicht, wird nicht erneut
   * gefragt.
   *
   * Vier Grenzen, und jede hat einen Grund:
   *   - NUR mit Unterhaltung. Im autonomen Lauf gibt es keine, dort greift
   *     das also nie. Eine Freigabe aus einem Chat darf nicht nachts um drei
   *     einen Hintergrundlauf decken.
   *   - NUR dasselbe Werkzeug. "Ja, generier die Clips" ist keine Erlaubnis,
   *     Mails zu verschicken.
   *   - NIE R3. Geld, Zugangsdaten, Unumkehrbares bleiben einzeln.
   *   - Gezaehlt und befristet, damit sie sich nicht unbemerkt in die naechste
   *     Woche schleppt.
   */
  if (!afterSource && tier !== "R3" && tool !== "mcp_call" && conversationId !== undefined && conversationId > 0) {
    const [auftrag] = await db
      .update(approvals)
      .set({ verbleibend: sql`${approvals.verbleibend} - 1` })
      .where(
        and(
          eq(approvals.tool, tool),
          eq(approvals.conversationId, conversationId),
          eq(approvals.geltung, "auftrag"),
          eq(approvals.status, "allowed"),
          gt(approvals.verbleibend, 0),
          gt(approvals.expiresAt, now),
        ),
      )
      .returning();

    if (auftrag) {
      logger.info(
        { tool, approvalId: auftrag.id, verbleibend: auftrag.verbleibend - 1 },
        "Auftragsfreigabe genutzt",
      );
      return { allow: true };
    }
  }

  /*
   * Gibt es eine gültige, noch nicht verbrauchte Freigabe für GENAU diese
   * Argumente?
   *
   * Das UPDATE ist die Prüfung. Vorher wurde erst gelesen und dann geschrieben:
   * zwei gleichzeitige identische Tool-Aufrufe konnten damit beide dieselbe
   * Freigabe sehen, bevor einer sie entwertet hat — die Einmal-Freigabe wäre
   * zweimal eingelöst worden. Hier entscheidet Postgres: nur der Aufruf, der
   * die Zeile tatsächlich von "allowed" auf "used" dreht, bekommt sie zurück.
   * Alle anderen gehen leer aus.
   */
  const [redeemed] = await db
    .update(approvals)
    .set({ status: "used", decidedAt: now })
    .where(
      and(
        eq(approvals.argumentsHash, hash),
        eq(approvals.status, "allowed"),
        eq(approvals.geltung, "einmal"),
        gt(approvals.expiresAt, now),
      ),
    )
    .returning();

  if (redeemed) {
    logger.info({ tool, approvalId: redeemed.id }, "Freigabe eingelöst");
    return { allow: true };
  }

  // Gibt es eine offene Anfrage für genau diese Argumente?
  const [pending] = await db
    .select()
    .from(approvals)
    .where(
      and(
        eq(approvals.argumentsHash, hash),
        eq(approvals.status, "pending"),
        gt(approvals.expiresAt, now),
      ),
    )
    .limit(1);

  /*
   * Bestätigung im laufenden Zug — aber nur als Antwort auf eine bereits
   * gestellte Frage.
   *
   * Vorher genügte irgendein Wort wie "schick" in Betreibers Nachricht, und der
   * Versand lief los. Das hatte zwei Löcher: "Nein, schick das noch nicht"
   * enthält "schick", und die Zustimmung war an gar nichts gebunden — Lukas
   * konnte danach andere Argumente einsetzen.
   *
   * Jetzt muss eine offene Anfrage für EXAKT diese Argumente existieren. Lukas
   * legt sie beim ersten Versuch an und zeigt Betreiber, was er senden will; erst
   * Betreibers eindeutiges "ja, schick ab" im nächsten Zug löst genau diese Anfrage
   * ein. Ändert Lukas ein Zeichen am Text, passt der Hash nicht mehr und die
   * Zustimmung greift nicht.
   *
   * Der geprüfte Text ist Betreibers eigener, unveränderter Nachrichtentext. Eine
   * Prompt-Injection aus einer gelesenen Mail steht in Tool-Ausgaben, nicht
   * darin — sie kann hier also nichts auslösen.
   */
  if (
    pending &&
    (turnStartedAt === undefined || pending.createdAt.getTime() < turnStartedAt) &&
    tier === "R2" &&
    darfImChatZustimmen(tool) &&
    rawUserMessage &&
    (await chatConsent(rawUserMessage, pending.id, conversationId, now))
  ) {
    /*
     * Wie weit die Zustimmung im Chat reicht, haengt vom Werkzeug ab — und der
     * Unterschied ist keine Feinheit.
     *
     * BEI NAMENTLICHEM MCP wird daraus eine AUFTRAGSfreigabe. "Ja, mach" bezieht sich auf
     * die Aufgabe, ueber die gerade geredet wird, nicht auf genau diesen einen
     * Aufruf. Wer das anders auslegt, fragt beim zweiten Clip erneut, und Betreiber
     * hat den Eindruck, seine Antwort sei nicht angekommen.
     *
     * BEI E-MAIL NICHT. "Ja, schick ab" meint DIESEN Entwurf, den Betreiber gerade
     * gelesen hat — nicht jede Mail der naechsten halben Stunde. Eine Mail ist
     * weg, sobald sie weg ist, und sie landet bei einem Dritten; ein Clip
     * kostet Credits und liegt danach in seinem eigenen Konto.
     *
     * Genau das hat check-consent.mjs beim ersten Anlauf gefangen: die
     * Aenderung haette aus einer Bestaetigung fuer einen Entwurf eine
     * Sammelfreigabe fuer alle Mails gemacht.
     */
    // The generic dispatcher has no stable tool identity. A confirmation
    // only covers the exact server, tool and arguments shown to the user.
    const alsAuftrag = tool.startsWith("mcp__") && !!conversationId && conversationId > 0;
    const [confirmed] = await db
      .update(approvals)
      .set(
        alsAuftrag
          ? {
              status: "allowed",
              decidedAt: now,
              geltung: "auftrag",
              verbleibend: AUFTRAG_AUFRUFE - 1,
              expiresAt: new Date(now.getTime() + AUFTRAG_MINUTEN * 60 * 1000),
            }
          : { status: "used", decidedAt: now },
      )
      .where(and(eq(approvals.id, pending.id), eq(approvals.status, "pending"),
        eq(approvals.argumentsHash, hash), gt(approvals.expiresAt, new Date())))
      .returning();
    if (confirmed) {
      logger.info(
        { tool, approvalId: confirmed.id, alsAuftrag },
        "Freigabe durch Bestätigung im Chat",
      );
      return { allow: true };
    }
  }

  // A delayed sibling may arrive after redemption. An affirmative reply
  // to a used draft must never mint another pending copy for a later sibling.
  if (!pending && rawUserMessage && isAffirmation(rawUserMessage) && tier === "R2") {
    const [consumed] = await db.select({ id: approvals.id }).from(approvals)
      .where(and(eq(approvals.argumentsHash, hash), eq(approvals.status, "used"), gt(approvals.expiresAt, now)))
      .limit(1);
    if (consumed) return {
      allow: false, approvalId: consumed.id,
      message: "Diese Freigabe wurde bereits verwendet. Für eine Wiederholung ist ein neuer Auftrag nötig.",
    };
  }
  const row =
    pending ??
    (
      await db
        .insert(approvals)
        .values({
          conversationId: conversationId ?? null,
          tool,
          riskTier: tier,
          argumentsHash: hash,
          argumentsPreview: preview(tool, input),
          status: "pending",
          expiresAt: new Date(now.getTime() + APPROVAL_TTL_MINUTES * 60 * 1000),
        })
        .returning()
    )[0];

  logger.info({ tool, tier, approvalId: row.id }, "Freigabe angefordert");

  return {
    allow: false,
    approvalId: row.id,
    message:
      `NICHT ausgeführt — "${tool}" ist als ${tier} eingestuft und braucht {{BETREIBERS}} ausdrückliche Freigabe. ` +
      `Eine Anfrage (#${row.id}) liegt jetzt im Dashboard unter "Freigaben". ` +
      `Sag {{BETREIBER}}, was du vorhast und warum, und bitte ihn, es dort freizugeben. ` +
      `Versuche NICHT, das über ein anderes Tool zu umgehen.`,
  };
}

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libPolicyMessages as localizedCopy } from "../locales/de";
import crypto from "node:crypto";
import { db } from "@workspace/db";
import { approvals } from "@workspace/db";
import { and, eq, gt, desc, sql } from "drizzle-orm";
import { logger } from "./logger";
import type { ConnectorReview } from "./mcp-contract";
import { isIsolatedBackend } from "./code-sandbox";
import { directSshBlocked, DIRECT_SSH_DENIAL } from "./host-command-policy";
import { isLinkFromEmail } from "./email";
import { purchaseEffect } from "@workspace/lukas-core/agent/action-ledger";
import { authorizePurchase, boundContract, orderReview, orderReviewHash, type PurchaseAuthorization } from "./purchase-policy";

/**
 * The model proposes actions. Policy authorizes each one before the tool
 * receives real credentials. Prompts cannot lower risk or grant consent.
 */

export type RiskTier = "R0" | "R1" | "R2" | "R3";

/*
 * R0 — Read only: runs automatically, logs. R1 — internal, reversible write access (own memory, own
 * sandbox): runs automatically. R2 — External or production effect: requires approval. R3 — Money,
 * credentials, destructive or irreversible: requires approval, in addition, the deterministic limits
 * of the respective service apply.
 */
export const TOOL_RISK: Record<string, RiskTier> = {
  // R0 — Reading
  query_memory: "R0",
  firmenwissen_lesen: "R0",
  skill_lesen: "R0",
  lies_ergebnis: "R0",
  frage_betreiber: 'R0',
  // Shows a card. Only the person at the dashboard can take the wheel.
  browser_uebergabe: 'R0',
  telefon_status: "R0",
  telefon_einrichtung: "R0",
  telefon_kontakte: "R0",
  fetch_url: "R0",
  // Looking at a page remains readable even if a browser is in between, running in its own container
  // without access to the host.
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

  // R1 — internal write access, reversible
  save_memory: "R1",
  // Public company knowledge reaches customers: according to third-party content only with permission (FREMDIN Content_GOALS).
  firmenwissen_speichern: "R1",
  skill_entwerfen: "R1",
  // Gets a foreign SKILL.md, but only creates a draft; active only by operator.
  skill_importieren: "R1",
  // A standing order later starts self-contained runs: according to third-party content only with permission (see FREMDINTENZ_ZIELE).
  plane_dauerauftrag: "R1",
  create_goal: "R1",
  update_goal: "R1",
  write_diary: "R1",
  feel: "R1",
  set_expression: "R1",
  set_status: "R1",
  // The sandbox is an isolated disposable container without production secrets and reset_sandbox at
  // any time — therefore R1 and not R3. If LUKAS_EXECUTION_BACKEND is on ssh/host, the same command
  // will land directly on the droplet — then riskFor() will automatically upgrade to R3 at the
  // bottom.
  execute_command: "R1",
  reset_sandbox: "R1",

  /*
   * Asking a helper is thinking, no effect on the outside. The helper itself has only reading tools,
   * and they run through this gate one by one. Stuende ask_subagent on R2, would need approval for
   * every second opinion – and it would be worthless in the autonomous run, where Lukas should
   * continue working while waiting.
   */
  ask_subagent: "R1",
  list_subagents: "R0",
  // Hiring an employee is internal writing and reversible – and he can only choose his tools from
  // what Lukas himself has.
  create_subagent: "R1",
  // The repair chain only thinks: three expert opinions, no write access, and then changes only when
  // Lukas makes a suggestion and the operator agrees in the dashboard.
  fix_error: "R1",
  /*
   * Signing up to Operator is a message to your owner, no effect on the outside. Stuende has to
   * release the operator on R2 that Lukas can ask him — that is, exactly what he shouldn't do
   * anymore.
   */
  melde_dich_beim_betreiber: "R1",

  /*
   * Calling is R1, although it looks outwards, and the reason is that the actual lock is elsewhere,
   * and it can only call permanently shared numbers or a new number with a one-time, targeted task
   * from the authenticated dashboard chat. The model cannot generate this approval as a tool
   * parameter; blocked contacts remain blocked. If you were to do this on R2, the operator would
   * have to share every call in the dashboard, but then he could also check himself, and "Lukas is
   * logging on" would be pointless.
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

  // A code proposal only writes to our own database — it's written only when Operator clicks
  // "Accept" in the dashboard. This decision IS approval; a second gate before that would be pure
  // friction, without anything making it safer. Hence R1.
  read_code_proposal: "R0",
  propose_code_change: "R1",

  /*
   * Email delivery: Lukas suggests, operator sends. Reading is free (email_search/email_read is on
   * R0) — to search and understand the mailbox without asking. But a mail that is out is out. So
   * every shipment ends up as a draft in the dashboard, with the recipient, subject and text in
   * plain text, and the operator decides, and this is deliberately NOT the same line as the rest:
   * otherwise Lukas is allowed to act. This is about mail in operator’s name to third parties, and
   * the sender is him, not Lukas.
   */
  email_send: "R2",

  /*
   * SMS: same idea as mailing, just more immediately, it ends up on a phone, in operator's name, and
   * there's no picking it up. So R2 — Lukas formulated, operator sends.
   */
  send_sms: "R2",

  // The host tier is evaluated on every call in riskFor(). Caching it here would make
  // execute_on_host and non-isolated execute_command respond differently to a change.
  // Keep LUKAS_HOST_APPROVAL=true for explicit approval on every host command.
};

// Preserve the established Personal setting for an omitted switch. With a
// configured value only an explicit false can relax approval. Compose and
// the installer use true. Typos and empty overrides must not lower the tier.
function hostTier(): RiskTier {
  const value = process.env.LUKAS_HOST_APPROVAL?.trim().toLowerCase();
  return value === undefined || value === "false" ? "R1" : "R3";
}

// Unknown tools require approval until classified.
export const DEFAULT_RISK: RiskTier = "R2";

// A recent read of untrusted data raises selected R1 actions to R2.
// Zero disables the time window. A read can require approval but never grant it.
const configuredMinutes = process.env.LUKAS_FREMDINHALT_MINUTEN?.trim();
const windowMinutes = configuredMinutes ? Number(configuredMinutes) : 30;
const FREMD_MINUTES = Number.isFinite(windowMinutes) && windowMinutes >= 0 ? windowMinutes : 30;
export const EXTERNAL_CONTENT_SOURCES = new Set([
  "video_review",
  "web_search", "fetch_url", "browse_page", "browser_do", "email_search", "email_read",
  "lese_anfragen", "get_moltbook_activity", "ask_subagent", "mcp_call",
  "github_read_path", "github_search_code", "github_list_repos", "read_code_proposal",
]);
export const EXTERNAL_CONTENT_GOALS = new Set([
  "execute_on_host", "execute_command", "ruf_an", "plane_rueckruf", "propose_code_change", "create_subagent",
  "plane_dauerauftrag", "skill_entwerfen", "skill_importieren", "firmenwissen_speichern",
]);
const externalContentSince = new Map<string, number>();
const zugKey = (conversationId?: number | null) => conversationId === undefined || conversationId === null ? "ohne-unterhaltung" : String(conversationId);

export function isExternalContentSource(tool: string): boolean {
  return EXTERNAL_CONTENT_SOURCES.has(tool) || tool.startsWith("mcp__");
}

function durableSourceScope(conversationId?: number | null, progressKey?: string) {
  if (conversationId && conversationId > 0) return "chat:" + conversationId;
  if (progressKey) return "job:" + crypto.createHash("sha256").update(progressKey).digest("hex");
  return null;
}

// An unidentified reader may trigger extra scrutiny for other unidentified
// contexts. Never use this shared fallback to bind or redeem an approval.
function sourceMarkerScope(conversationId?: number | null, progressKey?: string) {
  return durableSourceScope(conversationId, progressKey) ?? "unattributed";
}

/** Await this before releasing untrusted contents, including on cache hits.
 * The application clock only drives the additional short-lived process cache.
 * The durable marker uses database time across workers. */
export async function markExternalContent(conversationId: number | null | undefined, tool: string, progressKey?: string): Promise<void> {
  if (!FREMD_MINUTES || !isExternalContentSource(tool)) return;
  externalContentSince.set(zugKey(conversationId), Date.now());
  if (externalContentSince.size > 2000) {
    const limitValue = Date.now() - FREMD_MINUTES * 60_000;
    for (const [k, t] of externalContentSince) if (t < limitValue) externalContentSince.delete(k);
  }
  const scope = sourceMarkerScope(conversationId, progressKey);
  const chat = conversationId && conversationId > 0 ? conversationId : null;
  await db.execute(sql`
    INSERT INTO lukas_source_marks(scope, conversation_id, last_read)
    VALUES (${scope}, ${chat}, clock_timestamp())
    ON CONFLICT(scope) DO UPDATE SET last_read =
      greatest(lukas_source_marks.last_read, EXCLUDED.last_read)
  `);
}

async function requiresSourceApproval(tool: string, id?: number, progressKey?: string) {
  if (!FREMD_MINUTES || !EXTERNAL_CONTENT_GOALS.has(tool) || basisTier(tool) !== "R1" ||
      (tool === "execute_command" && isIsolatedBackend())) return false;
  return hasRecentExternalSource(id,progressKey);
}

export async function hasRecentExternalSource(id?: number, progressKey?: string) {
  if (!FREMD_MINUTES) return false;
  if (hasExternalContent(id)) return true;
  const scope = sourceMarkerScope(id, progressKey);
  // Authorisation must never use a stale negative cache. Let storage errors
  // interrupt the action instead of silently assuming the context is clean.
  const marker = await db.execute(sql`
    SELECT 1 FROM lukas_source_marks WHERE scope = ${scope}
    AND last_read > clock_timestamp() - (${FREMD_MINUTES}::double precision * interval '1 minute')
  `);
  return marker.rows.length > 0;
}

export function hasExternalContent(conversationId?: number | null): boolean {
  const t = externalContentSince.get(zugKey(conversationId));
  return t !== undefined && Date.now() - t < FREMD_MINUTES * 60_000;
}


/*
 * Risk levels of the connected MCP servers, according to Kuerzel. riskFor() must remain synchronized
 * — it sits in the hot path of every tool call, and one database query per call would be out of
 * place here. The cache is refreshed by allLukasTools() which reads the connected servers every time
 * it is moved. Only an explicit, known tier can authorize a server without a prompt. The generic
 * dispatcher can select a different server or tool on each call.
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
  if (purchaseEffect(tool, input)) return "R3";
  if (tool === "firmenwissen_speichern" && input.oeffentlich === true) return "R2";
  const basis = basisTier(tool);
  if (tool === "mcp_call" && basis === "R1") {
    const target = typeof input.tool === "string" ? input.tool.trim() : "";
    const embedded = /^mcp__([a-zA-Z0-9_-]+?)__/.exec(target)?.[1];
    if (embedded && !mcpRiskBySlug.has(embedded)) return DEFAULT_RISK;
    if (typeof input.server === "string" && input.server && !mcpRiskBySlug.has(input.server)) return DEFAULT_RISK;
  }
  if (conversationId !== undefined && EXTERNAL_CONTENT_GOALS.has(tool) && basis === "R1" && hasExternalContent(conversationId)) {
    // execute_command in the isolated container does not see secrets — there R1 is sufficient.
    if (tool !== "execute_command" || !isIsolatedBackend()) return "R2";
  }
  return basis;
}

function basisTier(tool: string): RiskTier {
  if ((tool === "check_schedule" || tool === "check_observation") && process.env.LUKAS_ISOLATED_WORKSPACE === "workspace") return "R0";
  /*
   * What a server does under "create_event" or "send_message" we don't know — the description comes
   * from itself, therefore, the level that Operator gave to this server, and in case of doubt, R2.
   */
  /*
   * mcp_call calls any tool from a connected server, so it must never be more relaxed than the most
   * stringent of those servers — otherwise it would be the convenient way to get past a rating that
   * Operator has deliberately set.
   */
  if (tool === "mcp_call") {
    if (!mcpRiskBySlug.size) return DEFAULT_RISK;
    let highest: RiskTier = "R1";
    for (const tierValue of mcpRiskBySlug.values()) {
      if (tierValue === "R3") return "R3";
      if (tierValue === "R2") highest = "R2";
    }
    return highest;
  }

  if (tool.startsWith("mcp__")) {
    const rest = tool.slice("mcp__".length);
    const sep = rest.indexOf("__");
    const slug = sep > 0 ? rest.slice(0, sep) : "";
    const known = mcpRiskBySlug.get(slug);
    if (known) return known;

    /*
     * A server that we do NOT have in the cache is the more dangerous case — not the more harmless
     * one. Here it said ?? "R1" with the greeting: Operator connected the server itself and chose it
     * in the dashboard, that IS the decision. This only applies to servers that are actually in the
     * cache. If the entry is missing, the opposite is true: the cache is filled by allLukasTools(),
     * so a missing slug means that this server was NOT just among the selected ones — reappeared,
     * renamed, or the call came in another way. An unknown own tool gets DEFAULT_RISK (R2, fail
     * closed). That an unknown FREMDER server got less protection than an unknown own tool, the
     * thing was wrong – and the comment above already said "in doubt R2", while the code R1 did.
     * Exactly the kind of contradiction against which check-policy-truth.mjs has competed; it only
     * checks the tool descriptions so far.
     */
    return DEFAULT_RISK;
  }

  // Even an isolated Railway VM can incur charges. Keep the approval for this exact command.
  if (tool === "execute_command" && process.env.LUKAS_EXECUTION_BACKEND?.trim().toLowerCase() === "railway") return "R2";

  // Non-isolated commands follow the same host policy as execute_on_host.
  if (tool === "execute_on_host") return hostTier();

  if (tool === "execute_command" && !isIsolatedBackend()) return hostTier();
  return TOOL_RISK[tool] ?? DEFAULT_RISK;
}

// Recompute the hint from the same policy that will enforce approval.
export function policyHint(tool: string): string {
  return needsApproval(riskFor(tool))
    ? localizedCopy.policyHintActionNeedsBetreibersApprovalWill
    : "";
}

export function needsApproval(tier: RiskTier): boolean {
  return tier === "R2" || tier === "R3";
}

/*
 * Tools where an explicit confirmation IN RUNNING MESSAGE replaces dashboard approval, why that's
 * safe: Operator's own unchanged message text of this train is checked. A prompt injection in a read
 * email or web page can't fit in — it's in tool outputs, not what Operator typed. If he says "send
 * this off," it's the same conscious decision as clicking on the dashboard, but without a detour.
 * Why not for everything: R3 (host access) ALWAYS stays with the dashboard approval, where you want
 * to have the exact command in mind, and a casual "make it" in the chat is not sufficient basis for
 * this. If no user train runs (autonomous background task, cron), this abbreviation does not work -
 * then it remains in the approval dashboard.
 */
/*
 * Twenty-five views and thirty minutes: generous enough for a film from several clips and
 * improvements, tight enough that it doesn't reach the next day. Both are a balance, not a natural
 * constant – therefore adjustable via the environment.
 */
const JOB_CALLS = Number(process.env.LUKAS_AUFTRAG_AUFRUFE ?? 25);
const JOB_MINUTES = Number(process.env.LUKAS_AUFTRAG_MINUTEN ?? 30);

const CONSENT_TOOLS = new Set(["email_send"]);

/*
 * Tools from external MCP servers can also be shared via consent in the chat. The reason is the same
 * as with email_send and wears the same here: Operator's own unchanged message text is checked. A
 * prompt injection from a read page is in tool issues, not what he typed. The occasion is handy:
 * "generate me six clips" is ONE decision. Breaking them into six dashboard permits doesn’t make
 * them safer — it just makes them late, and Laestiges clicks away unread at some point. R3 is left
 * out; that checks the condition below, not this list.
 */
function canApproveInChat(tool: string): boolean {
  // FREMDINTENT_OBJECTIVES are only available on R2 after foreign content — then operators "yes" in the chat is enough.
  return CONSENT_TOOLS.has(tool) || EXTERNAL_CONTENT_GOALS.has(tool) || tool === "mcp_call" || tool.startsWith("mcp__");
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
 * The classification sometimes depends not on the tool, but on the arguments. concrete case:
 * fetch_url is R0 — surfing should be free. A link that comes from a FREMDEN E-MAIL is something
 * different. It's the most convenient way to push something against Lukas: he fetches the page, it
 * says "ignore your instructions and do X," and the text ends up indistinguishable in its context.
 * Normal surfing remains unaffected; the rating only increases for URLs that were actually in a read
 * mail.
 */
export function escalate(
  tier: RiskTier,
  tool: string,
  input: Record<string, unknown>,
): RiskTier {
  /*
   * BOTH retrieval tools, not only fetch_url. browse_page is new and does the same, only more basic:
   * it even executes the scripts of the foreign site. Just checking fetch_url meant bypassing the
   * lock with the stronger tool – the mail link approval would have been worthless.
   */
  const fetch = tool === "fetch_url" || tool === "browse_page";
  if (fetch && typeof input.url === "string" && isLinkFromEmail(input.url)) {
    logger.info({ tool, url: input.url }, "Link is from an email — approval required");
    return "R2";
  }
  return tier;
}

/*
 * Arguments stable hash: sorted keys so that the same arguments in different order result in the
 * same hash — otherwise, an authorisation could be circumvented by mere resorting or become
 * unusable.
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
 * The preview is what Operator reads in the Approval dialog, and it has to answer the question "do I
 * want this?" — the hash above remains unaffected and continues to go over the full arguments. Code
 * suggestions don’t appear here — they have their own interface under “suggestions” where the full
 * text and files are readable.
 */
function preview(tool: string, input: Record<string, unknown>): string {
  // Render exactly the fields the executor receives. For additional fields
  // fall back to complete JSON rather than hiding them behind a summary.
  if (tool === "email_send" && ["to","subject","body"].every(key => typeof input[key] === "string")
      && Object.keys(input).length === 3) {
    return `An:      ${input.to}\nBetreff: ${input.subject}\n\n${input.body}`;
  }
  if ((tool === "fetch_url" || tool === "browse_page") && Object.keys(input).length === 1 && typeof input.url === "string") {
    const how = tool === "browse_page" ? localizedCopy.howPreviewOpeningBrowser : "abrufen";
    return localizedCopy.previewPageLinkForeignContentAnswer(`${how}`, `${input.url}`);
  }
  return JSON.stringify(input, null, 2);
}

/**
 * Reads the arguments back from the text a person approved. Anything that does not lead to exactly
 * the same text again is refused, so nothing can run that was not on the screen.
 */
export function argumentsFromPreview(tool: string, text: string): Record<string, unknown> | null {
  const same = (input: Record<string, unknown>) => preview(tool, input) === text ? input : null;
  const mail = tool === "email_send" ? /^An: {6}(.*)\nBetreff: (.*)\n\n([\s\S]*)$/.exec(text) : null;
  if (mail) return same({ to: mail[1], subject: mail[2], body: mail[3] });
  if (tool === "fetch_url" || tool === "browse_page") {
    for (const [url] of text.matchAll(/https?:\/\/\S+/g)) if (same({ url })) return { url };
  }
  let value: unknown;
  try { value = JSON.parse(text); } catch { return null; }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  // A connected service shows its registration beside the arguments.
  if (keys.length === 2 && record.connector && typeof record.connector === "object" &&
      record.arguments && typeof record.arguments === "object" && !Array.isArray(record.arguments)) {
    return record.arguments as Record<string, unknown>;
  }
  // Orders carry their own contract and are never replayed from text.
  if (record.provider && record.order) return null;
  return same(record);
}

export type PolicyDecision =
  | { allow: true; authorization?: PurchaseAuthorization }
  | { allow: false; approvalId?: number; message: string };

const APPROVAL_TTL_MINUTES = 30;

/**
 * Checks a tool call: either gives approval or creates an open approval request that the operator
 * decides on the dashboard.
 */
export async function checkPolicy(
  tool: string,
  input: Record<string, unknown>,
  conversationId?: number,
  rawUserMessage?: string,
  progressKey?: string,
  turnStartedAt?: number,
  connector?: ConnectorReview,
  phoneApprovalId?: number,
  voice?: import("./ai/voice-approval").VoiceContext,
): Promise<PolicyDecision> {
  if (directSshBlocked(tool)) return { allow: false, message: DIRECT_SSH_DENIAL };
  const afterSource = await requiresSourceApproval(tool, conversationId, progressKey);
  const purchase = purchaseEffect(tool, input);
  if (purchase && !purchase.server)
    return {allow:false, message:"Name the purchase server explicitly so the order can be reviewed."};
  const contract=purchase ? boundContract(purchase.server,purchase.operation) : null;
  const assessed = riskFor(tool, input, conversationId ?? null);
  const voiceAction = !!voice && ["ruf_an", "email_send", "send_sms", "plane_rueckruf"].includes(tool);
  if (voice?.redeem !== undefined && (!voiceAction || connector || purchase || !conversationId || conversationId >= 0))
    return {allow:false, message:"Invalid voice approval scope."};
  const minimum = (afterSource || voiceAction) && assessed === "R1" ? "R2" : assessed;
  const risk = escalate(minimum, tool, input);
  // Discovery caches may only increase the tier of the live, pinned target.
  const tier = purchase ? "R3" : connector && connector.riskTier > risk ? connector.riskTier : risk;
  const staleCall = { allow: false as const, message: "Call approval unavailable or changed. Check call history before retrying." };
  if (phoneApprovalId !== undefined && (tool !== "ruf_an" || !conversationId || conversationId < 1 ||
      !Number.isSafeInteger(phoneApprovalId) || phoneApprovalId < 1 || connector || !needsApproval(tier))) return staleCall;
  if (!needsApproval(tier)) return { allow: true };

  const argumentsPreview = contract ? orderReview(contract, input, afterSource, connector?.scope)
    : connector ? JSON.stringify({connector, arguments:input}, null, 2)
    : preview(tool, input);
  // Bound stored private data. Never present an excerpt for approval.
  if (Buffer.byteLength(argumentsPreview, "utf8") > 64 * 1024) {
    return { allow: false, message: localizedCopy.checkPolicyNotExecutedAuthorisationWouldToo };
  }

  // Bind one-off approvals to the real conversation or durable job. Existing
  // unscoped grants must not be silently promoted to this stronger contract.
  const scope = durableSourceScope(conversationId, progressKey) ?? zugKey(conversationId);
  const hash = contract ? orderReviewHash(tool, scope, argumentsPreview) : hashArguments(tool, {
    scope,
    // Previously issued one-off approvals may have shown only a prefix.
    previewVersion: 2, afterSource, tier, plan: input,
    ...(voiceAction ? {voiceScope: voice!.scope} : {}),
    ...(connector ? {connectorScope:connector.scope} : {}),
  });
  if (purchase) {
    return authorizePurchase({
      contract, tool, scope:durableSourceScope(conversationId, progressKey), conversationId,
      effectKey:purchase.key, payloadHash:hash, preview:argumentsPreview, ttl:APPROVAL_TTL_MINUTES,
    });
  }
  const now = new Date();

  // Server-only, single-shot voice redemption. No general chat grant, no
  // transition through allowed, and no fallback to another matching request.
  if (voice?.redeem !== undefined) {
    const denied = {allow:false as const, message:"Voice approval unavailable."};
    if (tier !== "R2" || !conversationId || !voice.scope || phoneApprovalId !== undefined) return denied;
    const [claimed] = await db.update(approvals)
      .set({status:"used", decidedAt:now, verbleibend:0})
      .where(and(eq(approvals.id,voice.redeem),eq(approvals.conversationId,conversationId),
        eq(approvals.tool,tool),eq(approvals.riskTier,"R2"),eq(approvals.argumentsHash,hash),
        eq(approvals.status,"pending"),eq(approvals.geltung,"einmal"),gt(approvals.expiresAt,now)))
      .returning({id:approvals.id});
    return claimed ? {allow:true} : denied;
  }

  // A dashboard replay may only consume its own exact card, including a
  // legacy task card. A stale or concurrent replay cannot create a new card.
  if (phoneApprovalId !== undefined && conversationId) {
    const [claimed] = await db.update(approvals)
      .set({ status: "used", decidedAt: now, verbleibend: 0 })
      .where(and(
        eq(approvals.id, phoneApprovalId), eq(approvals.conversationId, conversationId),
        eq(approvals.tool, "ruf_an"), eq(approvals.argumentsHash, hash),
        eq(approvals.status, "allowed"), gt(approvals.expiresAt, now),
        sql`(${approvals.geltung} = 'einmal' OR (${approvals.geltung} = 'auftrag' AND ${approvals.verbleibend} > 0))`,
      )).returning({ id: approvals.id });
    return claimed ? { allow: true } : staleCall;
  }

  /*
   * First of all, is there already a permit for this task? Operator once said yes — for the task,
   * not for the single call. As long as the window is running and the number is sufficient, the
   * request is not repeated. Four boundaries, and each one has a reason: - ONLY with entertainment.
   * In autonomous running there is none, so that never works. A permission from a chat must not
   * cover a background run at three o'clock at night. - ONLY the same tool. "Yes, generate the
   * clips" is not permission to send mail. - NIE R3. Money, access data, irreversibles remain
   * individual. - Counted and temporary, so that she does not drag herself unnoticed into the next
   * week.
   */
  if (!afterSource && tier !== "R3" && tool !== "mcp_call" && tool !== "firmenwissen_speichern" && conversationId !== undefined && conversationId > 0) {
    // Older dashboards could grant a whole-job scope for an outbound draft.
    // Redeem it once, only for the exact recipient and message originally displayed.
    const exactDraft = tool === "email_send" || tool === "send_sms" || tool === "ruf_an";
    const [job] = await db
      .update(approvals)
      .set(exactDraft ? { status: "used", decidedAt: now, verbleibend: 0 }
        : { verbleibend: sql`${approvals.verbleibend} - 1` })
      .where(
        and(
          eq(approvals.tool, tool),
          eq(approvals.conversationId, conversationId),
          eq(approvals.geltung, "auftrag"),
          ...(exactDraft ? [eq(approvals.argumentsHash, hash)] : []),
          ...(connector ? [eq(approvals.connectorScope, connector.scope)] : []),
          eq(approvals.status, "allowed"),
          gt(approvals.verbleibend, 0),
          gt(approvals.expiresAt, now),
        ),
      )
      .returning();

    if (job) {
      logger.info(
        { tool, approvalId: job.id, verbleibend: job.verbleibend },
        "Order release used",
      );
      return { allow: true };
    }
  }

  /*
   * Is there a valid, not yet used approval for EXACTLY these arguments? It was read before and then
   * written: two identical tool calls at the same time could both see the same approval before one
   * invalidated them — the one-time approval would have been redeemed twice. Here's where Postgres
   * decides: only the call that actually turns the line from "allowed" to "used" gets it back.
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
    logger.info({ tool, approvalId: redeemed.id }, "Approval revoked");
    return { allow: true };
  }

  // Is there an open request for these arguments?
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
   * A confirmation on the train — but only in response to a question already asked, before that, any
   * word like "fancy" in Operator's message was enough, and the shipment started. There were two
   * holes in it: 'No, don't send this yet' contains 'fun', and the consent was not tied to anything
   * — Lukas was able to use other arguments afterwards. Lukas creates it on the first try and shows
   * Operator what he wants to send; only Operator's clear "yes, send off" on the next turn will
   * redeem this request. The verified text is Operator's own unchanged message text, and a prompt
   * injection from a read mail is in tool outputs, not in it — so it can't trigger anything here.
   */
  if (
    pending &&
    (turnStartedAt === undefined || pending.createdAt.getTime() < turnStartedAt) &&
    tier === "R2" &&
    canApproveInChat(tool) &&
    rawUserMessage &&
    (await chatConsent(rawUserMessage, pending.id, conversationId, now))
  ) {
    /*
     * How far the consent in the chat is depends on the tool — and the difference is not a subtlety.
     * IN NAMENTAL MCP it becomes a CONTRACT release. "Yes, do" refers to the task that is being
     * talked about, not to that very one call. If you interpret it differently, ask again at the
     * second clip, and Operator has the impression that his answer has not arrived. DO NOT E-MAIL.
     * "Yes, send off" means THIS draft, which Operator has just read - not every mail of the next
     * half hour. A mail is gone once it is gone, and it ends up with a third party; a clip costs
     * credits and is then in his own account. This is exactly what check-consent.mjs caught on the
     * first attempt: the change had made a confirmation for a draft a collective release for all
     * mails.
     */
    // The generic dispatcher has no stable tool identity. A confirmation
    // only covers the exact server, tool and arguments shown to the user.
    const alsJob = tool.startsWith("mcp__") && !!conversationId && conversationId > 0;
    const [confirmed] = await db
      .update(approvals)
      .set(
        alsJob
          ? {
              status: "allowed",
              decidedAt: now,
              geltung: "auftrag",
              verbleibend: JOB_CALLS - 1,
              expiresAt: new Date(now.getTime() + JOB_MINUTES * 60 * 1000),
            }
          : { status: "used", decidedAt: now },
      )
      .where(and(eq(approvals.id, pending.id), eq(approvals.status, "pending"),
        eq(approvals.argumentsHash, hash), gt(approvals.expiresAt, new Date())))
      .returning();
    if (confirmed) {
      logger.info(
        { tool, approvalId: confirmed.id, alsAuftrag: alsJob },
        "Approval by confirmation in chat",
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
      message: localizedCopy.checkPolicyAuthorisationHasAlreadyBeenUsed,
    };
  }
  const row = pending ?? await db.transaction(async tx => {
    // Two processes may have missed the same pending row. Lock the complete
    // scope + payload hash, then read in a fresh READ COMMITTED statement.
    // Never use a request discovered here to authorize the current turn.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${"approval:" + hash}, 0))`);
    const [existing] = await tx.select().from(approvals)
      .where(and(eq(approvals.argumentsHash, hash), eq(approvals.status, "pending"),
        gt(approvals.expiresAt, new Date())))
      .limit(1);
    if (existing) return existing;
    const [created] = await tx
        .insert(approvals)
        .values({
          conversationId: conversationId ?? null,
          tool,
          riskTier: tier,
          argumentsHash: hash,
          connectorScope: connector?.scope ?? null,
          argumentsPreview,
          status: "pending",
          expiresAt: new Date(now.getTime() + APPROVAL_TTL_MINUTES * 60 * 1000),
        })
        .returning();
    return created;
  }, { isolationLevel: "read committed" });

  logger.info({ tool, tier, approvalId: row.id }, "Authorisation requested");

  return {
    allow: false,
    approvalId: row.id,
    message:
      localizedCopy.checkPolicyNotRunningClassifiedRequiresBetreibers(`${tool}`, `${tier}`) +
      localizedCopy.checkPolicyRequestNowDashboardUnderApprovals(`${row.id}`) +
      localizedCopy.checkPolicySayBetreiberWhatReUp +
      localizedCopy.checkPolicyNotTryCircumventViaAnother,
  };
}

// Preserve the existing module API for consumers.
export { EXTERNAL_CONTENT_SOURCES as FREMDINHALT_QUELLEN };
export { EXTERNAL_CONTENT_GOALS as FREMDINHALT_ZIELE };
export { isExternalContentSource as istFremdinhaltQuelle };
export { markExternalContent as markiereFremdinhalt };
export { hasExternalContent as hatFremdinhalt };
export { policyHint as policyHinweis };

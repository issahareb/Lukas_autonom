// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { profileBlocks, sensitiveProfile } from "./sensitive-profile";
import { walletRpc, type WalletGrant } from "./wallet-rpc";
import { toolEnabled, moduleEnabled } from "./modules";
import { libPolicyMessages as localizedCopy } from "../locales/de";
import { WALLET_TENANT, needsWalletStamp, walletStamp, walletPlanDigest } from "./wallet-scope";
import { APPROVAL_REVISION } from "./approval-revision";
import crypto from "node:crypto";
import { classifyOutboundData } from "../../../../lib/lukas-core/src/agent/outbound-data.mjs";
export { APPROVAL_REVISION };
import {
  FREMD_MINUTES, durableSourceScope, sourceCacheKey,
  EXTERNAL_CONTENT_SOURCES, hasExternalContent, hasRecentExternalSource, isExternalContentSource, markExternalContent
} from "./source-exposure";
export { EXTERNAL_CONTENT_SOURCES, hasExternalContent, hasRecentExternalSource, isExternalContentSource, markExternalContent };
import { db } from "@workspace/db";
import { approvals } from "@workspace/db";
import { and, eq, gt, desc, sql } from "drizzle-orm";
import { logger } from "./logger";
import type { ConnectorReview } from "./mcp-contract";
import { isIsolatedBackend } from "./code-sandbox";
import { answersAge, fitsScope, onlyLooks, planScope, scopeFrom, scopeText, type BrowserGuard } from "./browser-plan";
import { browserGuards } from "./browser-service";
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
  computer_status: "R0",
  skill_install: "R3",
  lies_ergebnis: "R0",
  frage_betreiber: 'R0',
  // Shows a card. Only the person at the dashboard can take the wheel.
  browser_uebergabe: 'R0',
  // Shows names, never values. A new account needs the operator's click on the card.
  wallet: 'R0',
  telefon_status: "R0",
  telefon_einrichtung: "R0",
  telefon_kontakte: "R0",
  fetch_url: "R0",
  // Looking at a page remains readable even if a browser is in between, running in its own container
  // without access to the host.
  browse_page: "R0",
  // Reads a public website and stores a film in the chat. Nothing is published, and the model needs
  // the operator's click on its own card.
  motion_video: "R1",

  // Persistent sessions can submit forms, attach files or change an account.
  // Approve one exact plan, or ordinary work on one website for this conversation. A plan that only
  // opens, scrolls and waits is reading (see riskFor and browser-plan.ts).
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
  // Saving company knowledge after an external read requires approval.
  firmenwissen_speichern: "R1",
  skill_entwerfen: "R1",
  // An imported skill remains a draft until the operator activates it.
  skill_importieren: "R1",
  // External content must not silently schedule future work.
  plane_dauerauftrag: "R1",
  create_goal: "R1",
  schedule_goal: "R1",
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
  // Only for the offline account sandbox with a concurrent explicit computer grant.
  cloud_computer: "R1",
  execute_on_host: "R3",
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

  // The model requests an external action. A contact entry alone cannot
  // authorize it. Contact-level restrictions still apply after review.
  ruf_an: "R2",
  plane_rueckruf: "R2",
  rueckruf_status: "R0",
  storniere_rueckruf: "R1",
  telefon_hinweis: "R1",
  mcp_find_tool: "R0",
  read_diagnostics: "R0",
  read_usage: "R0",
  lese_anfragen: "R0",
  lese_website_kennzahlen: "R0",
  website_diagnose: "R0",
  lese_meldungen: "R0",

  // Applying a saved proposal requires a separate dashboard decision.
  read_code_proposal: "R0",
  propose_code_change: "R1",

  // Review the recipient and the exact message before dispatch.
  email_send: "R2",
  send_sms: "R2",
};

// Risk hints are not a grant. Only classified built-ins and resolved connector
// tools can reach a handler. The workspace helpers are absent in production.
function classifiedTool(name: string, input: Record<string, unknown>, connector?: ConnectorReview) {
  if (name === "mcp_call" || name.startsWith("mcp__")) {
    // A name, a cached risk tier or a model-supplied "connector" field cannot
    // replace the live registration and permission check in connectorFor.
    if (!connector?.scope || !connector.slug || !connector.tool) return false;
    const qualified = "mcp__" + connector.slug + "__" + connector.tool;
    if (name !== "mcp_call") return name === qualified;
    const requested = typeof input.tool === "string" ? input.tool.trim() : "";
    return (input.server === undefined || input.server === connector.slug) &&
      (requested === connector.tool || requested === qualified);
  }
  return !connector && (Object.hasOwn(TOOL_RISK, name) ||
    (process.env.LUKAS_ISOLATED_WORKSPACE === "workspace" &&
      (name === "check_schedule" || name === "check_observation")));
}

const OUTBOUND_TOOLS = new Set([
  "email_send", "send_sms", "ruf_an", "plane_rueckruf", "browser_do", "browse_page", "motion_video",
  "cloud_computer", "fetch_url", "web_search", "execute_command", "execute_on_host", "propose_code_change",
  "github_read_path", "github_search_code", "email_search", "mcp_call",
]);

// Default for discovery and hints only.
export const DEFAULT_RISK: RiskTier = "R2";

export const EXTERNAL_CONTENT_GOALS = new Set([
  "cloud_computer", "execute_on_host", "execute_command", "ruf_an", "plane_rueckruf", "propose_code_change", "create_subagent",
  "plane_dauerauftrag", "schedule_goal", "skill_entwerfen", "skill_importieren", "firmenwissen_speichern",
]);

async function requiresSourceApproval(tool: string, id?: number, progressKey?: string) {
  if (!FREMD_MINUTES || !EXTERNAL_CONTENT_GOALS.has(tool) || basisTier(tool) !== "R1" ||
      (tool === "execute_command" && isIsolatedBackend())) return false;
  return hasRecentExternalSource(id,progressKey);
}

// allLukasTools refreshes the cached tiers of registered MCP servers.
// An unknown slug cannot inherit authorization from another server.
const mcpRiskBySlug = new Map<string, RiskTier>();
/*
 * Tools the operator allowed to look something up without a question. This is a hint like the tiers
 * above: checkPolicy also needs the same answer from the live registration. If either says no, the
 * call is shown for approval.
 */
const mcpDirect = new Set<string>();

export function setMcpRiskTiers(servers: Array<{ slug: string; riskTier: string; direct?: string[] }>): void {
  mcpRiskBySlug.clear();
  mcpDirect.clear();
  for (const s of servers) {
    if (s.riskTier === "R1" || s.riskTier === "R2") for (const tool of s.direct ?? []) mcpDirect.add(`mcp__${s.slug}__${tool}`);
    if (s.riskTier === "R1" || s.riskTier === "R2" || s.riskTier === "R3") {
      mcpRiskBySlug.set(s.slug, s.riskTier);
    } else {
      mcpRiskBySlug.set(s.slug, DEFAULT_RISK);
    }
  }
}

export function riskFor(tool: string, input: Record<string, unknown> = {}, conversationId?: number | null): RiskTier {
  if (tool === "cloud_computer" && input.kind === "status") return "R0";
  if (tool === "skill_install") return "R3";
  // A direct package command cannot inherit a standing sandbox grant.
  if (tool === "execute_command" && typeof input.command==="string" &&
      /\b(?:pip(?:3(?:\.\d+)?)?|apt(?:-get)?|npm|pnpm|yarn|bun|uv|brew|dnf|apk)\b[^\r\n;&|]*\b(?:install|add|i|ci)\b/i.test(input.command)) return "R3";
  if (tool === "wallet" && input.aktion === "benutzername") return "R3";
  if (purchaseEffect(tool, input)) return "R3";
  if (tool === "firmenwissen_speichern" && input.oeffentlich === true) return "R2";
  if (tool === "browser_do" && onlyLooks(input)) return "R0";
  if (mcpDirect.size && directRead(tool, input)) return "R1";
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

function directRead(tool: string, input: Record<string, unknown>): boolean {
  if (tool !== "mcp_call") return mcpDirect.has(tool);
  // The general call names its target in the arguments. Without a clear service it keeps the strictest level.
  const target = typeof input.tool === "string" ? input.tool.trim() : "";
  const slug = typeof input.server === "string" ? input.server : undefined;
  if (target.startsWith("mcp__")) return mcpDirect.has(target) && (slug === undefined || target.startsWith(`mcp__${slug}__`));
  return slug !== undefined && mcpDirect.has(`mcp__${slug}__${target}`);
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
  if (tool === "execute_command" && !isIsolatedBackend()) return "R3";
  return Object.hasOwn(TOOL_RISK, tool) ? TOOL_RISK[tool]! : DEFAULT_RISK;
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

// A job grant expires on the earlier of its time and usage limits.
const JOB_CALLS = Number(process.env.LUKAS_AUFTRAG_AUFRUFE ?? 25);
const JOB_MINUTES = Number(process.env.LUKAS_AUFTRAG_MINUTEN ?? 30);

const CONSENT_TOOLS = new Set(["email_send"]);

// Check eligibility separately from the exact approval and its conversation.
// R3 still requires dashboard approval.
function canApproveInChat(tool: string): boolean {
  return CONSENT_TOOLS.has(tool) || EXTERNAL_CONTENT_GOALS.has(tool) || tool === "mcp_call" || tool.startsWith("mcp__");
}

// An isolated "ja" or "yes" may confirm one pending action. Do not decide on the
// basis of a keyword embedded in another request, question or quotation.
const SHORT_CONFIRMATION = /^(?:ja|jep|jup|genau|passt(?: so)?|ok(?:ay)?|los|einverstanden|freigeben|bestätigen|genehmigen|(?:(?:yes|yep|yeah|yup|sure)(?:,? please)?|agreed|approved?|confirm(?:ed)?))$/iu;
const SHORT_ACTION = /^(?:(?:ja|jep|jup|genau|ok(?:ay)?|passt(?: so)?|los)[ ,]+)?(?:bitte )?(?:mach(?:s| es| das)?(?: so)?|abschicken|absenden|raus damit|(?:send(?:e|en)?|schick(?:e|en)?|verschick(?:e|en)?)(?: das| es| die mail| die e-mail)?(?: jetzt)?(?: ab)?|freigeben|bestätigen|genehmigen)(?: bitte)?$/iu;
// English follows the same rules. When in doubt it is not an approval: asking again costs a sentence.
const SHORT_ACTION_EN = /^(?:(?:yes|yep|yeah|yup|ok(?:ay)?|sure)[ ,]+)?(?:please )?(?:go ahead(?: and send (?:it|that|this))?|do (?:it|that|this)|send (?:it|that|this|the (?:e-?mail|message))(?: off| out)?(?: now)?|(?:approve|confirm)(?: it| that| this)?)(?:,? please)?$/iu;
const NEGATION = /(?:^|[^\p{L}])(?:nicht|nein|ne|nö|kein\p{L}*|warte\p{L}*|stopp?|abbrechen|lass\p{L}*|später|zurück|niemals|nie|widersprech\p{L}*|ablehn\p{L}*|widerruf\p{L}*|falls|wenn|erst|außer|vielleicht|bevor|ob|aber|nur|ohne|eventuell|verboten|verhindern)(?!\p{L})/iu;
const NEGATION_EN = /(?:^|[^\p{L}])(?:no|not|nope|nah|never|none|neither|nor|cannot|(?:do|does|did|is|are|was|were|ca|wo|have|has|had|should|would|could|must)n[’‘´]?t|wait\p{L}*|hold|stop\p{L}*|cancel\p{L}*|abort\p{L}*|later|back|undo|reject\p{L}*|den(?:y|ied)|declin\p{L}*|refus\p{L}*|disapprov\p{L}*|revok\p{L}*|withdr[ae]w\p{L}*|against|if|unless|until|when|once|before|first|except|instead|maybe|perhaps|possibly|might|whether|but|only|without|almost|yet|forbid\p{L}*|prevent\p{L}*)(?!\p{L})/iu;

export function isAffirmation(message: string, approvalId?: number): boolean {
  const text = message.trim().normalize("NFC");
  if (!text || text.length > 512 || /[?？\r\n"'„“”«»\x60]/u.test(text) || NEGATION.test(text) || NEGATION_EN.test(text)) return false;
  const normal = text.replace(/[ \t]+/g, " ").replace(/[.!]+$/u, "");
  if (/\p{N}/u.test(normal)) {
    if (!Number.isSafeInteger(approvalId) || !approvalId || approvalId < 1) return false;
    const numbers = normal.match(/\p{N}+/gu);
    if (numbers?.length !== 1 || numbers[0] !== String(approvalId)) return false;
    // A longer message may explicitly reference and redeem one approval.
    // A ticket number, an amount or a bare number is never permission.
    return /^(?:(?:freigabe|approval) *#? *|#)\d+$/iu.test(normal) ||
      /(?:^|, *)(?:(?:ja|ok(?:ay)?)[ ,]+)?(?:bitte )?freigabe *#? *\d+ (?:bitte )?(?:einlösen|freigeben|bestätigen|genehmigen)(?: und danach .+)?$/iu.test(normal) ||
      /(?:^|, *)(?:(?:yes|ok(?:ay)?)[ ,]+)?(?:please )?(?:approve|confirm|redeem) (?:approval *#? *|#)\d+(?:,? please)?(?: and then .+)?$/iu.test(normal);
  }
  return text.length <= 120 && (SHORT_CONFIRMATION.test(normal) || SHORT_ACTION.test(normal) || SHORT_ACTION_EN.test(normal));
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
      eq(approvals.tenantId, WALLET_TENANT), eq(approvals.policyRevision, APPROVAL_REVISION), eq(approvals.status, "pending"), gt(approvals.expiresAt, now)))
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
  const fetch = tool === "fetch_url" || tool === "browse_page" || tool === "motion_video";
  if (fetch && typeof input.url === "string" && isLinkFromEmail(input.url)) {
    logger.info({ tool }, "Link is from an email — approval required");
    return "R2";
  }
  if (tool === "browser_do" && Array.isArray(input.schritte) && input.schritte.some(step => typeof step?.url === "string" && isLinkFromEmail(step.url))) return "R3";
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

const linkedByMail = (input: Record<string, unknown>) => escalate("R0", "browser_do", input) !== "R0";
/** Internal and reversible work. Calls, commands and public knowledge keep a card for each time. */
const sourceGrant = (tool: string) => ["create_subagent", "schedule_goal", "skill_entwerfen", "propose_code_change"].includes(tool);
/** May one yes hold for the rest of the conversation? R3 is excluded by its tier. */
export const sessionGrantable = (tool: string) => !(EXTERNAL_CONTENT_GOALS.has(tool) && basisTier(tool) === "R1") || sourceGrant(tool);
/** The sentence for the person is not executed. Said differently, it is still the same plan. */
function executed(tool: string, input: Record<string, unknown>) {
  if (tool !== "browser_do") return input;
  const { vorhaben: _said, einzelfreigabe: _single, ...plan } = input;
  return plan;
}

export type PolicyDecision =
  | { allow: true; walletGrant?:WalletGrant; walletVersion?: string; authorization?: PurchaseAuthorization; guard?: BrowserGuard }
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
  computer?: import("./cloud-computer").PersonalComputer,
): Promise<PolicyDecision> {
  const isolatedWallet = sensitiveProfile === "broker" && needsWalletStamp(tool,input);
  if ((isolatedWallet && !moduleEnabled("wallet")) || !toolEnabled(tool) || profileBlocks(tool) || (!isolatedWallet && sensitiveProfile !== "legacy" && tool === "browser_do" &&
      (needsWalletStamp(tool, input) || input.adresse != null)))
    return {allow:false, message:localizedCopy.unknownToolDenied};
  if (!classifiedTool(tool, input, connector)) return {allow:false, message:localizedCopy.unknownToolDenied};
  if (directSshBlocked(tool)) return { allow: false, message: DIRECT_SSH_DENIAL };
  const outbound = OUTBOUND_TOOLS.has(tool) || tool.startsWith("mcp__") ||
    (tool === "firmenwissen_speichern" && input.oeffentlich === true);
  // Scan before creating, displaying or redeeming any approval, including
  // automatic reads and payloads under an existing multi-call grant.
  const data = outbound ? classifyOutboundData(input) : "ordinary";
  if (data === "restricted" || data === "uninspectable")
    return {allow:false, message:data === "restricted" ? localizedCopy.restrictedData : localizedCopy.inspectionLimit};
  const financial = data === "financial";
  // Opening even a read-only URL sends a request. A foreign document cannot
  // select its destination on the strength of the normal reading exemption.
  const navigation = tool === "browser_do" && Array.isArray(input.schritte) &&
    input.schritte.some(step => step?.art === "oeffne");
  // The account owner can opt into a sequence of offline steps for one
  // selected project and session. External effects keep normal approvals.
  const approvedOffline = tool==="cloud_computer" && !!computer && input.destination===computer.target &&
    computer.offlineGrant(input.kind) && !connector && !voice;
  const afterSource = financial || navigation ? await hasRecentExternalSource(conversationId, progressKey)
    : approvedOffline || (tool === "cloud_computer" && input.kind === "status") ? false : await requiresSourceApproval(tool, conversationId, progressKey);
  const purchase = purchaseEffect(tool, input);
  if (purchase && (!connector || !purchase.server))
    return {allow:false, message:"Name the purchase server explicitly so the order can be reviewed."};
  const contract=purchase ? boundContract(purchase.server,purchase.operation) : null;
  const assessed = riskFor(tool, input, conversationId ?? null);
  const voiceAction = !!voice && ["ruf_an", "email_send", "send_sms", "plane_rueckruf"].includes(tool);
  if (voice?.redeem !== undefined && (!voiceAction || connector || purchase || !conversationId || conversationId >= 0))
    return {allow:false, message:"Invalid voice approval scope."};
  const minimum = navigation && afterSource ? "R3" : (afterSource || voiceAction) && assessed === "R1" ? "R2" : assessed;
  const risk = escalate(minimum, tool, input);
  // Discovery caches may only increase the tier of the live, pinned target.
  const effective = connector && connector.riskTier > risk ? connector.riskTier : risk;
  const tier = isolatedWallet || purchase || (financial && (afterSource || connector)) ? "R3"
    : financial && !needsApproval(effective) ? "R2" : effective;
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
  const scope = durableSourceScope(conversationId, progressKey) ?? sourceCacheKey(conversationId);
  // Bind the entire tenant snapshot. Even a changed implicit default (one address)
  // must invalidate consent. No secrets are read to construct a review.
  const walletPlan = isolatedWallet ? walletPlanDigest(WALLET_TENANT,tool==="browser_do" ? "operate" : "tool",input) : undefined;
  const walletVersion = isolatedWallet ? await walletRpc({op:"stamp"}) : needsWalletStamp(tool, input) ? walletStamp((await db.execute<{id:number; revision:string}>(
    sql`SELECT id, revision FROM lukas_wallet WHERE tenant_id = ${WALLET_TENANT}`
  )).rows) : undefined;
  const hash = contract ? orderReviewHash(tool, scope, argumentsPreview) : hashArguments(tool, {
    scope,
    // Previously issued one-off approvals may have shown only a prefix.
    previewVersion: 2, policyRevision: APPROVAL_REVISION, afterSource, tier, plan: executed(tool, input), ...(walletVersion ? {walletVersion} : {}), ...(walletPlan ? {walletPlan} : {}),
    ...(voiceAction ? {voiceScope: voice!.scope} : {}),
    ...(connector ? {connectorScope:connector.scope} : {}),
  });
  if (purchase && connector) {
    return authorizePurchase({
      contract, tool, scope:durableSourceScope(conversationId, progressKey), conversationId,
      effectKey:purchase.key, payloadHash:hash, preview:argumentsPreview, ttl:APPROVAL_TTL_MINUTES,
      connectorScope:connector.scope,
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
        eq(approvals.tool,tool),eq(approvals.riskTier,"R2"),eq(approvals.tenantId,WALLET_TENANT),eq(approvals.policyRevision,APPROVAL_REVISION),eq(approvals.argumentsHash,hash),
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
        eq(approvals.tool, "ruf_an"), eq(approvals.tenantId, WALLET_TENANT), eq(approvals.policyRevision, APPROVAL_REVISION), eq(approvals.argumentsHash, hash),
        eq(approvals.status, "allowed"), gt(approvals.expiresAt, now),
        sql`(${approvals.geltung} = 'einmal' OR (${approvals.geltung} = 'auftrag' AND ${approvals.verbleibend} > 0))`,
      )).returning({ id: approvals.id });
    return claimed ? { allow: true } : staleCall;
  }

  // Browser work without a card of its own: a plain age question the person has just answered, or a
  // website allowed for this conversation. The browser service checks every single element again.
  if (tool === "browser_do" && !afterSource && !financial && !walletVersion && conversationId !== undefined && conversationId > 0 && !linkedByMail(input)) {
    const age = answersAge(input, rawUserMessage);
    if (age !== null && await browserGuards()) return { allow: true, guard: { art: "alter", alter: age } };
    const grants = await db.select().from(approvals).where(and(
      eq(approvals.tool, tool), eq(approvals.conversationId, conversationId), eq(approvals.geltung, "auftrag"),
      eq(approvals.tenantId, WALLET_TENANT), eq(approvals.policyRevision, APPROVAL_REVISION), eq(approvals.status, "allowed"),
      gt(approvals.verbleibend, 0), gt(approvals.expiresAt, now))).orderBy(desc(approvals.id)).limit(10);
    for (const grant of grants) {
      const site = scopeFrom(grant.connectorScope);
      if (!site || !fitsScope(input, site) || !await browserGuards()) continue;
      const [used] = await db.update(approvals).set({ verbleibend: sql`${approvals.verbleibend} - 1` })
        .where(and(eq(approvals.id, grant.id), eq(approvals.status, "allowed"), gt(approvals.verbleibend, 0), gt(approvals.expiresAt, now)))
        .returning({ id: approvals.id });
      if (used) return { allow: true, guard: { art: "sitzung", hosts: site.hosts } };
    }
  }

  // Job grants are bounded by chat, tool, time and use count. They never
  // authorize R3 or replace review of an exact outbound draft.
  // A tool that is only asked about because of foreign text was already shown with that text when the
  // person allowed it for the whole conversation.
  if (!financial && (!afterSource || sourceGrant(tool)) && tier !== "R3" && tool !== "mcp_call" && tool !== "firmenwissen_speichern" && conversationId !== undefined && conversationId > 0) {
    // Older dashboards could grant a whole-job scope for an outbound draft.
    // Redeem it once, only for the exact recipient and message originally displayed.
    const exactDraft = tool === "email_send" || tool === "send_sms" || tool === "ruf_an" || tool === "plane_rueckruf";
    const [job] = await db
      .update(approvals)
      .set(exactDraft ? { status: "used", decidedAt: now, verbleibend: 0 }
        : { verbleibend: sql`${approvals.verbleibend} - 1` })
      .where(
        and(
          eq(approvals.tool, tool),
          eq(approvals.conversationId, conversationId),
          eq(approvals.geltung, "auftrag"),
          eq(approvals.tenantId, WALLET_TENANT), eq(approvals.policyRevision, APPROVAL_REVISION),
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
        eq(approvals.tenantId, WALLET_TENANT), eq(approvals.policyRevision, APPROVAL_REVISION), eq(approvals.argumentsHash, hash),
        eq(approvals.status, "allowed"),
        eq(approvals.geltung, "einmal"),
        gt(approvals.expiresAt, now),
      ),
    )
    .returning();

  if (redeemed) {
    logger.info({ tool, approvalId: redeemed.id }, "Approval revoked");
    if (isolatedWallet && walletVersion && walletPlan) return {allow:true,walletVersion,walletGrant:{
      plan:walletPlan,
      id:redeemed.id,version:walletVersion,until:Math.min(redeemed.expiresAt.getTime(),Date.now()+30000)
    }};
    return walletVersion ? { allow: true, walletVersion } : { allow: true };
  }

  // Is there an open request for these arguments?
  const [pending] = await db
    .select()
    .from(approvals)
    .where(
      and(
        eq(approvals.tenantId, WALLET_TENANT), eq(approvals.policyRevision, APPROVAL_REVISION), eq(approvals.argumentsHash, hash),
        eq(approvals.status, "pending"),
        gt(approvals.expiresAt, now),
      ),
    )
    .limit(1);

  // Accept the operator's own unambiguous reply to an earlier request.
  // The pending row must match this tool, conversation and argument hash.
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
    const alsJob = !financial && tool.startsWith("mcp__") && !!conversationId && conversationId > 0;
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
        eq(approvals.tenantId, WALLET_TENANT), eq(approvals.policyRevision, APPROVAL_REVISION), eq(approvals.argumentsHash, hash), gt(approvals.expiresAt, new Date())))
      .returning();
    if (confirmed) {
      logger.info(
        { tool, approvalId: confirmed.id, alsAuftrag: alsJob },
        "Approval by confirmation in chat",
      );
      return { allow: true };
    }
  }

  // The website is remembered with the request: the card names it, and "always allow" holds only there.
  const site = tool === "browser_do" && !afterSource && !financial && !walletVersion ? planScope(input, conversationId) : null;
  const siteScope = site && await browserGuards() ? scopeText(site) : null;
  if (pending && tool === "browser_do" && pending.connectorScope !== siteScope)
    await db.update(approvals).set({ connectorScope: siteScope }).where(and(eq(approvals.id, pending.id), eq(approvals.status, "pending")));

  // A delayed sibling may arrive after redemption. An affirmative reply
  // to a used draft must never mint another pending copy for a later sibling.
  if (!pending && rawUserMessage && isAffirmation(rawUserMessage) && tier === "R2") {
    const [consumed] = await db.select({ id: approvals.id }).from(approvals)
      .where(and(eq(approvals.tenantId, WALLET_TENANT), eq(approvals.policyRevision, APPROVAL_REVISION), eq(approvals.argumentsHash, hash), eq(approvals.status, "used"), gt(approvals.expiresAt, now)))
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
      .where(and(eq(approvals.tenantId, WALLET_TENANT), eq(approvals.policyRevision, APPROVAL_REVISION), eq(approvals.argumentsHash, hash), eq(approvals.status, "pending"),
        gt(approvals.expiresAt, new Date())))
      .limit(1);
    if (existing) return existing;
    const [created] = await tx
        .insert(approvals)
        .values({
          tenantId: WALLET_TENANT,
          conversationId: conversationId ?? null,
          tool,
          riskTier: tier,
          argumentsHash: hash,
          policyRevision: APPROVAL_REVISION,
          connectorScope: connector?.scope ?? siteScope,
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

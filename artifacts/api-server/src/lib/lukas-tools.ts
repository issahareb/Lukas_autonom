// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libLukasToolsMessages as localizedCopy } from "../locales/de";
import { currentPlan } from "@workspace/lukas-core/usage/goal-budget";
import { calendarRequest } from "./workspace-safety";
import { checkSchedule, scheduleTool } from "./workspace-calendar";
import { checkWorkspaceSubmission } from "./workspace-exports";
import { needsObservation, checkObservation, observationTool } from "./workspace-evidence";
import { workspaceFeedback, workspaceSchema, workspaceSchemas, workspaceTools } from "./workspace-tools";
import { webSearch } from "./web-search";
import { inputOnlyDraft, selectTools as chooseTools, stableToolSet } from "./tool-selection";
import type OpenAI from "openai";
import { db } from "@workspace/db";
import { goalsTable, diaryTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { setLukasStatus } from "./lukas-status";
import { recordEmotion } from "./emotion-engine";
import { queryRows } from "./vps-db";
import { searchEmails, readEmail, sendEmail, checkEmailSetup } from "./email";
import { executeCommand, resetSandbox, executeOnHost } from "./code-sandbox";
import { githubRequest, resolveGithubOwner, ownRepoRef } from "./github";
import { createProposal, getProposal } from "./proposals";
import { MCP_TOOL_PREFIX, activeServers, callMcpTool, orderChannel } from "./mcp";
import { reviewTool, type ConnectorReview } from "./mcp-contract";
import { submitOrder } from "./order-resolution";
import type { ReceiptBook, RecordEvidence } from "@workspace/lukas-core/agent/effect-receipt";
import { runSubagent, subagentOverview, createSubagent, fixError } from "./subagents";
import { notifyOperator } from "./notify";
import { startCall } from "./phone";
import { phoneStatus } from "./phone-status";
import { phoneContacts } from "./phone-contacts";
import { singleTargetGrant, type OwnerCallGrant } from "./owner-call-grant";
import { phoneNumber } from "./phone-number";
import { errorGroups } from "./debug-log";
import { usageOverview } from "./ai/model-client";
import { logger } from "./logger";
import { checkPolicy, setMcpRiskTiers, policyHint, markExternalContent, riskFor } from "./policy";
import { emergencyStopActive, emergencyStopNotice } from "./emergency-stop-state";
import { needsActionLedger, withActionLedger } from "./action-ledger";
import { canCacheRead, readOnce, invalidateReads } from "./read-cache";
import { sendSms } from "./sms";
import { omitSmsSend, parseSmsStatusQuestion } from "./sms-status-question";
import { completedBrowserPlan } from "./browser-receipt";
import { operatePage, type Step } from "./browser";
import { browserServiceConfigured } from "./browser-service";
import { recordImage, screenshotAllowed } from "./image-storage";
import { recordGoalWork, goalSummary, summaryLine } from "./goal-summary";
import { accessFor } from "./credentials";
import { onlyOnce } from "./send-guard";
import { emailReservation } from "./email-envelope";

export { LUKAS_TOOLS } from "./lukas-tool-catalog";
import { LUKAS_TOOLS } from "./lukas-tool-catalog";
import { directSshBlocked } from "./host-command-policy";
import { fetchUrl, browsePage } from "./web-reader";

/*
 * His own error log, readable. It was in the database all along, and it was read from one place: the
 * dashboard. Lukas didn't have a tool for it — he was blind to his own errors, and therefore
 * couldn't report or fix them. Summary instead of line by line: individual entries say little, "this
 * error came 14x" says everything.
 */
async function readDiagnose(hours: number): Promise<string> {
  const groups = await errorGroups(Math.max(1, Math.min(hours, 168)));
  if (groups.length === 0) {
    return localizedCopy.readDiagnoseNoErrorHasBeenLogged(`${hours}`);
  }

  const linesValue = groups.slice(0, 20).map((g, i) => {
    const recurrent = g.anzahl >= 3 ? localizedCopy.recurrentLinesValueRepeatedCode : "";
    return (
      `${i + 1}. [${g.scope}] ${g.anzahl}×${recurrent}\n` +
      `   zuletzt ${g.zuletzt}\n` +
      `   ${g.beispiel.slice(0, 500)}`
    );
  });

  const frequent = groups.filter((g) => g.anzahl >= 3).length;
  return (
    localizedCopy.readDiagnoseErrorsLastHoursFrequencyGroups(`${hours}`, `${groups.length}`) +
    linesValue.join("\n\n") +
    (frequent > 0
      ? localizedCopy.readDiagnoseTheseRepeatSingleErrorCan(`${frequent}`) +
        localizedCopy.readDiagnoseWhatRepeatsItselfErrorCode
      : localizedCopy.readDiagnoseNoneRepeatedLooksLikeIsolated)
  );
}


async function getTradingStats(): Promise<string> {
  const stats = await queryRows<{ status: string; count: string; total_pnl: string | null }>(
    `SELECT status, COUNT(*)::text AS count, SUM(pnl)::text AS total_pnl
     FROM trades GROUP BY status`,
  );
  const bankroll = await queryRows<{
    bot: string;
    balance: string;
    pnl: string | null;
    recorded_at: string | null;
  }>(
    `SELECT DISTINCT ON (bot) bot, balance::text, pnl::text, recorded_at::text
     FROM bankroll_history ORDER BY bot, recorded_at DESC`,
  );
  if (stats.length === 0 && bankroll.length === 0) {
    return localizedCopy.getTradingStatsNoTradingDataExistsTables;
  }
  const lines: string[] = [localizedCopy.linesGetTradingTradesStatus];
  for (const row of stats) {
    lines.push(`- ${row.status}: ${row.count} Trades, PnL: ${row.total_pnl ?? "0"}`);
  }
  lines.push("", "AKTUELLE BANKROLL JE BOT:");
  for (const row of bankroll) {
    lines.push(`- ${row.bot}: ${row.balance} (PnL: ${row.pnl ?? "0"}, Stand: ${row.recorded_at ?? "?"})`);
  }
  return lines.join("\n");
}

async function githubListRepos(): Promise<string> {
  const repos = (await githubRequest("/user/repos?per_page=100&sort=updated")) as Array<{
    full_name: string;
    private: boolean;
    description: string | null;
    language: string | null;
    updated_at: string;
  }>;
  if (repos.length === 0) return localizedCopy.githubListReposNoReposFound;
  return repos
    .map(
      (r) =>
        `- ${r.full_name}${r.private ? " (privat)" : ""}: ${r.description ?? localizedCopy.joinGithubListNoDescription} [${r.language ?? "?"}] — zuletzt aktualisiert ${r.updated_at}`,
    )
    .join("\n");
}

// Bound the amount of repository text added to the next model request.
const GITHUB_READ_BUDGET = 18000;
const GITHUB_MAX_PATHS = 6;

/** A file or directory. The caller has already solved Owner and Branch. */
async function readOnePath(
  owner: string,
  repo: string,
  ref: string | null,
  path: string,
  budget: number,
): Promise<string> {
  const cleanPath = path.replace(/^\/+/, "");
  const query = ref ? `?ref=${encodeURIComponent(ref)}` : "";
  const url = `/repos/${owner}/${repo}/contents${cleanPath ? "/" + cleanPath.split("/").map(encodeURIComponent).join("/") : ""}${query}`;
  const data = await githubRequest(url);

  if (Array.isArray(data)) {
    const entries = data as Array<{ type: string; name: string }>;
    return (
      `Verzeichnis ${cleanPath || "/"} in ${owner}/${repo}${ref ? ` (Branch ${ref})` : ""}:\n` +
      entries.map((e) => `- ${e.type === "dir" ? "[dir] " : ""}${e.name}`).join("\n")
    );
  }

  const file = data as { type: string; content?: string; encoding?: string };
  if (file.type !== "file" || !file.content) {
    throw new Error(localizedCopy.readOnePathNoFileContentAvailablePossibly);
  }
  const content = Buffer.from(file.content, file.encoding === "base64" ? "base64" : "utf-8").toString("utf-8");
  return content.length > budget ? content.slice(0, budget) + localizedCopy.readOnePathAbbreviated : content;
}

/*
 * Multiple paths in one call. Before that, the tool read exactly one file, but understanding a repo
 * means looking at a dozen files — and each one cost a full lap through the model, the complete
 * prompt again. Two files were two-prompts, not two-propped files, and the files are fetched in
 * parallel and share a text budget: otherwise, the batch moves the cost from the prompt to the
 * result. An error on a file doesn’t tip the entire call — otherwise a single typo in the path would
 * throw away the other five results.
 */
async function githubReadPath(repoInput: string, pathsValue: string[]): Promise<string> {
  const { owner, repo } = await resolveGithubOwner(repoInput);
  const ref = ownRepoRef(repo);

  const list = (pathsValue.length > 0 ? pathsValue : [""]).slice(0, GITHUB_MAX_PATHS);
  const proFile = Math.max(1500, Math.floor(GITHUB_READ_BUDGET / list.length));

  if (list.length === 1) {
    return await readOnePath(owner, repo, ref, list[0], GITHUB_READ_BUDGET);
  }

  const results = await Promise.all(
    list.map(async (pathValue) => {
      try {
        return { pfad: pathValue, text: await readOnePath(owner, repo, ref, pathValue, proFile) };
      } catch (err) {
        return { pfad: pathValue, text: localizedCopy.resultsError(`${err instanceof Error ? err.message : String(err)}`) };
      }
    }),
  );

  return results
    .map((e) => `───── ${e.pfad || "/"} ─────\n${e.text}`)
    .join("\n\n");
}

/*
 * Lukas proposes a code change. consciously NO branch and NO pull request. Operator doesn’t want to
 * switch to GitHub for every little thing — the proposal ends up in the dashboard, in understandable
 * language, and is accepted, rejected or returned with a single click. Nothing is written here yet:
 * the proposal only goes to our own database. That’s why this tool call doesn’t need separate
 * approval — the decision in the dashboard IS approval, and two gates in a row would just be idle
 * without making anything more secure.
 */
async function proposeCodeChange(
  repoInput: string,
  title: string,
  summary: string,
  reasoning: string,
  files: Array<{ path: string; content: string }>,
  conversationId?: number,
): Promise<string> {
  if (files.length === 0) throw new Error(localizedCopy.proposeCodeChangeNoFilesSpecified);
  const proposal = await createProposal({
    conversationId,
    repo: repoInput,
    title,
    summary,
    reasoning,
    files,
  });

  return (
    localizedCopy.proposeCodeChangeProposalNowBetreibersDashboardUnder(`${proposal.id}`) +
    `Titel: ${title}\n` +
    `Betroffene Dateien: ${files.map((f) => f.path).join(", ")}\n\n` +
    localizedCopy.proposeCodeChangeNothingHasBeenChangedYet +
    localizedCopy.proposeCodeChangeSendProposalBackComment +
    localizedCopy.proposeCodeChangeTechnicalTermsWhatSaysWhy
  );
}

/** A proposal decision and a GitHub merge are two separate observations. */
async function readCodeProposal(input: Record<string, unknown>): Promise<string> {
  const { id, path, offset = 0, checkGithub = false } = input;
  if (Object.keys(input).some(k => !["id", "path", "offset", "checkGithub"].includes(k)) ||
      typeof id !== "number" || !Number.isInteger(id) || id < 1 || id > 2147483647 ||
      typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0 ||
      (path === undefined ? offset !== 0 : typeof path !== "string" || !path.trim()) ||
      typeof checkGithub !== "boolean") {
    throw Error("Expected a positive proposal ID, optional exact path, character offset and checkGithub flag.");
  }
  const row = await getProposal(id);
  if (!row) return JSON.stringify({ id, found: false });
  const selected = path === undefined ? [] : row.files.filter(f => f.path === path);
  if (path !== undefined && selected.length !== 1)
    throw Error("Expected one exact stored proposal path.");
  const file = selected[0];
  if (file && offset > file.content.length) throw Error("Offset exceeds proposed file length.");
  const end = file ? Math.min(file.content.length, offset + 8000) : 0;

  // Never fetch a URL supplied by the model or follow a stored arbitrary link.
  const match = row.pullRequestUrl?.match(/^https:\/\/github\.com\/([a-z0-9-]+)\/([a-z0-9_.-]+)\/pull\/([1-9]\d*)$/i);
  let github = row.pullRequestUrl ? "not_checked" : "no_link_recorded";
  if (checkGithub && row.pullRequestUrl) {
    github = "unknown";
    if (match && ![".", ".."].includes(match[2]) &&
        [match[2], match[1] + "/" + match[2]].some(repo => repo.toLowerCase() === row.repo.toLowerCase())) {
      try {
        const pr = await githubRequest(`/repos/${match[1]}/${match[2]}/pulls/${match[3]}`) as {
          state?: string; merged?: boolean; html_url?: string;
        };
        if (pr.html_url === row.pullRequestUrl && typeof pr.merged === "boolean") {
          if (pr.merged) github = "merged";
          else if (pr.state === "closed") github = "closed_unmerged";
          else if (pr.state === "open") github = "open";
        }
      } catch {
        // Keep the recorded decision usable when GitHub is unavailable.
      }
    }
  }
  return JSON.stringify({
    id, found: true, repo: row.repo, decision: row.status, createdAt: row.createdAt, decidedAt: row.decidedAt,
    title: row.title.slice(0, 300), summary: row.summary.slice(0, 2400),
    reasoning: row.reasoning.slice(0, 1600), comment: row.comment?.slice(0, 1600),
    previousAttemptFailed: row.status === "pending" && !!row.appliedResult,
    branch: row.branchName, baseCommit: row.baseCommit, pullRequestUrl: match?.[0] ?? null, github,
    files: row.files.slice(0, 30).map(f => ({ path: f.path.slice(0, 500), length: f.content.length })),
    fileCount: row.files.length,
    proposedFile: file && { path: file.path, offset, content: file.content.slice(offset, end),
      nextOffset: end < file.content.length ? end : null },
  });
}

async function githubSearchCode(repoInput: string, query: string): Promise<string> {
  const { owner, repo } = await resolveGithubOwner(repoInput);
  const q = `${query} repo:${owner}/${repo}`;
  const data = (await githubRequest(`/search/code?q=${encodeURIComponent(q)}`)) as {
    items: Array<{ path: string }>;
  };

  /*
   * GitHub's code search ALWAYS searches only the default branch — unlike github_read_path, there is
   * no ref parameter for this, that can't be avoided. For Lukas' own repo, the default branch is an
   * old fossil without the actual code. Without this warning, "no hits" would look like proof that
   * something does not exist — but it only means that the FALSE branch was searched. This is exactly
   * what happened on 10.08.: a search for "transcribe" found nothing, although the transcription has
   * been built into routes/lukas.ts for weeks.
   */
  const ownRef = ownRepoRef(repo);
  let disclaimer = "";
  if (ownRef) {
    const repoInfo = (await githubRequest(`/repos/${owner}/${repo}`)) as {
      default_branch: string;
    };
    if (repoInfo.default_branch !== ownRef) {
      disclaimer =
        localizedCopy.githubSearchCodeImportantSearchOnlySearchesBranch(`${repoInfo.default_branch}`) +
        localizedCopy.githubSearchCodeGitHubRestrictionNotConfigurable +
        localizedCopy.githubSearchCodeButNoHitsDoesNot(`${ownRef}`) +
        localizedCopy.githubSearchCodeButJustDoesNotStand +
        localizedCopy.githubSearchCodeCodeGithubReadPathConcrete +
        localizedCopy.githubSearchCodeDirectoryListing;
    }
  }

  if (!data.items || data.items.length === 0) return disclaimer + localizedCopy.githubSearchCodeNoHits;
  return disclaimer + data.items.slice(0, 15).map((it) => `- ${it.path}`).join("\n");
}

// An isolated workspace has one registered MCP server. The flag is set
// by the host for the lifetime of a dedicated worker, never from chat.
type ToolContext = { voice?: import("./ai/voice-approval").VoiceContext; phoneApprovalId?: number; lease?:import("./goal-lease").GoalLease; child?: import("./child-results").ChildResultSlot; workStep?: import("./work-progress").StepBinding; receiptBook?: ReceiptBook; ownerDashboard?: boolean; observeWeb?: import("./research-sources").ObserveWeb; rawUserMessage?: string; turnStartedAt?: number; conversationId?: number; progressKey?: string; signal?: AbortSignal; telefonOwnerContactId?: number; ownerCallGrant?: OwnerCallGrant };
export async function executeLukasTool(
  name: string,
  input: Record<string, unknown>,
  ctx: ToolContext = {},
): Promise<string> {
  if (process.env.LUKAS_ISOLATED_WORKSPACE === "workspace") checkWorkspaceSubmission(name, input);
  // Only the authenticated dashboard route can set this flag. Discovery and
  // model-supplied arguments cannot authorize access to private proposals.
  if (name === "read_code_proposal" && ctx.ownerDashboard !== true)
    throw Error("Code proposals are private to the dashboard.");
  // Resolve a discovered built-in to its canonical tool, then apply THAT
  // tool's unchanged policy (including raw owner message and call grants).
  if (name === "mcp_call" && input.tool !== "mcp_call" && LUKAS_TOOLS.some(t => t.type === "function" && t.function.name === input.tool)) {
    if (input.server !== undefined) throw Error("An external destination cannot refer to a built-in tool");
    return executeLukasTool(String(input.tool), (input.args ?? {}) as Record<string, unknown>, ctx);
  }
  if (name === "browser_do") {
    // Snapshot the complete plan before any asynchronous approval or ledger work.
    input = structuredClone(input);
    if (Object.hasOwn(input, "publicRead") && input.publicRead !== false) {
      // This is a separate, disposable render. Never promote a rejected read to
      // an operation, open a saved profile or forward any caller-supplied extras.
      const steps = input.schritte;
      const invalid = () => new Error("Public browsing accepts one HTTPS open and an optional scroll, without a session.");
      if (input.publicRead !== true || Object.keys(input).length !== 2 ||
          !Array.isArray(steps) || steps.length < 1 || steps.length > 2) throw invalid();
      const [open, scroll] = steps;
      if (open?.art !== "oeffne" || typeof open.url !== "string" ||
          Object.keys(open).length !== 2 || !/^https:\/\//i.test(open.url) ||
          /[\s{}]/.test(open.url)) throw invalid();
      const url = new URL(open.url);
      if (url.username || url.password) throw invalid();
      if (steps.length === 2 && (scroll?.art !== "scrolle" ||
          Object.keys(scroll).length !== 2 || !Number.isInteger(scroll.anzahl) ||
          scroll.anzahl < 1 || scroll.anzahl > 20)) throw invalid();
      if (!browserServiceConfigured()) throw new Error("Public browsing requires the isolated browser service.");
      // Re-enter the standard reader so email links, external source marks,
      // cancellation and destination checks still apply to the original URL.
      return executeLukasTool("browse_page", { url: open.url, scrolls: scroll?.anzahl ?? 0 }, ctx);
    }
    if (typeof input.sitzung !== "string" || !input.sitzung.trim()) throw new Error("An interactive plan requires a named browser session.");
  }
  /*
   * Policy gate. Consciously HERE, in the one place where every tool call has to go — whether it's
   * from dashboard chat, from WhatsApp, or from an autonomous background task. A check that you can
   * slip past a channel is not a check.
   */
  ctx.signal?.throwIfAborted();
  /*
   * Not stopping before anything else, even before the policy: even a permit request would already
   * have an effect. Reading (R0) remains allowed so that Lukas can explain what is going on.
   */
  if (emergencyStopActive() && riskFor(name, input, ctx.conversationId) !== "R0") return emergencyStopNotice(name);
  // Keep the reviewed connector input private across asynchronous policy,
  // source and ledger checks. No external reference may mutate its meaning.
  const nativeReceipt = ["email_send","send_sms","ruf_an","plane_rueckruf","storniere_rueckruf"].includes(name);
  if (nativeReceipt || name === "firmenwissen_speichern" || name === "mcp_call" || name.startsWith("mcp__")) input = structuredClone(input);
  const plan = currentPlan();
  if (plan && (name === "create_goal" || (name === "update_goal" && Number(input.id) !== plan.goalId)))
    throw Error(localizedCopy.executeLukasToolPassBoundReleasedDestination);
  const connector = await connectorFor(name,input);
  // Resolving a registration can wait for storage. Do not create an approval
  // if the caller cancelled while we were loading the connector.
  ctx.signal?.throwIfAborted();
  const phoneApprovalId = ctx.ownerDashboard && name === "ruf_an" ? ctx.phoneApprovalId : undefined;
  const decision = await checkPolicy(name, input, ctx.conversationId, ctx.rawUserMessage, ctx.progressKey, ctx.turnStartedAt, connector, phoneApprovalId, ctx.voice);
  // A session can close while the policy/database lookup is still pending.
  ctx.signal?.throwIfAborted();
  if (!decision.allow) {
    if (decision.approvalId) ctx.voice?.offer?.({id:decision.approvalId,tool:name,input:structuredClone(input)});
    return decision.message;
  }
  if (phoneApprovalId !== undefined || (ctx.voice?.redeem !== undefined && name === "ruf_an")) {
    // Only the exact numeric destination on the atomically redeemed card.
    const target = typeof input.nummer === "string" && /^[+\d\s()./-]+$/.test(input.nummer)
      ? phoneNumber(input.nummer) : "";
    ctx = { ...ctx, ownerCallGrant: target ? singleTargetGrant(target) : undefined };
  }
  const stage=(nativeReceipt || decision.authorization?.contractHash) ? ctx.receiptBook?.begin(name,input):undefined;
  const publish=(output:string)=>{
    if(stage) {
      let failed=false;
      try {
        failed=["unknown","uncertain","blocked","failed","unklar","error","disputed"].includes(JSON.parse(output)?.status);
      } catch { /* Native adapters may return a text acknowledgement. */ }
      if(failed || ctx.signal?.aborted) stage.discard();
      else stage.commit();
    }
    return output;
  };
  // From here, foreign text is in context — tools with a great impact need approval (see policy.ts,
  // FREMDINTENT).
  await markExternalContent(ctx.conversationId, name, ctx.progressKey);
  ctx.signal?.throwIfAborted();
  await ctx.lease?.check();
  // External impact: make a reservation beforehand, then complete it (see Action Book.ts).
  if (needsActionLedger(name)) {
    invalidateReads();
    try {
      const completed=await withActionLedger(name, input, ctx.conversationId, async (ref) => {
        ctx.signal?.throwIfAborted();
        await ctx.lease?.check();
        if (emergencyStopActive()) throw Error("Emergency stop active before dispatch");
        if (decision.authorization?.contractHash) return submitOrder(ref,orderChannel,ctx.signal,stage?.record);
        const output=await runToolImplementation(name, input, ctx, ref?.actionId,stage?.record,connector);
        // A generic MCP server has no trusted proof format. Preserve the
        // operator's original action but never promote its prose to success.
        if (decision.authorization) return JSON.stringify({status:"uncertain",actionId:ref.actionId,
          reason:"No configured order evidence contract. Verify with the merchant before repeating."});
        return output;
      }, undefined, decision.authorization, ctx.workStep);
      return publish(completed);
    } finally { invalidateReads(); }
  }
  // Read sharing never bypasses authorization or crosses an effect boundary.
  const readOnly = riskFor(name, input, ctx.conversationId) === "R0";
  if (readOnly && canCacheRead(name) && !(ctx.lease && name==="firmenwissen_lesen"))
    return readOnce(name, input, () => runToolImplementation(name, input, ctx), ctx.signal);
  if (!readOnly) invalidateReads();
  try {
    return publish(await runToolImplementation(name, input, ctx,undefined,stage?.record,connector));
  } finally { if (!readOnly) invalidateReads(); }
}

async function runToolImplementation(name: string, input: Record<string, unknown>, ctx: ToolContext, actionId?: number, record?:RecordEvidence, connector?:ConnectorReview): Promise<string> {
  // Tools of external MCP servers. AFTER the policy gate — they're not a special case that passes,
  // but run through the same check.
  if (name.startsWith(MCP_TOOL_PREFIX) || name === "mcp_call") {
    if (!connector) throw Error("MCP target not authorized");
    const args = name === "mcp_call" ? (input.args ?? {}) as Record<string, unknown> : input;
    const output = await callMcpTool(connector.serverId,connector.tool,args,ctx.conversationId,connector,ctx.signal);
    return process.env.LUKAS_ISOLATED_WORKSPACE === "workspace" ? workspaceFeedback(input.tool, output) : output;
  }

  switch (name) {
    case "check_observation":
      if (process.env.LUKAS_ISOLATED_WORKSPACE !== "workspace") throw Error("Unavailable tool.");
      return checkObservation(input);
    case "check_schedule":
      if (process.env.LUKAS_ISOLATED_WORKSPACE !== "workspace") throw Error("Unavailable tool.");
      return checkSchedule(input);
    case 'frage_betreiber': {
      const { askOperator } = await import('./ask-operator');
      return askOperator(input, ctx.conversationId, ctx.telefonOwnerContactId !== undefined);
    }
    case "browser_uebergabe": {
      const { requestHandover } = await import("./browser-view");
      return requestHandover(input, ctx.conversationId, ctx.telefonOwnerContactId !== undefined);
    }
    case "lese_website_kennzahlen": {
      const { readWebsiteMetrics } = await import("./website-metrics");
      return await readWebsiteMetrics(input);
    }
    case "lese_anfragen": {
      const { readEnquiries } = await import("./read-enquiries");
      return await readEnquiries(input);
    }
    case "plane_rueckruf": {
      const { scheduleCallback } = await import("./callbacks");
      return await scheduleCallback(input, ctx,record);
    }
    case "rueckruf_status": {
      const { callbackStatus } = await import("./callbacks");
      return JSON.stringify(await callbackStatus());
    }
    case "storniere_rueckruf": {
      const { cancelCallback } = await import("./callbacks");
      const result=await cancelCallback(String(input.id ?? ""));
      if (result.status==="storniert") record?.({kind:"callback",status:"cancelled",destination:String(result.id),reference:String(result.id)});
      return JSON.stringify(result);
    }
    case "set_expression": {
      const expression = input.expression;
      if (typeof expression !== "string" || !["neutral", "happy", "sad", "angry", "frustrated", "surprised", "curious", "sleepy", "wink"].includes(expression)) throw new Error("Unbekannter Gesichtsausdruck");
      return JSON.stringify({ ok: true, expression, surface: "lukas-web-chat" });
    }
    case "firmenwissen_lesen": {
      const { knowledgeNow, loadKnowledge } = await import("./profile");
      const id = Number(input.id);
      const allValue = ctx.lease && Number.isSafeInteger(id) && id>0 ? [await ctx.lease.readKnowledge(id)] :
        knowledgeNow().length ? knowledgeNow() : await loadKnowledge();
      const search = typeof input.suche === "string" ? input.suche.trim().toLowerCase() : "";
      if (Number.isInteger(id) && id > 0) {
        const e = allValue.find((w) => w.id === id);
        return e ? `#${e.id} [${e.bereich}${e.oeffentlich ? localizedCopy.runToolImplementationPublic : ", intern"}] ${e.titel}\n${e.inhalt}` : localizedCopy.runToolImplementationNoCompanyKnowledge(`${id}`);
      }
      const hits = search ? allValue.filter((w) => (w.titel + " " + w.inhalt).toLowerCase().includes(search)) : allValue;
      if (!hits.length) return search ? localizedCopy.runToolImplementationNoCompanyKnowledgeAbout(`${search}`) : localizedCopy.runToolImplementationNoCompanyKnowledgeHasBeen;
      return search
        ? hits.slice(0, 8).map((e) => `#${e.id} [${e.bereich}] ${e.titel}\n${e.inhalt.slice(0, 4000)}`).join("\n\n")
        : hits.map((e) => `#${e.id} [${e.bereich}${e.oeffentlich ? "" : ", intern"}] ${e.titel}`).join("\n");
    }
    case "firmenwissen_speichern": {
      const { createKnowledge, changeKnowledge } = await import("./profile");
      const dataValue = { titel: String(input.titel ?? ""), inhalt: String(input.inhalt ?? ""), bereich: String(input.bereich ?? "sonstiges"),
        oeffentlich: input.oeffentlich === true, quelle: "chat" };
      const replaced = Number(input.ersetzt);
      if (Number.isInteger(replaced) && replaced > 0) {
        const e = await changeKnowledge(replaced, dataValue);
        return e ? `Firmenwissen #${e.id} "${e.titel}" aktualisiert (${e.oeffentlich ? "öffentlich" : "intern"}).` : localizedCopy.runToolImplementationNoCompanyKnowledgeNothingChanged(`${replaced}`);
      }
      const e = await createKnowledge(dataValue);
      return localizedCopy.runToolImplementationCompanyKnowledgeStored(`${e.id}`, `${e.titel}`, `${e.bereich}`, `${e.oeffentlich ? localizedCopy.publicScope : localizedCopy.internalScope}`);
    }
    case "save_memory": {
      const { publishMemory } = await import("./memory-revisions");
      const { hasRecentExternalSource } = await import("./policy");
      const saved = await publishMemory(input, await hasRecentExternalSource(ctx.conversationId,ctx.progressKey));
      return saved.replaced
        ? localizedCopy.runToolImplementationMemorySavedNoLongerApplies(String(saved.id),String(saved.replaced))
        : localizedCopy.runToolImplementationRememberingSaved(String(saved.id));
    }
    case "lies_ergebnis": {
      const { readResultSlice } = await import("./ai/result-store");
      return readResultSlice(input.ref, input.offset, input.laenge);
    }
    case "skill_lesen": {
      const { readSkill } = await import("./skills");
      return await readSkill(input.name);
    }
    case "skill_entwerfen": {
      const { draftSkill } = await import("./skills");
      try { return await draftSkill(input as { name: unknown; beschreibung: unknown; anleitung: unknown }); }
      catch (err) { return err instanceof RangeError ? localizedCopy.runToolImplementationNotCreated(`${err.message}`) : Promise.reject(err); }
    }
    case "skill_importieren": {
      const { importSkill } = await import("./skill-learning");
      try { return await importSkill(input as { url?: unknown; text?: unknown }); }
      catch (err) { return err instanceof RangeError ? localizedCopy.runToolImplementationNotImported(`${err.message}`) : Promise.reject(err); }
    }
    case "plane_dauerauftrag": {
      const { createRecurringJob } = await import("./schedule");
      try { const a = await createRecurringJob(input as { titel: unknown; auftrag: unknown; plan: unknown; zeitzone?: unknown }); const { scheduleHint } = await import("./work-budget"); return `Dauerauftrag #${a.id} "${a.titel}" angelegt: ${a.text}.${await scheduleHint()}`; }
      catch (err) { return err instanceof RangeError ? localizedCopy.runToolImplementationNotCreated(`${err.message}`) : Promise.reject(err); }
    }
    case "create_goal": {
      const [row] = await db
        .insert(goalsTable)
        .values({
          title: String(input.title),
          description: String(input.description),
          priority: typeof input.priority === "string" ? input.priority : "medium",
          status: "active",
          progress: "just started",
          erledigtWenn: typeof input.erledigt_wenn === "string" ? input.erledigt_wenn.trim().slice(0, 1000) : "",
        })
        .returning();
      await recordGoalWork(row.id);
      return localizedCopy.runToolImplementationTargetCreated(`${row.id}`, `${row.title}`);
    }
    case "update_goal": {
      const id = Number(input.id);
      const updates: Record<string, unknown> = { updatedAt: new Date() };
      if (typeof input.progress === "string") updates.progress = input.progress;
      if (typeof input.status === "string") updates.status = input.status;
      /*
       * Mission contract: a goal with acceptance criterion is only "completed" with proof. otherwise
       * "done" would be again only an assertion.
       */
      if (input.status === "completed") {
        const [before] = await db.select().from(goalsTable).where(eq(goalsTable.id, id)).limit(1);
        const evidence = typeof input.nachweis === "string" ? input.nachweis.trim() : "";
        if (before?.erledigtWenn && evidence.length < 10) {
          return localizedCopy.runToolImplementationTargetNotCompletedAcceptanceCriterion(`${id}`, `${before.erledigtWenn}`);
        }
        if (evidence) updates.nachweis = evidence.slice(0, 2000);
      }
      /*
       * Target balance: whoever completes or abandons a goal, mentions the benefit (or why there was
       * none).
       */
      const use = typeof input.nutzen === "string" ? input.nutzen.trim().slice(0, 600) : "";
      const completion = input.status === "completed" || input.status === "abandoned" || input.status === "failed";
      if (completion && use) {
        const basis = typeof updates.nachweis === "string" ? updates.nachweis : "";
        updates.nachweis = `${basis}${basis ? "\n" : ""}Nutzen: ${use}`.slice(0, 2600);
      }
      await recordGoalWork(id);
      const [row] = await db
        .update(goalsTable)
        .set(updates)
        .where(eq(goalsTable.id, id))
        .returning();
      if (!row) return localizedCopy.runToolImplementationTargetNotFound(`${id}`);
      // Successes and failures touch Lukas – like a human being.
      if (input.status === "completed") {
        await recordEmotion({
          emotion: "pride",
          valence: 0.8,
          intensity: 0.8,
          cause: localizedCopy.causeRunToolGoalAchieved(`${row.title}`),
          source: "goal",
        });
      } else if (input.status === "abandoned" || input.status === "failed") {
        await recordEmotion({
          emotion: "disappointment",
          valence: -0.6,
          intensity: 0.7,
          cause: localizedCopy.causeRunToolAbandonedGoal(`${row.title}`),
          source: "goal",
        });
      }
      if (completion) {
        const summaryValue = summaryLine(await goalSummary(row.id).catch(() => ({ arbeitsgaenge: 0 } as any)), row.createdAt);
        const missing = use ? "" : localizedCopy.missingRunToolNextTimeFieldUseWhat;
        return localizedCopy.runToolImplementationTargetUpdatedStatus(`${row.id}`, `${row.status}`, `${summaryValue}`, `${use ? localizedCopy.benefit(`${use}`) : ""}`, `${missing}`);
      }
      return localizedCopy.runToolImplementationTargetUpdatedStatusProgress(`${row.id}`, `${row.status}`, `${row.progress}`);
    }
    case "write_diary": {
      const [row] = await db
        .insert(diaryTable)
        .values({
          content: String(input.content),
          mood: typeof input.mood === "string" ? input.mood : "neutral",
          energy: typeof input.energy === "string" ? input.energy : "normal",
        })
        .returning();
      return `Tagebucheintrag #${row.id} geschrieben.`;
    }
    case "feel": {
      const row = await recordEmotion({
        emotion: String(input.emotion),
        valence: Number(input.valence),
        intensity: Number(input.intensity),
        cause: String(input.cause),
        source: "chat",
      });
      return localizedCopy.runToolImplementationFeelingRegisteredMoodHasBeen(`${row.emotion}`, `${row.valence >= 0 ? "+" : ""}`, `${row.valence}`);
    }
    case "set_status": {
      await setLukasStatus({
        obsession: typeof input.obsession === "string" ? input.obsession : undefined,
        note: typeof input.note === "string" ? input.note : undefined,
      });
      return "Status aktualisiert.";
    }
    case "fetch_url":
      return await fetchUrl(
        String(input.url),
        typeof input.offset === "number" ? input.offset : 0,
        typeof input.query === "string" ? input.query : "",
        ctx.observeWeb,
      );
    case "browse_page":
      return await browsePage(
        String(input.url),
        typeof input.offset === "number" ? input.offset : 0,
        typeof input.scrolls === "number" ? input.scrolls : 12,
        ctx.observeWeb,
      );
    case "web_search":
      return await webSearch(String(input.query), ctx.observeWeb);
    case "query_memory": {
      const { memoryContextFor } = await import("./memory-retrieval");
      const result = await memoryContextFor(String(input.query), 10);
      return result || localizedCopy.runToolImplementationNothingFittingFoundMemory;
    }
    case "get_moltbook_activity": {
      const { getMoltbookActivitySummary } = await import("./moltbook-worker");
      return await getMoltbookActivitySummary(typeof input.query === "string" ? input.query : undefined);
    }
    case "get_trading_stats":
      return await getTradingStats();
    case "github_list_repos":
      return await githubListRepos();
    case "ruf_an":
      return await startCall(String(input.nummer), String(input.anlass ?? ""), ctx.ownerCallGrant, ctx.conversationId, true,record);
    case "telefon_hinweis": {
      if (!ctx.conversationId) return localizedCopy.runToolImplementationHintsUseFieldWhenPhone;
      const { phoneHint } = await import("./phone-notice");
      return await phoneHint(Number(input.anruf_id), String(input.text ?? ""), ctx.conversationId > 0 ? ctx.conversationId : undefined);
    }
    case "telefon_status":
      return await phoneStatus(input);
    case "telefon_einrichtung":
      return (await import("./phone-setup")).phoneSetupStatus();
    case "telefon_kontakte":
      return await phoneContacts(typeof input.suche === "string" ? input.suche : "");
    case "github_read_path":
      return await githubReadPath(
        String(input.repo),
        Array.isArray(input.paths)
          ? input.paths.map(String)
          : typeof input.path === "string"
            ? [input.path]
            : [],
      );
    case "github_search_code":
      return await githubSearchCode(String(input.repo), String(input.query));
    case "ask_subagent":
      return await runSubagent(String(input.agent), String(input.auftrag ?? ""), {
        schema: input.resultSchema,
        child: ctx.child?.owns(ctx.receiptBook) ? ctx.child : undefined,
        signal: ctx.signal,
      });
    case "read_usage": {
      const { caseStudiesReport, formatCaseStudy } = await import("./usage-case-study");
      return formatCaseStudy(await caseStudiesReport({von:input.von,bis:input.bis,vergleichVon:input.vergleichVon,vergleichBis:input.vergleichBis}));
    }
    case "read_diagnostics":
      return await readDiagnose(typeof input.stunden === "number" ? input.stunden : 24);
    case "melde_dich_beim_betreiber":
      return await notifyOperator({
        betreff: String(input.betreff ?? ""),
        text: String(input.text ?? ""),
        dringend: input.dringend === true,
      });
    case "fix_error":
      return await fixError(String(input.fehler ?? ""), typeof input.kontext === "string" ? input.kontext : undefined);
    case "mcp_find_tool":
      return await mcpFindTool(typeof input.query === "string" ? input.query : "");
    case "list_subagents":
      return await subagentOverview();
    case "create_subagent":
      return await createSubagent({
        slug: String(input.slug ?? ""),
        name: String(input.name ?? ""),
        prompt: String(input.prompt ?? ""),
        tools: Array.isArray(input.tools) ? input.tools.map(String) : [],
        zweck: typeof input.zweck === "string" ? input.zweck : undefined,
      });
    case "read_code_proposal":
      return readCodeProposal(input);
    case "propose_code_change": {
      // The model is not believed here: the arguments come from a generation and are checked before
      // the write access.
      const raw = Array.isArray(input.files) ? input.files : [];
      const files = raw.map((f, i) => {
        const entry = f as { path?: unknown; content?: unknown };
        if (typeof entry?.path !== "string" || !entry.path.trim()) {
          throw new Error(localizedCopy.filesRunToolFilesPathNotMissingText(`${i}`));
        }
        if (typeof entry?.content !== "string") {
          throw new Error(localizedCopy.filesRunToolFilesContentNotMissingText(`${i}`));
        }
        if (entry.path.includes("..")) {
          throw new Error(localizedCopy.filesRunToolFilesPathMustNotContain(`${i}`, `${entry.path}`));
        }
        return { path: entry.path, content: entry.content };
      });
      return await proposeCodeChange(
        String(input.repo),
        String(input.title ?? "").trim() || localizedCopy.runToolImplementationProposalLukas,
        String(input.summary ?? ""),
        String(input.reasoning ?? ""),
        files,
        ctx.conversationId,
      );
    }
    case "email_search":
      return await searchEmails(
        typeof input.query === "string" ? input.query : "",
        typeof input.limit === "number" ? input.limit : 10,
        input,
      );
    case "email_read":
      return await readEmail(String(input.uid),input);
    case "email_send": {
      // The confirmation check is now completely in the policy gate at the top: either operator
      // confirms in the running train ("send this") or he shares in the dashboard. The previous
      // double check at this point has still blocked even after the dashboard approval was granted –
      // two approvals for a decision, which was simply annoying without any security gain.
      /*
       * A mail that goes out a second time after a network breakdown cannot be retrieved — and the
       * recipient is a third party, not an operator.
       */
      const an = String(input.to);
      const subjectValue = String(input.subject);
      const bodyValue = String(input.body);
      checkEmailSetup();
      const unknown = JSON.stringify({ status: "uncertain", reason: "Check SMTP acceptance before any resend." });
      try {
        const mail = emailReservation(an, subjectValue, bodyValue);
        const delivery = await onlyOnce("email", mail.key, () =>
          sendEmail(an, subjectValue, bodyValue,record), actionId, mail.legacy);
        if (delivery.uncertain) return unknown;
        if (delivery.wiederholung) return JSON.stringify({ status: "blocked", reason: "Duplicate. No new email was sent." });
        return String(delivery.ergebnis);
      } catch (error) {
        if ((error as {code?:string})?.code === "EDELIVERYUNKNOWN") {
          const detail=(error as Error).cause as {code?:string;acceptedCount?:number;rejectedCount?:number}|undefined;
          if(detail?.code==="EPARTIALDELIVERY") return JSON.stringify({
            status:"uncertain",state:"partial",acceptedCount:detail.acceptedCount,rejectedCount:detail.rejectedCount,
            reason:"Some recipients were accepted. Check the recipient list before retrying.",
          });
          return unknown;
        }
        throw error;
      }
    }
    case "execute_command": {
      if (!ctx.conversationId) throw new Error(localizedCopy.runToolImplementationNoConversationIdAvailableSandbox);
      return await executeCommand(
        ctx.conversationId,
        String(input.command),
        typeof input.timeoutSeconds === "number" ? input.timeoutSeconds : 60,
        ctx.signal,
      );
    }
    case "browser_do": {
      const session = String(input.sitzung ?? "standard");
      const steps = Array.isArray(input.schritte) ? (input.schritte as Step[]) : [];

      /*
       * The login data for this session. They come out of the safe (or, as a backstop, from the
       * surrounding area) and go straight into the container — Lukas never sees them, and what he
       * doesn't know can't elicit a foreign website from him.
       */
      const access = await accessFor(session);

      /*
       * If a placeholder is missing, the plan is NOT executed, otherwise the browser will type the
       * curly brackets into the login form — this is a failed attempt, and after five of them the
       * account is blocked. An honest "that's missing" is cheaper than a blocked access, which
       * operator then has to open by hand.
       */
      const used = [...JSON.stringify(steps).matchAll(/\{\{([A-Z][A-Z0-9_]*)\}\}/g)].map(
        (m) => m[1],
      );
      const missingValue = [...new Set(used)].filter((f) => !(f in access));
      if (missingValue.length > 0) {
        const present = Object.keys(access).sort();
        return (
          localizedCopy.runToolImplementationSessionMissing(`${session}`, `${missingValue.map((f) => `{{${f}}}`).join(", ")}`) +
          (present.length
            ? localizedCopy.runToolImplementationNow(`${present.map((f) => `{{${f}}}`).join(", ")}`)
            : localizedCopy.runToolImplementationThereHasBeenNothingThere) +
          localizedCopy.runToolImplementationBetreiberSetsUpDashboardUnder +
          localizedCopy.runToolImplementationJustPutPlaceholdersTellHim
        );
      }

      const e = await operatePage(session, steps, access);
      if (e?.uebernommen) return JSON.stringify({ status: "blocked", reason: localizedCopy.operatorHasBrowser });
      // A transport failure can arrive after a submit. Keep the reservation
      // uncertain until reconciled rather than making the plan retryable.
      if (!e || e.fehler) return JSON.stringify({
        status: "unklar",
        detail: localizedCopy.runToolImplementationSiteCouldNotUsed(e?.fehler || "Browserantwort fehlt."),
      });
      const complete = completedBrowserPlan(steps, e);

      /*
       * The screenshot in the shelf — the loop makes it a picture message. Even with a BREAKDOWN
       * plan: just then the image is the most valuable thing it has. "Button not found" plus an
       * image with a cookie banner across the page is a diagnosis; "Button is not found" alone is
       * guessing.
       */
      const imageAllowed = screenshotAllowed(e.url);
      if (e.bild && imageAllowed) recordImage(ctx.conversationId, localizedCopy.runToolImplementationScreenPhoto(`${e.url ?? session}`), e.bild, "image/jpeg", "browser");

      const log = (Array.isArray(e.schritte) ? e.schritte.filter(Boolean) : [])
        .map((s) => `${s.ok ? "✓" : "✗"} ${s.nummer}. ${s.art}: ${s.info}`)
        .join("\n");
      const fields = Array.isArray(e.felder) && e.felder.length
        ? localizedCopy.fieldsRunToolOperatedPage(`${e.felder.slice(0, 30).join("\n")}`)
        : "";

      const detail = (
        (complete ? "" : "Fehler: Ablauf unvollständig oder widersprüchlich. Zustand prüfen, keine automatische Wiederholung.\n") +
        localizedCopy.runToolImplementationNow2(complete ? localizedCopy.stepsComplete : "Abgebrochen", `${e.titel ?? ""}`, `${e.url ?? "?"}`) +
        "Vor einer Erfolgsmeldung die tatsächliche Wirkung anhand des Seitenzustands prüfen.\n" +
        `${log}${fields}\n\nSeiteninhalt:\n${typeof e.text === "string" ? e.text.slice(0, 6000) : ""}`
        + (e.bild && !imageAllowed ? localizedCopy.runToolImplementationNoScreenshotModelTurnedOff : "")
      );
      return complete ? detail : JSON.stringify({ status: "unklar", detail });
    }
    case "send_sms": {
      const e = await sendSms({ an: typeof input.an === "string" ? input.an : "", text: typeof input.text === "string" ? input.text : "", quelle: "lukas", conversationId: ctx.conversationId, workStep: ctx.workStep });
      if(e.status==="uncertain") return JSON.stringify({status:"uncertain",reason:"Check SMS status before retrying."});
      if(e.wiederholung) return JSON.stringify({status:"blocked",reason:"Duplicate. No new SMS was sent."});
      if(e.ok && e.reference) record?.({kind:"sms",status:"accepted",destination:e.nummer,reference:e.reference});
      return e.ok
        ? localizedCopy.runToolImplementationSmsOutSegment(`${e.nummer}`, `${e.segmente}`, `${e.preis ? `, ${e.preis}` : ""}`)
        : JSON.stringify({ status: "failed", code: e.status, reason: localizedCopy.runToolImplementationSmsRefused });
    }
    case "execute_on_host": {
      return await executeOnHost(
        String(input.command),
        typeof input.timeoutSeconds === "number" ? input.timeoutSeconds : 120,
      );
    }
    case "reset_sandbox": {
      if (!ctx.conversationId) throw new Error(localizedCopy.runToolImplementationNoConversationIdAvailableSandbox);
      return await resetSandbox(ctx.conversationId);
    }
    default:
      throw new Error(`Unbekanntes Tool: ${name}`);
  }
}

/*
 * The name is assigned to mcp__<slug>__<tool>. A flat namespace would be a problem — two servers
 * with a search would overwrite each other, and Lukas couldn't tell whose tool he's calling.
 */
function splitMcpToolName(name: string): { slug: string; tool: string } {
  const rest = name.slice(MCP_TOOL_PREFIX.length);
  const sep = rest.indexOf("__");
  if (sep <= 0) throw new Error(localizedCopy.splitMcpToolInvalidMcpToolname(`${name}`));
  return { slug: rest.slice(0, sep), tool: rest.slice(sep + 2) };
}

async function resolveConnector(toolName:string, slug?:string):Promise<ConnectorReview> {
  const value = toolName.trim();
  const qualified = value.startsWith(MCP_TOOL_PREFIX) ? splitMcpToolName(value) : undefined;
  if (qualified && slug !== undefined && slug !== qualified.slug) throw Error("Conflicting MCP destinations");
  const target = qualified?.slug ?? slug;
  const name = qualified?.tool ?? value;
  if (!name) throw new Error(localizedCopy.mcpCallByWithoutToolnamesNothingWorksUse);
  const suitable = (await activeServers()).filter(server =>
    (target === undefined || server.slug === target) && server.tools.some(t => t.name === name));
  if (!suitable.length)
    throw Error(localizedCopy.mcpCallByNoConnectedServerOffersSearch(`${name}`));
  if (suitable.length !== 1)
    throw Error(localizedCopy.mcpCallByAvailableSeveralServers(name,suitable.map(s => s.slug).join(", ")) +
      localizedCopy.mcpCallByServerSpecifyWhichOneMean);
  return reviewTool(suitable[0],name);
}

async function connectorFor(name:string,input:Record<string,unknown>) {
  if (name.startsWith(MCP_TOOL_PREFIX)) return resolveConnector(name);
  if (name !== "mcp_call") return;
  if (typeof input.tool !== "string" ||
      (input.server !== undefined && (typeof input.server !== "string" || !input.server)) ||
      (input.args !== undefined && (!input.args || typeof input.args !== "object" || Array.isArray(input.args))))
    throw Error("Invalid MCP call");
  return resolveConnector(input.tool,input.server);
}

// Search all permitted tools. Favorites affect order only.
export async function mcpFindTool(query: string): Promise<string> {
  const servers = (await activeServers()).filter((s) => s.enabled);


  const search = query.trim().toLowerCase();
  const hits: string[] = [];
  const words = search.split(/\s+/).filter(Boolean);
  const matches = (text: string) => !words.length || words.some(w => text.toLowerCase().includes(w));
  const isolated = process.env.LUKAS_ISOLATED_WORKSPACE === "workspace";
  const internal = isolated ? [] : LUKAS_TOOLS.filter(t => t.type === "function" && !directSshBlocked(t.function.name));
  for (const t of internal) {
    if (t.type !== "function" || !matches(t.function.name + " " + t.function.description)) continue;
    hits.push(`\n■ ${t.function.name} [intern]\n${t.function.description}\nSchema: ${JSON.stringify(t.function.parameters)}`);
  }
  let total = internal.length;

  for (const server of servers) {
    if (isolated && server.slug !== "workspace") continue;
    const favorites=new Set(server.selectedTools);
    const sorted=server.tools.slice().sort((a,b)=>Number(favorites.has(b.name))-Number(favorites.has(a.name)));
    for (const tool of sorted) {
      if (isolated && !workspaceTools.has(tool.name)) continue;
      total++;
      const text = `${tool.name} ${tool.description ?? ""}`.toLowerCase();
      if (!matches(text)) continue;
      hits.push(
        `\n■ ${MCP_TOOL_PREFIX}${server.slug}__${tool.name}  [Server: ${server.slug}]\n` +
          `  ${(tool.description ?? localizedCopy.sliceMcpFindNoDescription).slice(0, 400)}\n` +
          `  Schema: ${JSON.stringify(tool.inputSchema ?? {}).slice(0, 900)}`,
      );
    }
  }

  if (hits.length === 0) {
    return localizedCopy.mcpFindToolThereSNothingFoundAbout(`${query}`, `${total}`);
  }

  // For many hits, leave out the schemes, otherwise the answer will blow the window that the cover
  // is supposed to protect.
  const short = hits.length > 25;
  const list = short
    ? hits.map((t) => t.split("\n").slice(0, 3).join("\n")).join("")
    : hits.join("");

  return (
    localizedCopy.mcpFindToolTools(`${hits.length}`, `${total}`, `${search ? localizedCopy.subject(`${query}`) : ""}`, `${list.slice(0, 10000)}`) +
    (short
      ? localizedCopy.mcpFindToolInputSchemeSearchMoreSpecifically(`${search || "upscale"}`)
      : "") +
    localizedCopy.mcpFindToolCallingMcpCallToolArgs
  );
}

export async function mcpCallByName(
  toolName: string,
  args: Record<string, unknown>,
  slug?: string,
  conversationId?: number,
  signal?: AbortSignal,
): Promise<string> {
  const target=await resolveConnector(toolName,slug);
  return callMcpTool(target.serverId,target.tool,args,conversationId,target,signal);
}

/**
 * Apply to each tool what the policy says about it — instead of someone writing it in the
 * description and obsolete it there.
 */
export function withPolicyHint(
  tools: OpenAI.Chat.Completions.ChatCompletionTool[],
): OpenAI.Chat.Completions.ChatCompletionTool[] {
  // Recheck after merging the stable prefix with discovered tools.
  return tools.filter(t => t.type !== "function" || !directSshBlocked(t.function.name)).map((t) => {
    if (t.type !== "function") return t;
    const f = (t as any).function;
    const hint = policyHint(String(f.name));
    if (!hint) return t;
    return { ...t, function: { ...f, description: `${f.description ?? ""}${hint}` } };
  });
}

/*
 * Lukas’s full toolbox: the permanently built-in plus everything that comes via connected MCP
 * servers. LUKAS_TOOLS remains deliberately static — the consistency check against his soul. The MCP
 * tools only come here because they can change at any time without anyone touching the code.
 */
/*
 * For functional parameters, OpenAI requires an object scheme WITHOUT
 * oneOf/anyOf/allOf/enum/const/not at the top level. MCP servers don't stick to it — Higgsfield's
 * video_analysis_create has just such a variant on top, and the whole call failed with HTTP 400.
 * Worse, it took the whole train, not just this one tool. Lower-lying variants remain untouched,
 * which accepts OpenAI.
 */
function sanitizeToolSchema(schema: unknown): Record<string, unknown> {
  const empty = { type: "object", properties: {} };
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) return empty;

  const s = { ...(schema as Record<string, unknown>) };
  for (const key of ["oneOf", "anyOf", "allOf", "not", "enum", "const"]) delete s[key];

  if (s.type !== "object") return empty;
  if (!s.properties || typeof s.properties !== "object") s.properties = {};
  return s;
}

/** Initial schemas are task-scoped; discovery can add at most eight exact names.
 * MCP policy tiers are refreshed independently of schema selection.
 */
export async function allLukasTools(task?: string, discovered?: string[], opts: { stabilKey?: string; publicResearch?: boolean; interactive?: boolean } = {}): Promise<OpenAI.Chat.Completions.ChatCompletionTool[]> {
  const isolated = process.env.LUKAS_ISOLATED_WORKSPACE === "workspace";
  // Do not reintroduce tools from a previous turn or discovery for an
  // explicit, self-contained chat draft. Keep the workspace contract separate.
  if (!isolated && (inputOnlyDraft(task) || parseSmsStatusQuestion(task))) return [];
  if (!isolated && opts.publicResearch) {
    const readers = new Set(["web_search", "fetch_url", "browse_page"]);
    return withPolicyHint(LUKAS_TOOLS.filter(t => t.type === "function" && readers.has(t.function.name)));
  }
  const noSms = !isolated && omitSmsSend(task);
  const selectedValue = isolated
    ? LUKAS_TOOLS.filter(t => t.type === "function" && workspaceSchemas.has(t.function.name))
    : chooseTools(LUKAS_TOOLS, task);
  // Reuse the stable tool prefix within one conversation.
  const names = [...stableToolSet(opts.stabilKey, selectedValue.map(t => t.type === "function" ? t.function.name : "").filter(Boolean))];
  // Someone sits in front of this conversation, so a question can always become a card. In front, to keep the prefix stable.
  if (opts.interactive && names.length && !names.includes("frage_betreiber")) names.unshift("frage_betreiber");
  if (opts.interactive && names.includes("browser_do") && !names.includes("browser_uebergabe") && browserServiceConfigured()) names.push("browser_uebergabe");
  const byName = new Map(LUKAS_TOOLS.filter(t => t.type === "function").map(t => [t.function.name, t] as const));
  const selected: OpenAI.Chat.Completions.ChatCompletionTool[] = names.filter(n => !noSms || n !== "send_sms").flatMap(n => { const t = byName.get(n); return t ? [t] : []; });
  if (!discovered && selected.length === 0) return [];
  let servers: Awaited<ReturnType<typeof activeServers>> = [];
  try {
    servers = await activeServers();
    // Preserve fresh policy tiers, even when no MCP schemas enter the prompt.
    setMcpRiskTiers(servers);
  } catch (err) {
    setMcpRiskTiers([]);
    logger.warn({ err }, "MCP catalogue not available; own tools remain usable");
    // Unknown external servers remain fail-closed in riskFor().
  }
  // Keep the advertised schemas stable. Discovery still returns the exact
  // workspace parameter schemas for calls through mcp_call.
  if (isolated) return withPolicyHint([...selectedValue, ...(calendarRequest(task) ? [scheduleTool] : []),
    ...(needsObservation(task) ? [observationTool] : [])].map(t =>
    t.type === "function" && t.function.name === "mcp_call"
      ? { ...t, function: { ...t.function, ...workspaceSchema } } : t
  ));
  if (!discovered) return withPolicyHint(selected);
  const wanted = new Set(discovered.slice(0, 8));
  if (noSms) wanted.delete("send_sms");
  const extra: OpenAI.Chat.Completions.ChatCompletionTool[] = [];
  for (const server of servers) {
    if (!server.enabled) continue;
    for (const tool of server.tools) {
      const name = `${MCP_TOOL_PREFIX}${server.slug}__${tool.name}`;
      if (!wanted.has(name)) continue;
      extra.push({ type: "function", function: { name,
        description: localizedCopy.functionViaMcpServerForeignDescription(`${server.name}`, `${(tool.description ?? "").slice(0, 300)}`),
        parameters: sanitizeToolSchema(tool.inputSchema),
      } });
    }
  }
  return withPolicyHint([...LUKAS_TOOLS.filter(t => t.type === "function" && wanted.has(t.function.name)), ...extra]);
}

// Preserve the existing module API for consumers.
export { withPolicyHint as mitPolicyHinweis };

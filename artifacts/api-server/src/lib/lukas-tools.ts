// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libLukasToolsMessages as localizedCopy } from "../locales/de";
import { currentPlan } from "@workspace/lukas-core/usage/goal-budget";
import { calendarRequest } from "./workspace-safety";
import { scheduleTool } from "./workspace-calendar";
import { checkWorkspaceSubmission } from "./workspace-exports";
import { needsObservation, observationTool } from "./workspace-evidence";
import { workspaceSchema, workspaceSchemas } from "./workspace-tools";
import { localComputerTools, operation, type PersonalComputer } from "./cloud-computer";
import { isCheckFollowup } from "@workspace/lukas-core/agent/follow-up";
import { inspectWithoutSetup } from "@workspace/lukas-core/agent/skill-mcp";
import { commandAvailable, inputOnlyDraft, mayNeedWeb, selectTools as chooseTools, stableToolSet } from "./tool-selection";
import type OpenAI from "openai";
import { db } from "@workspace/db";
import { goalsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { recordEmotion } from "./emotion-engine";
import { toolEnabled, moduleFor, moduleEnabled } from "./modules";
import { profileBlocks } from "./sensitive-profile";
import { MCP_TOOL_PREFIX, activeServers, orderChannel } from "./mcp";
import { directTools, type ConnectorReview } from "./mcp-contract";
import { connectorFor, mcpFindTool } from "./connector-discovery";
import { submitOrder } from "./order-resolution";
import type { ReceiptBook, RecordEvidence } from "@workspace/lukas-core/agent/effect-receipt";
import { runSubagent, subagentOverview, createSubagent } from "./subagents";
import { singleTargetGrant, type OwnerCallGrant } from "./owner-call-grant";
import { phoneNumber } from "./phone-number";
import { errorGroups } from "./debug-log";
import { logger } from "./logger";
import { checkPolicy, setMcpRiskTiers, policyHint, markExternalContent, riskFor } from "./policy";
import { emergencyStopActive, emergencyStopNotice } from "./emergency-stop-state";
import { needsActionLedger, withActionLedger } from "./action-ledger";
import { type BrowserGuard } from "./browser-plan";
import { canCacheRead, readOnce, readWebOnce, invalidateReads } from "./read-cache";
import { omitSmsSend, parseSmsStatusQuestion } from "./sms-status-question";
import { browserServiceConfigured } from "./browser-service";
import { recordGoalWork, goalSummary, summaryLine } from "./goal-summary";
import { LUKAS_TOOLS } from "./lukas-tool-catalog";
import { directSshBlocked } from "./host-command-policy";
export { mcpFindTool, mcpCallByName } from "./connector-discovery";
export { LUKAS_TOOLS } from "./lukas-tool-catalog";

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


// An isolated workspace has one registered MCP server. The flag is set
// by the host for the lifetime of a dedicated worker, never from chat.
export type ToolContext = {
  computer?: PersonalComputer;
  computerCall?: string;
  computerCurrent?: () => Promise<boolean>;
  onFormQuestion?: (visible: boolean) => void;
  onAmbiguousTarget?: () => void;
  onHumanCheck?: (session:string) => void;
  /** What the browser checks while it works without a card of its own. */ browserGuard?: BrowserGuard; /** Only the dashboard chat: a person there allows the model. */ motionVideo?: (input: Record<string, unknown>, signal: AbortSignal) => Promise<string>; walletGrant?: import("./wallet-rpc").WalletGrant; walletVersion?: string; voice?: import("./ai/voice-approval").VoiceContext; phoneApprovalId?: number; lease?:import("./goal-lease").GoalLease; child?: import("./child-results").ChildResultSlot; workStep?: import("./work-progress").StepBinding; receiptBook?: ReceiptBook; ownerDashboard?: boolean; observeWeb?: import("./research-sources").ObserveWeb; rawUserMessage?: string; turnStartedAt?: number; conversationId?: number; progressKey?: string; signal?: AbortSignal; telefonOwnerContactId?: number; ownerCallGrant?: OwnerCallGrant };
export async function executeLukasTool(
  name: string,
  input: Record<string, unknown>,
  ctx: ToolContext = {},
): Promise<string> {
  if (process.env.LUKAS_ISOLATED_WORKSPACE === "workspace") checkWorkspaceSubmission(name, input);
  // Reserve built-in names even when their module is disabled. Other names
  // still need a registered, permitted connector and its own policy decision.
  const target = name === "mcp_call" && !input.server && typeof input.tool === "string" ? input.tool.trim() : "";
  if (ctx.computer && (localComputerTools.has(name) || localComputerTools.has(target)))
    throw Error("This turn uses the selected cloud computer only");
  if (name === "cloud_computer") {
    if (!ctx.computer || !ctx.computerCall || !ctx.ownerDashboard || !ctx.conversationId || !ctx.signal)
      throw Error("No selected computer authorization");
    // Include a server-supplied destination in the policy fingerprint, never a credential.
    input = { ...operation(input), destination: ctx.computer.target };
    if (input.kind !== "status" && isCheckFollowup(ctx.rawUserMessage ?? ""))
      throw Error("Verification only. Check the computer status.");
  }
  if (!toolEnabled(name) || (moduleFor(target) && !toolEnabled(target)))
    throw Error("Tool disabled by installation");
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
  if (name === "wallet") input = structuredClone(input);
  if (name === "browser_do") {
    // Snapshot the complete plan before any asynchronous approval or ledger work.
    input = structuredClone(input);
    if (input.publicRead === true) { delete input.vorhaben; delete input.einzelfreigabe; }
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
  // A page that is only looked at is still opened by the browser. The emergency stop stops that too.
  if (emergencyStopActive() && (name === "browser_do" || riskFor(name, input, ctx.conversationId) !== "R0")) return emergencyStopNotice(name);
  // Keep the reviewed connector input private across asynchronous policy,
  // source and ledger checks. No external reference may mutate its meaning.
  const nativeReceipt = ["email_send","send_sms","ruf_an","plane_rueckruf","storniere_rueckruf"].includes(name);
  input = structuredClone(input);
  if (ctx.ownerDashboard && isCheckFollowup(ctx.rawUserMessage??"") &&
      ["execute_command","execute_on_host","reset_sandbox","skill_install"].includes(name))
    throw Error("Verification only. Use computer_status and skill_lesen.");
  if (name==="skill_install" || name==="computer_status") {
    if (!ctx.ownerDashboard || !ctx.conversationId || ctx.conversationId<=0) throw Error("Private dashboard only");
    const tools = withPolicyHint(LUKAS_TOOLS).flatMap(t=>t.type==="function" ? [t.function.name] : []);
    if (!tools.includes("execute_command") || (name==="skill_install" && !tools.includes("skill_lesen")))
      throw Error("Tool disabled in this installation");
    if (name==="skill_install") {
      const { installation } = await import("./skill-runtime");
      if (isCheckFollowup(ctx.rawUserMessage??"") || !commandAvailable(name) || !installation(input))
        throw Error("No package request for this turn or backend.");
    }
  }
  const plan = currentPlan();
  if (plan && (name === "create_goal" || name === "schedule_goal" || (name === "update_goal" && Number(input.id) !== plan.goalId)))
    throw Error(localizedCopy.executeLukasToolPassBoundReleasedDestination);
  if(name==="ruf_an"){
    const raw=String(input.nummer??"").trim();
    let number=/^[+()\d\s./-]+$/.test(raw)?phoneNumber(raw):"";
    if(!number && raw && !/^[+()\d\s./-]+$/.test(raw)){
      const matches=await (await import("./phone-contacts")).findPhoneContacts(raw);
      if(matches.length===1)number=phoneNumber(matches[0]!.nummer);
    }
    if(!number) return JSON.stringify({status:"blocked",reason:"Specify one unambiguous telephone contact."});
    input={...input,nummer:"+"+number};
  }
  const connector = await connectorFor(name,input);
  // Resolving a registration can wait for storage. Do not create an approval
  // if the caller cancelled while we were loading the connector.
  ctx.signal?.throwIfAborted();
  const phoneApprovalId = ctx.ownerDashboard && name === "ruf_an" ? ctx.phoneApprovalId : undefined;
  const decision = await checkPolicy(name, input, ctx.conversationId, ctx.rawUserMessage, ctx.progressKey, ctx.turnStartedAt, connector, phoneApprovalId, ctx.voice, ctx.computer);
  // A session can close while the policy/database lookup is still pending.
  ctx.signal?.throwIfAborted();
  if (!decision.allow) {
    if (decision.approvalId) ctx.voice?.offer?.({id:decision.approvalId,tool:name,input:structuredClone(input)});
    return decision.message;
  }
  ctx = { ...ctx, walletGrant:decision.walletGrant, walletVersion: decision.walletVersion, browserGuard: decision.guard };
  // For the card only. The same steps stay the same action, however they were announced.
  if (name === "browser_do") { delete input.vorhaben; delete input.einzelfreigabe; }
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
  if (name !== "cloud_computer" || !["status","save"].includes(String(input.kind)))
    await markExternalContent(ctx.conversationId, name, ctx.progressKey);
  ctx.signal?.throwIfAborted();
  await ctx.lease?.check();
  if (name==="skill_lesen" && ctx.ownerDashboard && ctx.conversationId && ctx.conversationId>0) {
    const { readSkill } = await import("./skills");
    const catalog = withPolicyHint(LUKAS_TOOLS).flatMap(t=>t.type==="function" && commandAvailable(t.function.name) ? [t.function.name] : []);
    const conversation = ctx.conversationId;
    const request = ctx.rawUserMessage?.trim();
    const inspectOnly = !request || isCheckFollowup(request) || inspectWithoutSetup(request) || !!currentPlan();
    return readSkill(input.name, async skill => {
      const { describeSkill } = await import("./skill-runtime");
      return describeSkill(skill, conversation, catalog, inspectOnly, ctx.signal);
    });
  }
  // External impact: make a reservation beforehand, then complete it (see Action Book.ts).
  if (needsActionLedger(name) && !(name==="cloud_computer" && input.kind==="status")) {
    invalidateReads();
    try {
      const completed=await withActionLedger(name, input, ctx.conversationId, async (ref) => {
        ctx.signal?.throwIfAborted();
        await ctx.lease?.check();
        if (emergencyStopActive()) throw Error("Emergency stop active before dispatch");
        if (decision.authorization?.contractHash) return submitOrder(ref,orderChannel,ctx.signal,stage?.record);
        const output=await runToolImplementation(name, input, ctx, ref?.actionId,stage?.record,connector);
        if(connector && !decision.authorization && !connector.reading &&
          process.env.LUKAS_ISOLATED_WORKSPACE!=="workspace"){
          return JSON.stringify({status:"uncertain",actionId:ref.actionId,
            reason:"Only the connector response is available. Verify the effect before repeating.",untrustedResult:output.slice(0,6000)});
        }
        // A generic MCP server has no trusted proof format. Preserve the
        // operator's original action but never promote its prose to success.
        if (decision.authorization) return JSON.stringify({status:"uncertain",actionId:ref.actionId,
          reason:"No configured order evidence contract. Verify with the merchant before repeating."});
        return output;
      }, undefined, decision.authorization, ctx.workStep,{connector});
      return publish(completed);
    } finally { invalidateReads(); }
  }
  // Read sharing never bypasses authorization or crosses an effect boundary.
  const readOnly = riskFor(name, input, ctx.conversationId) === "R0";
  if (readOnly && (name === "web_search" || name === "fetch_url" || name === "browse_page") && canCacheRead(name))
    return readWebOnce(name, input, observeWeb => runToolImplementation(name, input, { ...ctx, observeWeb }), ctx.observeWeb, ctx.signal, ctx.rawUserMessage);
  if (readOnly && canCacheRead(name) && !(ctx.lease && name==="firmenwissen_lesen"))
    return readOnce(name, input, () => runToolImplementation(name, input, ctx), ctx.signal);
  if (!readOnly) invalidateReads();
  try {
    return publish(await runToolImplementation(name, input, ctx,undefined,stage?.record,connector));
  } finally { if (!readOnly) invalidateReads(); }
}

// Module code loads only after authorization, within the original action ledger.
const handlers = {
  phone: () => import("./handler-phone"),
  sms: () => import("./handler-sms"),
  mail: () => import("./handler-mail"),
  media: () => import("./handler-media"),
  browser: () => import("./handler-browser"),
  wallet: () => import("./handler-wallet"),
  sandbox: () => import("./handler-sandbox"),
  github: () => import("./handler-github"),
  trading: () => import("./handler-trading"),
  web: () => import("./handler-web"),
  analytics: () => import("./handler-analytics"),
  social: () => import("./handler-social"),
  skills: () => import("./handler-skills"),
  character: () => import("./handler-character"),
  knowledge: () => import("./handler-knowledge"),
  workspace: () => import("./handler-workspace"),
  mcp: () => import("./handler-mcp"),
  inbox: () => import("./handler-inbox"),
  development: () => import("./handler-development"),
};
async function runToolImplementation(name: string, input: Record<string, unknown>, ctx: ToolContext, actionId?: number, record?:RecordEvidence, connector?:ConnectorReview): Promise<string> {
  const group = moduleFor(name);
  if (!toolEnabled(name)) throw Error("Disabled module");
  if (group && Object.hasOwn(handlers, group)) {
    const handler = await handlers[group as keyof typeof handlers]();
    ctx.signal?.throwIfAborted();
    return handler.handle(name, input, ctx, actionId, record, connector);
  }
  switch (name) {
    case 'frage_betreiber': {
      const { askOperator } = await import('./ask-operator');
      return askOperator(input, ctx.conversationId, ctx.telefonOwnerContactId !== undefined);
    }
    case "save_memory": {
      const { publishMemory } = await import("./memory-revisions");
      const { hasRecentExternalSource } = await import("./policy");
      const saved = await publishMemory(input, await hasRecentExternalSource(ctx.conversationId,ctx.progressKey));
      return saved.replaced
        ? localizedCopy.runToolImplementationMemorySavedNoLongerApplies(String(saved.id),String(saved.replaced))
        : localizedCopy.runToolImplementationRememberingSaved(String(saved.id));
    }
    case "computer_status": {
      const {computerStatus} = await import("./skill-runtime");
      return JSON.stringify(await computerStatus(ctx.conversationId!));
    }
    case "skill_install": {
      const {setupSkill} = await import("./skill-runtime");
      return setupSkill(input,ctx.conversationId!,ctx.signal);
    }
    case "lies_ergebnis": {
      const { readResultSlice, searchResult } = await import("./ai/result-store");
      if(input.suchbegriffe!==undefined) {
        const scope=ctx.conversationId && process.env.LUKAS_ISOLATED_WORKSPACE!=="workspace"
          ? "chat/"+String(ctx.conversationId) : "";
        return searchResult(input.ref,input.suchbegriffe,input.offset,scope);
      }
      return readResultSlice(input.ref, input.offset, input.laenge);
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
          herkunft: input.auf_wunsch === true ? "betreiber" : "lukas",
        })
        .returning();
      await recordGoalWork(row.id);
      const created = localizedCopy.runToolImplementationTargetCreated(`${row.id}`, `${row.title}`);
      // Wished for in a conversation: the team begins now. His own ideas wait for the time between conversations.
      if (input.auf_wunsch !== true || !ctx.conversationId) return created;
      (await import("./goal-runs")).startGoal(row.id);
      return `${created}. ${localizedCopy.goalBegins}`;
    }
    case "schedule_goal": {
      const { createGoal } = await import("./goal-runs");
      try {
        const goal = await createGoal({ title: input.title, description: input.description, doneWhen: input.done_when, agent: input.agent, plan: input.plan ?? {}, timezone: input.timezone }, input.auf_wunsch === false ? "lukas" : "betreiber");
        await recordGoalWork(goal.id);
        const [{ scheduleHint }, { planText }] = await Promise.all([import("./work-budget"), import("./schedule-calculation")]);
        return localizedCopy.goalPlanned(`${goal.id}`, goal.title, planText(goal.plan!, goal.zeitzone)) + await scheduleHint();
      } catch (err) { return err instanceof RangeError ? localizedCopy.runToolImplementationNotCreated(`${err.message}`) : Promise.reject(err); }
    }
    case "update_goal": {
      const id = Number(input.id);
      // Only somebody in a conversation can have answered.
      if (typeof input.antwort === "string" && input.antwort.trim() && ctx.conversationId) {
        const { answerGoal, startGoal } = await import("./goal-runs");
        // One sentence can answer several questions. Whoever goes on reads all of them.
        const goal = await answerGoal(id, Array(5).fill(input.antwort));
        if (!goal) return localizedCopy.runToolImplementationTargetNotFound(`${id}`);
        startGoal(id);
        return localizedCopy.goalAnswered;
      }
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
    case "query_memory": {
      const { memoryContextFor, readOriginal } = await import("./memory-retrieval");
      const mark = async () => { await markExternalContent(ctx.conversationId,"external_memory_recall",ctx.progressKey); };
      const query = String(input.query);
      const result = await readOriginal(query, mark) ?? await memoryContextFor(query, 10, mark, undefined, true);
      return result || localizedCopy.runToolImplementationNothingFittingFoundMemory;
    }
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
    default:
      throw new Error(`Unbekanntes Tool: ${name}`);
  }
}

/**
 * Apply to each tool what the policy says about it — instead of someone writing it in the
 * description and obsolete it there.
 */
export function withPolicyHint(
  tools: OpenAI.Chat.Completions.ChatCompletionTool[],
): OpenAI.Chat.Completions.ChatCompletionTool[] {
  // Recheck after merging the stable prefix with discovered tools.
  return tools.filter(t => t.type !== "function" || (toolEnabled(t.function.name) && !directSshBlocked(t.function.name) && !profileBlocks(t.function.name))).map((t) => {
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
  const chosen = selectedValue.map(t => t.type === "function" ? t.function.name : "").filter(Boolean);
  // A question from a person can always be about something current. Without the search he could only say that he does not know.
  if (opts.interactive && !isolated && chosen.length && !chosen.includes("web_search") && mayNeedWeb(task ?? "")) chosen.push("web_search");
  // Reuse the stable tool prefix within one conversation.
  const names = [...stableToolSet(opts.stabilKey, chosen)];
  // Someone sits in front of this conversation, so a question can always become a card. In front, to keep the prefix stable.
  if (opts.interactive && names.length && !names.includes("frage_betreiber")) names.unshift("frage_betreiber");
  if (opts.interactive && names.includes("browser_do") && !names.includes("browser_uebergabe") && browserServiceConfigured()) names.push("browser_uebergabe");
  // Nobody can allow the model in background work.
  if (!opts.interactive && names.includes("motion_video")) names.splice(names.indexOf("motion_video"), 1);
  // Whoever fills in forms needs to know which sign-ins, cards and addresses there are.
  if (names.includes("browser_do") && !names.includes("wallet")) names.push("wallet");
  const byName = new Map(LUKAS_TOOLS.filter(t => t.type === "function").map(t => [t.function.name, t] as const));
  const selected: OpenAI.Chat.Completions.ChatCompletionTool[] = names.filter(n => !noSms || n !== "send_sms").flatMap(n => { const t = byName.get(n); return t ? [t] : []; });
  if (!discovered && selected.length === 0) return [];
  let servers: Awaited<ReturnType<typeof activeServers>> = [];
  try {
    servers = moduleEnabled("mcp") ? await activeServers() : [];
    // Preserve fresh policy tiers, even when no MCP schemas enter the prompt.
    setMcpRiskTiers(servers.map(server => ({ slug: server.slug, riskTier: server.riskTier, direct: directTools(server) })));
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

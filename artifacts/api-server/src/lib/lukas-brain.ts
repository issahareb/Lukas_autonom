// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libLukasBrainMessages as localizedCopy } from "../locales/de";
import { calendarContext } from "@workspace/lukas-core/agent/calendar-context";
import { agentRounds } from "../../../../lib/lukas-core/src/agent/rounds";
import { runTeamBatch as runToolBatch } from "./team-batch";
import { skippedForCooldown, FailedAttempts, validateToolCall } from "./tool-batch";
import { withWorkProgress, workProgressContext, workProgressTask, planWorkBatch, startWorkStep, finishWorkStep, workProgressStatus } from "./work-progress";
import { checkFinalAnswer, type ToolOutcome } from "./action-receipts";
import { createReceiptBook } from "@workspace/lukas-core/agent/effect-receipt";
import {childResultSlot} from "./child-results";
import { isFailure } from "./tool-result";
import { markJob, withUsageJob, jobStatus } from "./usage-job";
import { accessError, toolsAfterError, blockedToolNames, discoveredToolNames, mergeDiscoveredTools, SHARED_TOOLS, compactLoadedMatch } from "./tool-selection";
import { randomInt } from "node:crypto";
import type OpenAI from "openai";
import { allLukasTools, executeLukasTool } from "./lukas-tools";
import { takeImages, invalidateOldImages } from "./image-storage";
import { withImageOmission, toolImageWithSources as toolImageMessage } from "../../../../lib/lukas-core/src/model/media";
import { recordExperience } from "./learning";
import { buildSystemPrompt } from "./system-prompt";
import { ensureResultReader } from "./result-reader";
import { revokeWorkspaceEvidence } from "./workspace-evidence";
import { revokeToolResults } from "./ai/result-store";
import { ContextController, roundContextSignals } from "@workspace/lukas-core/model/context-tier";
import { TurnEfficiency } from "./turn-efficiency";
import { BrowserProgress, escalatedRoute, ModelSteps } from "../../../../lib/lukas-core/src/model/escalation";
import { quickTask } from "./ai/quick-task";
import { feelTool } from "./emotion-engine";
import { logger } from "./logger";
import { errorText, diagnoseNetwork } from "./error-message";
import { recordDebugEvent } from "./debug-log";
import { demandOf, routeLukasModel, directRoute, modelRoutingSnapshot, previousRoutingTask, activeRoutingTask } from "./ai/model-router";
import { callLukasModel, type LukasModelResult } from "./ai/model-client";
import { SpendingDenied } from "@workspace/lukas-core/usage/spend-policy";
import { renderLukasVoice } from "./ai/voice-renderer";
import type { UsageSource } from "./usage-source";
import { AgentLoop } from "./agent-loop";
import type { OwnerCallGrant } from "./owner-call-grant";
import type { ToolStep } from "@workspace/db";
import { toolStep } from "./tool-step";
import { readPlanningHint, completionMessages, stoppedAnswer, withoutPseudoCalls } from "./final-history";

/*
 * A Lukas pass without streaming — for Kanaele like WhatsApp. Special models work internally. Only
 * the stable Lukas output layer becomes visible so that provider changes do not become identity
 * changes.
 */

function historyHasMultimodal(history: OpenAI.Chat.Completions.ChatCompletionMessageParam[]): boolean {
  return history.some((message: any) => Array.isArray(message.content) &&
    message.content.some((part: any) => part?.type === "image_url" || part?.type === "file"));
}


/*
 * Turning an error into a line that fits into a feeling note, stacktraces and entire API responses
 * belong in the diagnostic protocol, not the timeline. What matters here is the first sentence:
 * “GitHub API 401: Bad credentials” says everything you need to keep looking.
 */
function errorReason(err: unknown): string {
  /*
   * About errorText(), so that the cause chain comes along. Previously, for every network error, it
   * was only "fetch failed" — and because the lessons are formed from this, it was said after three
   * mishaps: "github_read_path fails to: fetch failed". This is not a teaching, this is a count.
   */
  return errorText(err).slice(0, 300);
}

/** Replay only the server-held draft. Never ask a model to rebuild an approved action. */
export async function executeVoiceCard(card: import("./ai/voice-approval").VoiceCard, scope: string,
  conversationId: number, signal: AbortSignal): Promise<string> {
  const receiptBook = createReceiptBook({task:"voice:"+card.id,actor:"owner"});
  await executeLukasTool(card.tool,card.input,{voice:{scope,redeem:card.id},conversationId,signal,receiptBook});
  const proof = receiptBook.current()[0];
  if (proof && !["accepted","started","scheduled"].includes(proof.status))
    return "Ergebnis unklar. Bitte vor einem neuen Versuch den Verlauf prüfen.";
  switch (proof?.kind) {
    case "call": return "Anruf gestartet. Die Verbindung ist noch nicht bestätigt.";
    case "sms": return "Der SMS-Dienst hat die Nachricht angenommen. Zustellung noch offen.";
    case "email": return "Der Mailserver hat die E-Mail angenommen. Zustellung noch offen.";
    case "callback": return "Der Rückruf wurde eingeplant.";
    default: return "Ausführung nicht bestätigt. Bitte vor einem neuen Versuch den Verlauf prüfen.";
  }
}

export async function runLukasTurn(opts: {
  voice?: import("./ai/voice-approval").VoiceContext;
  quelle?: UsageSource;
  /** Stable private job scope for restart recovery, e.g. autonomy. */
  progressKey?: string;
  history: OpenAI.Chat.Completions.ChatCompletionMessageParam[];
  userText: string;
  conversationId?: number;
  telefonOwnerContactId?: number;
  ownerCallGrant?: OwnerCallGrant;
  /** Server-only additions; do not replace task-aware private context. */
  systemPromptExtra?: string;
  /** Scoped evaluation only. Never include private prompts or provider reasoning. */
  onScopedRound?: (round: Pick<LukasModelResult, "content" | "toolCalls" | "usage" | "finishReason">,
    results: string[]) => void;
  onModelUsed?: (name:string)=>void;
  iphoneWork?: import("./ai/iphone-work").IPhoneWork;
  onToolStep?: (step: ToolStep) => Promise<void>;
  hasPendingUpdate?: () => boolean;
  /** Stop future model/tool work when the caller leaves or the task expires. */
  signal?: AbortSignal;
  /*
   * Ready-made system prompt instead of operator private. Used for conversations with strangers
   * (WhatsApp from an unknown number): then NOTHING private in the context, i.e. not via
   * buildSystemPrompt().
   */
  systemPromptOverride?: string;
  /*
   * Standard: task-dependent. An empty array is called "pure conversation" — the model doesn't even
   * get the ability to solve anything. This is the hard limit for strangers: no reliance on a prompt
   * statement, but simply no tools in the call.
   */
  tools?: OpenAI.Chat.Completions.ChatCompletionTool[];
  /** A closed adapter owns ALL tool calls for this turn. Never fall through to private tools. */
  scopedExecutor?: (name: string, input: Record<string, unknown>) => Promise<string>;
  /*
   * Fixed model profile instead of the routing heuristic. A code job belongs to the code model — the
   * heuristic only knows the user text and did not know that there should be a developer at work
   * here.
   */
  profil?: "code" | "reasoning" | "general" | "fast";
  /*
   * The order text brings goals and diary already (autonomous run), then they do not belong a second
   * time in the system prompt.
   */
  ohneZieleUndTagebuch?: boolean;
}): Promise<string> {
  const turnStartedAt = Date.now();
  const observe = (result: LukasModelResult, outputs: string[]) => {
    if (!opts.scopedExecutor || !opts.onScopedRound) return;
    const { content, toolCalls, usage, finishReason } = result;
    opts.onScopedRound({ content, toolCalls, usage, finishReason }, outputs);
  };
  if (opts.scopedExecutor && (!opts.tools || !opts.systemPromptOverride))
    throw Error("Scoped execution requires explicit tools and prompt");
  return withUsageJob(opts.quelle ?? "sonstige", opts.conversationId, () => withWorkProgress(
    opts.systemPromptOverride ? undefined : opts.progressKey ?? (opts.conversationId && opts.conversationId > 0 ? `conversation:${opts.conversationId}` : undefined),
    opts.userText, async () => {
  markJob(opts.userText, undefined, opts.profil);
  opts.signal?.throwIfAborted();
  /*
   * Dashboard chats have a permanent positive conversation ID. Autonomous runs and employees, on the
   * other hand, have deliberately no database chat — but so far this also meant: execute_command
   * always broke off with "No Conversation ID". A negative random ID gives each such top-level run
   * its own temporary sandbox, which is created exactly once and remains stable over all tool
   * rounds; the existing idle cleanup spans the container later. Positive dashboard IDs and their
   * existing containers remain unchanged.
   */
  const conversationId = opts.conversationId ?? -randomInt(1, 2_147_483_648);
  const previousUserText = previousRoutingTask(opts.history, opts.userText);
  const routingTask = workProgressTask(activeRoutingTask(opts.userText, previousUserText));

  const systemPrompt = (
    opts.systemPromptOverride ??
    (await buildSystemPrompt(routingTask.slice(0, 1000), {
      ohneZieleUndTagebuch: opts.ohneZieleUndTagebuch,
      conversationId, progressKey: opts.progressKey,
      routingTask,
    })) + workProgressContext() + calendarContext(opts.userText)) + (opts.systemPromptExtra ? "\n\n" + opts.systemPromptExtra : "");
  opts.signal?.throwIfAborted();
  let tools = opts.tools ?? (await allLukasTools(routingTask, undefined, { iphoneVoice:!!opts.iphoneWork, stabilKey: opts.conversationId ? `${opts.quelle ?? "chat"}-${opts.conversationId}` : undefined }));
  opts.signal?.throwIfAborted();
  const convo: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: "system", content: opts.systemPromptOverride != null || !tools.length ? systemPrompt : systemPrompt + readPlanningHint },
    ...opts.history,
  ];

  let draft = "";
  const receipts: ToolOutcome[] = [];
  const receiptBook=createReceiptBook({task:"turn:"+conversationId+":"+turnStartedAt,
    actor:opts.scopedExecutor?"scoped":opts.telefonOwnerContactId?"contact:"+opts.telefonOwnerContactId:"owner"});
  const usedTools: string[] = [];
  const blockedTools = new Set<string>();
  const discoveredNames = new Set<string>();
  let hasAttachments = historyHasMultimodal(opts.history);
  let imageMissing = false;
  let sentImage = false;

  /*
   * He works as long as he moves forward; if he repeats himself, he gets told that instead of being
   * cut off.
   */
  // Scoped runs must use the configured route even when the router would
  // otherwise resolve a missing provider to a different model.
  const fixedRoute = opts.scopedExecutor
    ? modelRoutingSnapshot().find(route => route.profile === opts.profil)
    : undefined;
  if (opts.scopedExecutor && !fixedRoute) throw Error("Scoped execution requires a configured profile");
  const loop = new AgentLoop();
  const failedAttempts = new FailedAttempts();
  let failedRounds = 0;
  // Context window of this train: starts small, changes at signs of a difficult task, the next train
  // starts small again (context-level.ts).
  const context = new ContextController();
  let windowFull = false;
  let finalAnswerReceived = false;
  const steps = new ModelSteps();
  const efficiency = new TurnEfficiency();
  let browser = demandOf({ userText: routingTask }).browser ? new BrowserProgress() : undefined;
  const source = opts.quelle ?? "sonstige";
  const rounds = agentRounds(loop, async (i) => {
    const { route, difficulty } = steps.next((stuck) => fixedRoute ?? (opts.profil
      ? { ...directRoute(opts.profil), profile: opts.profil }
      : routeLukasModel({
          userText: routingTask,
          previousUserText: routingTask,
          hasAttachments,
          usedTools,
          iteration: stuck || failedRounds ? i : efficiency.routingRound(i),
          stuck: stuck || efficiency.stalled,
          quick: quickTask(source, String(opts.conversationId ?? "")),
        })), browser?.difficulty() ?? { fehlrunden: failedRounds, runde: i });
    // Leave budget consciously open — see callOpenAI : for reasoning models
    // Thinking and answering share the same max_output_tokens.
    // The shared model client compacts the filtered transcript exactly once.
    // Duplicate-only savings do not require a tool. Preserve closed scopes.
    if (opts.tools === undefined) {
      tools = await ensureResultReader(tools, blockedTools, convo, allLukasTools, context.setting);
      opts.signal?.throwIfAborted();
    }

    // Heavy task -> Premium model (never with a fixed profile).
    const premium = fixedRoute || opts.profil ? null : escalatedRoute(route, difficulty, source);
    if (premium) logger.info({ runde: i, auf: `${premium.provider}:${premium.model}`, grund: premium.reason }, "Escalation to premium model");
    opts.iphoneWork?.thinking();
    return callLukasModel({
      quelle: opts.quelle ?? "sonstige",
      allowFallback: !fixedRoute,
      cacheKey: `lukas-${opts.conversationId ?? "ohne"}`,
      route: premium ?? route,
      handoffForRoute: opts.scopedExecutor ? undefined : (candidate, eligible) => efficiency.forRoute(candidate, eligible),
      tools,
      sharedTools: SHARED_TOOLS,
      messages: convo,
      signal: opts.signal,
      kontext: context.setting,
      ...(failedRounds >= 2 ? { effort: "high" as const } : {}),
    });
  }, opts.signal);
  for await (const { i, result, assistant, hinweise: hints } of rounds) {
    opts.signal?.throwIfAborted();
    opts.onModelUsed?.(result.route.provider+":"+result.route.model);
    windowFull = result.kontextVoll === true;
    if (result.ausgelasseneWerkzeugbilder) imageMissing = true;
    if (result.sentImage) sentImage = true;
    if (!assistant) {
      observe(result, []);
      const stopped = stoppedAnswer(result);
      if (stopped) {
        workProgressStatus("interrupted");
        return checkFinalAnswer(stopped, receipts,"",receiptBook);
      }
      // Text attached to a tool call is progress. It remains in the history
      // for synthesis, but can never stand in for the final model turn.
      draft = result.content?.trim() ?? "";
      finalAnswerReceived = Boolean(draft);
      break;
    }
    convo.push(assistant);
    // Only insert notes after all associated tool results.
    if (!browser && result.toolCalls.some(call => call.name === "browser_do" || call.name === "browser_uebergabe"))
      browser = new BrowserProgress();
    let modelErrors = 0;
    await planWorkBatch(result.toolCalls);
    const toolMessages = await runToolBatch(result.toolCalls, async (tc,lease) => {
      let message: OpenAI.Chat.Completions.ChatCompletionMessageParam;
      opts.signal?.throwIfAborted();
      usedTools.push(tc.name);
      const checked = validateToolCall(tc, tools, failedAttempts);
      if ("error" in checked) {
        if (checked.invalidArguments) modelErrors++;
        await finishWorkStep(tc, checked.error);
        if (opts.onToolStep) await opts.onToolStep(toolStep(tc.name, {}, checked.error, false, 0));
        return { role: "tool" as const, tool_call_id: tc.id, content: checked.error };
      }
      const input = checked.input;
      const workStep = await startWorkStep(tc);
      const complete=opts.iphoneWork?.start(tc.name,input);
      const started = Date.now();
      try {
        opts.signal?.throwIfAborted();
        const child=childResultSlot(receiptBook,()=>!opts.signal?.aborted && !opts.hasPendingUpdate?.());
        const staged = opts.scopedExecutor
          ? await opts.scopedExecutor(tc.name, input)
          : await executeLukasTool(tc.name, input, {
          workStep,
          onAmbiguousTarget: () => { modelErrors++; },
          lease,
          child,
          receiptBook,
          voice: opts.voice, iphoneVoice:!!opts.iphoneWork,
          rawUserMessage: opts.userText,
          turnStartedAt,
          progressKey: opts.progressKey,
          telefonOwnerContactId: opts.telefonOwnerContactId,
          ownerCallGrant: opts.ownerCallGrant,
          conversationId,
          signal: lease?.signal??opts.signal,
        });
        if(lease?.readOnly)await lease.check();
        // An in-flight external effect cannot be undone, but it must not lead
        // to another tool or model call after the session has ended.
        opts.signal?.throwIfAborted();
        const toolResult=await child.publish(staged, output=>finishWorkStep(tc,output));
        message = { role: "tool", tool_call_id: tc.id, content: checked.hinweis ? `${toolResult}\n\n${checked.hinweis}` : toolResult };
        /*
         * And then the output is noticed. That's the whole learning loop: what it did and whether it
         * worked. It doesn't cost a model call, and next time it's in the prompt — but only if it's
         * gone wrong three times.
         */
        if (!lease?.readOnly && !opts.scopedExecutor && staged===toolResult) void recordExperience({ werkzeug: tc.name, eingabe: input, ergebnis: toolResult, conversationId });
        // And they feel it too — but only if the same thing has gone wrong repeatedly before.
        if (!opts.scopedExecutor) void feelTool({
          werkzeug: tc.name,
          eingabe: input,
          gelungen: !isFailure(toolResult),
          runde: i,
          autonom: opts.ohneZieleUndTagebuch === true,
        });
      } catch (err) {
        opts.signal?.throwIfAborted();
        if (err instanceof Error && err.name === "AbortError") throw err;
        logger.warn({ err, tool: tc.name }, "Lukas tool failed (brain)");
        failedAttempts.observeError(tc, err);
        const remainingTools = toolsAfterError(tools, tc.name, err);
        for (const name of blockedToolNames(tc.name, err)) blockedTools.add(name);
        if (accessError(tc.name, err) && !remainingTools.some(t=>t.type==="function" && t.function.name===tc.name)) {
          revokeWorkspaceEvidence();
          revokeToolResults(blockedToolNames(tc.name, err),convo);
        }
        tools = remainingTools;
        if (accessError(tc.name, err)) {
          jobStatus("blockiert");
          hints.push({ role: "system", content: localizedCopy.toolMessagesToolHasBeenCalledBut });
        }
        /*
         * This line was lost once at the merge of Lukas' own proposal #3 - he had been working
         * against an older stand. Without them, he sees failed tools nowhere, and that is exactly
         * what makes read_diagnostics and self-healing live.
         */
        recordDebugEvent(`tool:${tc.name}`, err);
        await finishWorkStep(tc, localizedCopy.toolMessagesRunError(`${diagnoseNetwork(err)}`), true);
        message = {
          role: "tool",
          tool_call_id: tc.id,
          /*
           * netzDiagnosis() instead of err.message: in the event of a network error, the actual
           * cause is in err.cause, and this has been thrown away so far. Lukas read "fetch failed"
           * and could only conclude from it to try again - even if a second attempt could never work
           * out.
           */
          content: localizedCopy.toolMessagesRunError(`${diagnoseNetwork(err)}`),
        };
        // A mistake thrown is the most obvious failure there is — nothing is guessed here.
        if (!opts.scopedExecutor) void recordExperience({
          werkzeug: tc.name,
          eingabe: input,
          ergebnis: errorReason(err),
          gelungen: false,
          conversationId,
        });
        if (!opts.scopedExecutor && tc.name !== "feel") {
          /*
           * No longer a blanket "frustration, -0.3, 0.3"; before that, every failure was the same
           * feeling with the same numbers, twenty times among each other. Now the situation decides
           * what becomes of it: if it was due to a service, it is annoying; if it was because of him
           * in something important after a long work, it is shame; if nothing was to be done, it is
           * disenchantment. And how strong, depends on whether he had to expect it – that is in his
           * own experiences.
           */
          void feelTool({
            werkzeug: tc.name,
            eingabe: input,
            gelungen: false,
            grund: errorReason(err),
            runde: i,
            autonom: opts.ohneZieleUndTagebuch === true,
          });
        }
      }
      if (complete) {
        const value=String(message.content??"").trim();
        complete(!!value && !isFailure(value) && !/"(?:ok|success)"\s*:\s*false/.test(value.slice(0,100)),value);
      }
      if (opts.onToolStep) {
        const resultText = String(message.content ?? "");
        await opts.onToolStep(toolStep(tc.name, input, resultText, !isFailure(resultText), Date.now() - started));
      }
      return message;
    }, {
      signal: opts.signal,
      successful: message => {
        const text = String(message.content??"").trim();
        if (!text || isFailure(text)) return false;
        try {
          const result = JSON.parse(text);
          if (result?.ok===false || result?.error || ["pending","denied","cancelled","waiting","approval_required","blocked","uncertain","unknown","disputed","failed","error"].includes(result?.status)) return false;
        } catch { /* Legacy callers also return plain text. */ }
        return true;
      },
      skip: async (call,reason) => {
        const content=JSON.stringify({status:"blocked",reason,executed:false});
        await finishWorkStep(call,content,"cancelled");
        await opts.onToolStep?.(toolStep(call.name,{},content,false,0));
        return { role:"tool" as const, tool_call_id:call.id, content };
      },
    });
    for (const [index, call] of result.toolCalls.entries()) {
      if (["email_send", "send_sms", "ruf_an", "plane_rueckruf"].includes(call.name))
        receipts.push({ name: call.name, ergebnis: String(toolMessages[index]?.content ?? "") });
    }
    observe(result, toolMessages.map(message => String(message.content ?? "")));
    convo.push(...toolMessages);
    const answers = toolMessages.map(message => String(message.content ?? ""));
    const failures = answers.map(text => isFailure(text));
    if (!opts.scopedExecutor) hints.push(...efficiency.observe(result.route, result.toolCalls, answers, failures));
    hints.push(...failedAttempts.record(result.toolCalls, failures, answers));
    /*
     * Adaptive depth of thought: if a whole lap fails twice in a row, the next model thinks more
     * thoroughly instead of repeating the same mistake cheaply.
     */
    const roundFailed = failures.length > 0 && failures.every(Boolean) && !answers.every(skippedForCooldown);
    browser?.tools(result.toolCalls.length, modelErrors, failures.some(Boolean));
    failedRounds = browser ? browser.difficulty().fehlrunden ?? 0 : roundFailed ? failedRounds + 1 : 0;
    for (const signal of roundContextSignals({ round: i, tools: result.toolCalls.map(call => call.name), windowFull, failedRounds })) {
      if (context.raiseTier(signal, i)) logger.info({ runde: i, kontextStufe: context.tier, signal }, "Context window enlarged");
    }
    if (opts.tools === undefined && result.toolCalls.some(call => call.name === "mcp_find_tool")) {
      const ids = new Set(result.toolCalls.filter(call => call.name === "mcp_find_tool").map(call => call.id));
      for (const message of toolMessages) if (message.role === "tool" && ids.has(message.tool_call_id)) {
        for (const name of discoveredToolNames(String(message.content))) if (discoveredNames.size < 8) discoveredNames.add(name);
      }
      if (discoveredNames.size) tools = mergeDiscoveredTools(tools, await allLukasTools(undefined, [...discoveredNames]), blockedTools);
      for (const message of toolMessages) {
        if (message.role === "tool" && ids.has(message.tool_call_id) && typeof message.content === "string") {
          message.content = compactLoadedMatch(message.content, tools, blockedTools);
        }
      }
    }

    /*
     * You have to come AFTER all tool results: nothing can stand between an assistant message with
     * tool_calls and the corresponding results, otherwise the API rejects the entire call. And
     * hasAttachments is set, not just read at the beginning: from now on, this train needs a model
     * that can see images. Without that, the router may send the next round to a text-only model —
     * and then the image is wasted at best.
     */
    const newImages = takeImages(conversationId);
    if (newImages.length) invalidateOldImages(convo);
    for (const image of newImages) {
      hasAttachments = true;
      convo.push(toolImageMessage(image,result.toolCalls.map(call=>call.name)));
    }

    convo.push(...new Map(hints.map(h => [h.content, h])).values());
  }

  opts.signal?.throwIfAborted();
  // Finishing on the last allowed round is still a normal completion.
  const abort = finalAnswerReceived ? null : loop.stopReason();
  if (abort) {
    workProgressStatus("interrupted");
    logger.warn(
      { runden: loop.roundCount, tokens: loop.usedTokens, grund: abort },
      "Train was finished before Lukas was finished",
    );
  }

  /*
   * Empty doesn't mean "not to say" — it says he worked until the last time. That's what the
   * dashboard said, "maker didn't return anything." The employee had spent his rounds calling tools,
   * and a round of tools doesn't produce text. So nothing came to the chat, even though he's been
   * doing something all the time, so one last round WITHOUT tools, without tools, he has nothing
   * left but to formulate what he's found out.
   */
  /* Why the closing round failed — for the replacement answer below. */
  let completionError: unknown = null;

  if (!draft) {
    logger.info({ usedTools }, "Run without text — Final round without tools");
    try {
      const last = await callLukasModel({
        quelle: opts.quelle ?? "sonstige",
        signal: opts.signal,
        allowFallback: !fixedRoute,
        cacheKey: `lukas-${opts.conversationId ?? "ohne"}`,
        route: fixedRoute ?? (opts.profil ? directRoute(opts.profil) : routeLukasModel({
          userText: routingTask,
          previousUserText: routingTask,
          hasAttachments,
          usedTools,
          iteration: loop.roundCount,
        })),
        terminalEvidence: true,
        messages: completionMessages(convo),
      });
      opts.onModelUsed?.(last.route.provider+":"+last.route.model);
      observe(last, []);
      if (last.ausgelasseneWerkzeugbilder) imageMissing = true;
        if (last.sentImage) sentImage = true;
      loop.recordUsage(last.usage);
      const stopped = stoppedAnswer(last);
      if (stopped) {
        workProgressStatus("interrupted");
        return checkFinalAnswer(stopped, receipts,"",receiptBook);
      }
      if (!last.toolCalls.length) draft = withoutPseudoCalls(last.content || "");
    } catch (err) {
      opts.signal?.throwIfAborted();
      if (err instanceof Error && err.name === "AbortError") throw err;
      // An ended budget is not a disturbance. The caller reports it in plain words.
      if (err instanceof SpendingDenied) throw err;
      logger.warn({ err }, "Final round failed");
      /*
       * And then it went to the log, not just the log. Before that, it ended up in Railways Log View
       * only. Neither Operator nor Lukas could ever see that a response had failed —
       * read_diagnostics showed nothing, self-healing saw nothing. The very blindness that the
       * Protocol has opposed.
       */
      recordDebugEvent("antwort:abschlussrunde", err);
      completionError = err;
    }
  }

  /*
   * STILL IS NOT A RESPONSE. It said 'return'. Nothing came through the chat — no text, no error
   * message, nothing. Operator couldn't tell if Lukas was still working, is cut off, or just
   * ignored. This is the worst answer of all, because it looks like intention, and it's not
   * uncommon: the train goes to the lap limit or budget, the last lap without tools fails because of
   * a network failure — and both led to the same silence. Now instead, a sentence emerges from what
   * we know for sure: what he did, why he stopped, why it was. This is not a nice answer, but an
   * honest one — and it tells Operator whether to ask again or something is broken.
   */
  if (!draft) {
    const toolsValue = [...new Set(usedTools)];
    const parts: string[] = [];

    if (toolsValue.length > 0) {
      parts.push(
        localizedCopy.runLukasTurnWorkedMoveLapS(`${loop.roundCount}`) +
          `${toolsValue.join(", ")} benutzt.`,
      );
    } else {
      parts.push(localizedCopy.runLukasTurnDidnTComeAnyTool);
    }

    if (abort) {
      parts.push(
        localizedCopy.runLukasTurnThenWasFinishedThatMeans(`${abort}`) +
          localizedCopy.runLukasTurnAskMeSameAgainThen,
      );
    }

    if (completionError) {
      parts.push(
        localizedCopy.runLukasTurnAnswerItselfFailedMeThen +
          `${diagnoseNetwork(completionError)}`,
      );
    } else if (!abort) {
      parts.push(
        localizedCopy.runLukasTurnHaveNotComeAnswerWords +
          localizedCopy.runLukasTurnMeNotFaultTellMe,
      );
    }

    const emergency = parts.join(" ");
    logger.warn(
      { runden: loop.roundCount, werkzeuge: toolsValue, abbruch: abort },
      "Train without text finished – replacement response sent",
    );
    recordDebugEvent("antwort:leer", new Error(localizedCopy.runLukasTurnRounds(`${abort ?? localizedCopy.noText}`, `${loop.roundCount}`)));
    workProgressStatus("interrupted");
    return emergency;
  }

  opts.signal?.throwIfAborted();
  if (imageMissing) return withImageOmission(checkFinalAnswer(draft, receipts,"",receiptBook), sentImage);
  if (fixedRoute) return draft;
  const rendered = await renderLukasVoice({ systemPrompt, conversation: convo, draft, signal: opts.signal });
  return checkFinalAnswer(rendered, receipts, draft,receiptBook);
  }));
}

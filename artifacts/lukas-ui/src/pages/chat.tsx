// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { modelCommand } from "@/lib/studio-command";
import { PrivateImport } from "@/components/private-studio";
import { usePlanRouting } from "@/components/plan-routing";
import { apiMessage } from "@/lib/api-message";
import { activeLanguage, useLanguage } from "@/lib/i18n";
import { chatTime, relativeDay } from "@/lib/chat-time";
import { useReportOpenChat } from "@/lib/chat-bridge";
import { useConversations } from "@/components/conversation-list";
import { ChatsButton } from "@/components/chats-panel";
import { useCommandList } from "@/components/command-list";
import { StartComposer } from "@/components/start-composer";
import { PromptSuggestions } from "@/components/prompt-suggestions";
import { Fragment, useState, useRef, useEffect, useCallback, useLayoutEffect } from "react";
import {
  useCreateAnthropicConversation,
  useGetAnthropicConversation,
  getListAnthropicConversationsQueryKey,
  getGetAnthropicConversationQueryKey,
  useSeeAnthropicConversation,
  type AnthropicConversationWithMessages,
  type ReplyCorrection,
  useGetAgents,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowDownToLine, ArrowUp, Loader2,
  ArrowDown, Square, SquarePen,
} from "lucide-react";
import { useIsMobile } from "@/hooks/use-mobile";
import { takeCompleteLines, parseSseData } from "@/lib/sse";
import { waitStep, PATIENCE_MS } from "@/lib/patience";
import { type ToolStep } from "@/components/tool-steps";
import { SourceReview } from "@/components/source-review";
import { isSourceCard } from "@workspace/lukas-core/agent/source-card";
import { WorkHistory, historyFromSteps, withNote, withPhase, withThought, type HistoryEntry, type RunningTool } from "@/components/work-history";
import { ChatActionReviews } from "@/components/chat-action-reviews";
import { ChatApproval, type Approval, type ApprovalAction } from "@/components/approval-card";
import { approvalPreview, approvalTarget } from "@/lib/approval-preview";
import { labelForAgent } from "@/components/tool-steps";
import { MessageMenu, passTo } from "@/components/message-menu";
import { ModelMenu, PlusMenu, useChatChoice, type UsedModel } from "@/components/chat-options";
import { updatePending } from "@/hooks/use-pending";
import { MediaExport, mediaSelection } from "@/components/media-export";
import { ChatContent } from "@/components/chat-content";
import { FlowingContent, type FlowHandle } from "@/components/flowing-content";
import { LukasPeek } from "@/components/lukas-peek";
import { useReaction } from "@/hooks/use-reaction";
import { Bubble, OwnText } from "@/components/chat-message";
import { VoiceButton, VoiceStatus } from "@/components/chat-voice";
import { useVoiceSession } from "@/hooks/use-voice-session";
import { useAppNavigation } from "@/components/app-navigation";
import { api, apiIfChanged } from "@/lib/lukas-api";
import { useReportLukasState } from "@/lib/lukas-state";
import { expressionFromSteps, type Expression } from "@/lib/expression";
import "./chat.css";
import { BrowserCard } from "@/components/browser-card";
import { LearnedNote, learnedFrom } from "@/components/learned-note";
import { NewAccountCard } from "@/components/new-account-card";
import { newAccountFromSteps } from "@/lib/wallet";
import { browserSession, handoverFromSteps, lastSession } from "@/lib/browser-view";
import { clarificationFromSteps, ClarificationCard } from "@/components/clarification";
import { MotionFilm, filmOrigin } from "@/components/motion-film";
import { DraftFiles, MessageFiles, fileKind, isFilesOnly, type ChatFile } from "@/components/chat-files";
import { FrontierCard, frontierQuestion, type FrontierQuestion } from "@/components/frontier-card";
import { NoticeQuote } from "@/components/notice-question";
import { followUp } from "@workspace/lukas-core/agent/follow-up";
import { WaitingMessages } from "@/components/waiting-messages";
import { dropWaiting, holdWaiting, markWaiting, sendWaiting, takeBack, useWaiting, wait, waitingFor, type Waiting } from "@/lib/message-queue";
import { planPreference } from "@/lib/plan-session";
import { clearHandoff, lastChat, queueChat, readAbout, readDraft, readHandoff, readHomeDraft, queueFiles, rememberChat, saveAbout, saveDraft, saveHandoff, saveHomeDraft, takeFiles, type ChatHandoff, type NoticeLink } from "@/lib/chat-draft";

const NO_MESSAGES: never[] = [];
const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

type Attachment = ChatFile & { id: number; messageId: number | null; mimeType: string; url: string; origin?: unknown };

// Speak only about observed events. Never copy a tool payload or a model thought into the update.
function progressMessage(steps: ToolStep[], current: string | undefined, de: boolean) {
  const searches = steps.filter(s => s.tool === "web_search" && s.ok).length;
  const last = steps.at(-1);
  const completed = last && !last.ok ? (de ? "Der letzte Schritt ist fehlgeschlagen." : "The last step failed.")
    : last?.tool === "telefon_kontakte" ? (de ? "Ich habe die Kontakte geprüft." : "I checked the contacts.")
    : searches && (last?.tool === "web_search" || current === "web_search")
      ? (de ? (searches === 1 ? "Die erste Websuche ist abgeschlossen." : `${searches} Websuchen sind abgeschlossen.`)
        : (searches === 1 ? "The first search is complete." : `${searches} searches are complete.`))
    : steps.length ? (de ? (steps.length === 1 ? "Der erste Schritt ist abgeschlossen." : `${steps.length} Schritte sind abgeschlossen.`)
      : (steps.length === 1 ? "The first step is complete." : `${steps.length} steps are complete.`)) : "";
  const activity = current === "web_search" ? (de ? "Ich suche im Netz." : "I’m searching the web.")
    : current === "telefon_kontakte" ? (de ? "Ich prüfe die Kontakte." : "I’m checking contacts.")
    : current === "telefon_status" ? (de ? "Ich prüfe den Anrufstatus." : "I’m checking the call status.")
    : current === "ruf_an" ? (de ? "Ich bereite den Anruf vor." : "I’m preparing the call.")
    : current === "fetch_url" || current === "browse_page" ? (de ? "Ich prüfe die Webseite." : "I’m checking the website.")
    : current === "motion_video" ? (de ? "Ich produziere das Video." : "I’m making the video.")
    : current ? (de ? "Ich warte auf das Ergebnis." : "I’m waiting for the result.") : "";
  return [completed, activity].filter(Boolean).join(" ");
}

export default function Chat() {
  const { t, locale } = useLanguage();
  const qc = useQueryClient();
  const openChats = useAppNavigation();
  const voice = useVoiceSession();
  const voiceRunning = voice.aktiv || voice.status === "verbindet";
  const autoVoice = new URLSearchParams(window.location.search).get("voice") === "auto";
  useEffect(() => { if (autoVoice) void voice.starten(); }, [autoVoice, voice.starten]);
  const { reaction, react, calm } = useReaction();
  const [faceOverride, setFaceOverride] = useState<{ id: number; expression: Expression } | null>(null);
  const [activeId, setActiveId] = useState<number | null>(() => readHandoff() ? null : lastChat());
  const [input, setInput] = useState(() => readHandoff() ? "" : readDraft(lastChat()));
  /** The notice the next message asks about. */
  const [about, setAbout] = useState<NoticeLink | null>(() => readHandoff() ? null : readAbout(lastChat()));
  const [answeredQuestions, setAnsweredQuestions] = useState<Set<string>>(() => {
    try { const ids = JSON.parse(sessionStorage.getItem('lukas_answered_questions') ?? '[]'); return new Set(Array.isArray(ids) ? ids.filter(id => typeof id === 'string') : []); } catch { return new Set(); }
  });
  const [navigationError, setNavigationError] = useState<string | null>(null);
  const [handoff, setHandoff] = useState<ChatHandoff | null>(null);
  const handoffStarted = useRef(false);
  const handoffSent = useRef(false);
  const [modelLink, setModelLink] = useState<string | null>(null);
  const sendLock = useRef(false);
  /** The server has the message. From then on the reply also arrives without this page. */
  const [turnSaved, setTurnSaved] = useState(false);
  /** The first message of a conversation that does not exist yet. */
  const [first, setFirst] = useState(readHomeDraft);
  const firstField = useRef<HTMLTextAreaElement>(null);
  const [streaming, setStreaming] = useState(false);
  /** Open question about a frontier model, with the conversation it belongs to. */
  const [frontier, setFrontier] = useState<{ chat: number; frage: FrontierQuestion } | null>(null);
  useReportLukasState("chat", streaming ? "thinking" : "idle");
  const [streamContent, setStreamContent] = useState("");
  const flowing = useRef<FlowHandle>(null);
  const [wholeReply, setWholeReply] = useState(false);
  // Keep the verified reply visible between "done" and the conversation refetch.
  const [learned, setLearned] = useState<{ messageId?: number; row: ReplyCorrection } | null>(null);
  const [finishedTurn, setFinishedTurn] = useState<{
    conversation: number; userId: number; prompt: string; answer: string; files: Attachment[]; about: NoticeLink | null;
  } | null>(null);
  /** Written while he was working and already taken into this turn. */
  const [added, setAdded] = useState<{ chat: number; id: number; text: string }[]>([]);
  const [pending, setPending] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState(false);
  /** Files on their way to the server, already visible. */
  const [arriving, setArriving] = useState<ChatFile[]>([]);
  /** Files chosen on the start page, for the conversation that was opened for them. */
  const [handed, setHanded] = useState<{ chat: number; files: File[] } | null>(null);
  // The chosen files themselves show at once and stay visible without another transfer.
  const previews = useRef(new Map<number, string>());
  useEffect(() => () => { for (const url of previews.current.values()) URL.revokeObjectURL(url); previews.current.clear(); }, []);
  const withPreview = <T extends Attachment>(file: T): T => ({ ...file, preview: previews.current.get(file.id) });
  const [videoProgress, setVideoProgress] = useState("");
  const [videoMode,setVideoMode]=useState("overview");
  const [videoAt,setVideoAt]=useState("");
  const [videoRegion,setVideoRegion]=useState("center");
  const hasPendingVideo=pending.some(file=>file.kind==="video");
  const exportAction = useRef<HTMLButtonElement>(null);
  const [exportLocked, setExportLocked] = useState(false);
  const [sendNormally, setSendNormally] = useState(false);
  const media = !streaming && !uploading && !sendNormally ? mediaSelection(input, activeId, pending) : null;
  // Preserve the review settings while a direct export owns the composer.
  const hasVideo = hasPendingVideo && !media?.direct;
  useEffect(() => setSendNormally(false), [activeId, input, pending]);
  useEffect(()=>{
    if (!hasPendingVideo && !streaming) {
      setVideoMode("overview");
      setVideoAt("");
      setVideoRegion("center");
    }
  },[hasPendingVideo,streaming,activeId]);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [optimisticMsg, setOptimisticMsg] = useState<string | null>(null);
  const [sendingFiles, setSendingFiles] = useState<Attachment[]>([]);
  const [sendingAbout, setSendingAbout] = useState<NoticeLink | null>(null);
  const [streamError, setStreamError] = useState<string | null>(null);
  /** Connect away, answer still on the way — we invite to complain instead. */
  const [pendingOnLateArrival, setPendingOnLateArrival] = useState(false);
  /** Tool that's running right now — for the think-in. */
  const [liveTool, setLiveTool] = useState<RunningTool | null>(null);
  const [liveSince, setLiveSince] = useState(0);
  const [choice, setChoice] = useChatChoice();
  const agents = useGetAgents().data ?? [];
  const [usedModel, setUsedModel] = useState<UsedModel | null>(null);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  /** Allowed actions run one after another, each as soon as Lukas is done with his reply. */
  const [allowedNext, setAllowedNext] = useState<Approval[]>([]);
  /** Finished steps of this train so that you can click while watching. */
  const [browserDone, setBrowserDone] = useState<number | null>(null);
  const [liveSteps, setLiveSteps] = useState<ToolStep[]>([]);
  // Work history live: thoughts and steps in order (components/work history.tsx).
  const [liveHistory, setLiveHistory] = useState<HistoryEntry[]>([]);
  /** Files of this conversation. Null while they are not known yet. */
  const [sentAttachments, setSentAttachments] = useState<Attachment[] | null>(null);
  const [attachmentsRound, setAttachmentsRound] = useState(0);
  const attachmentsRefreshed = useRef(0);
  // The addresses expire after some hours. A page left open asks for new ones, at most once a minute.
  const refreshAttachments = useCallback(() => {
    if (Date.now() - attachmentsRefreshed.current < 60_000) return;
    attachmentsRefreshed.current = Date.now();
    setAttachmentsRound(round => round + 1);
  }, []);
  const [atBottom, setAtBottom] = useState(true);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const expectedReply = useRef<{ chat: number; user: number } | null>(null);
  const delivery = useRef(new Map<string, Promise<void>>());
  const turnKey = useRef<string | undefined>(undefined);
  const abortRef = useRef<AbortController | null>(null);

  const { data: activeConv } = useGetAnthropicConversation(activeId!, {
    query: {
      queryKey: getGetAnthropicConversationQueryKey(activeId!),
      queryFn: ({ signal }) => apiIfChanged<AnthropicConversationWithMessages>(`/anthropic/conversations/${activeId}`, signal),
      enabled: activeId !== null,
      refetchInterval: streaming ? false : 4000,
    },
  });
  const createConvo = useCreateAnthropicConversation();
  // Looking at an answer is what makes it read. A page in the background has not been looked at.
  const { all: conversations } = useConversations();
  const seeConversation = useSeeAnthropicConversation();
  const unread = !!conversations.find(c => c.id === activeId)?.unread && !streaming;
  const seen = seeConversation.mutateAsync;
  useEffect(() => {
    if (!unread || !activeId) return;
    const look = () => {
      if (document.visibilityState !== "visible") return;
      const key = getListAnthropicConversationsQueryKey();
      qc.setQueryData(key, (rows: typeof conversations | undefined) => rows?.map(row => row.id === activeId ? { ...row, unread: false } : row));
      void seen({ id: activeId }).catch(() => {});
    };
    look();
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, [unread, activeId, qc, seen]);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = "smooth") => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior });
  }, []);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (el) setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
  }, []);

  useLayoutEffect(() => {
    if (atBottom) scrollToBottom("auto");
  }, [activeConv?.messages, optimisticMsg, streaming, approvals.length, atBottom, scrollToBottom]);
  // While he works, unfolding the steps or a new thought keeps the end in view.
  useEffect(() => {
    const content = scrollRef.current?.firstElementChild;
    if (!streaming || !atBottom || !content || typeof ResizeObserver === "undefined") return;
    let frame = 0;
    // A new line glides in. Anything taller, for example a card, is shown at once.
    const glide = () => {
      cancelAnimationFrame(frame);
      const el = scrollRef.current;
      if (!el) return;
      const left = el.scrollHeight - el.clientHeight - el.scrollTop;
      if (left > 72 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return scrollToBottom("auto");
      if (left < 1) return;
      el.scrollTop += Math.max(1, left * 0.22);
      frame = requestAnimationFrame(glide);
    };
    const observer = new ResizeObserver(glide);
    observer.observe(content);
    // The room gets smaller when messages wait above the bar.
    observer.observe(scrollRef.current!);
    return () => { cancelAnimationFrame(frame); observer.disconnect(); };
  }, [streaming, atBottom, scrollToBottom]);

  useLayoutEffect(() => {
    setAtBottom(true);
    scrollToBottom("auto");
  }, [activeId, scrollToBottom]);

  useEffect(() => setSentAttachments(null), [activeId]);
  useEffect(() => {
    if (!activeId) return;
    const controller = new AbortController();
    const token = localStorage.getItem("lukas_token");
    fetch(`${BASE}/api/attachments/${activeId}`, { signal: controller.signal, headers: token ? { Authorization: `Bearer ${token}` } : {} })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: Attachment[]) => { if (!controller.signal.aborted) setSentAttachments(rows); })
      .catch(() => { if (!controller.signal.aborted) setSentAttachments(known => known ?? []); });
    return () => controller.abort();
  }, [activeId, activeConv?.messages?.length, streaming, attachmentsRound]);

  useLayoutEffect(() => {
    const el = textareaRef.current;
    // Current browsers size the field themselves (field-sizing in chat.css).
    if (!el || CSS.supports?.("field-sizing", "content")) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [input]);

  useEffect(() => () => abortRef.current?.abort(), []);

  // Requests of this conversation. They appear here as soon as a step was stopped for one.
  const approvalRequest = useRef(0);
  const loadApprovals = useCallback(async () => {
    const request = ++approvalRequest.current;
    if (!activeId) return void setApprovals([]);
    try {
      const rows = await api<Approval[]>(`/lukas/approvals?conversation=${activeId}`);
      if (request === approvalRequest.current && Array.isArray(rows)) setApprovals(rows);
    } catch { /* The last known state stays. The next interval tries again. */ }
  }, [activeId]);
  useEffect(() => {
    setApprovals([]); setAllowedNext([]);
    void loadApprovals();
    const timer = setInterval(() => { if (document.visibilityState === "visible") void loadApprovals(); }, 8000);
    return () => { approvalRequest.current++; clearInterval(timer); };
  }, [loadApprovals]);

  /*
   * After a connection loss, wait for the answer. Lukas continues working on the server side and
   * drops it. Asking every 5 seconds until it is there — at most two minutes so that it does not
   * continue forever if something is really broken.
   */
  /*
   * Ask him as long as he works. Before that, there was a fixed deadline of two minutes. That was
   * why he "doesn't answer": a train that reads a dozen files takes longer than two minutes — then
   * it said "Reload the page", even though Lukas was still in the middle of work and the answer
   * landed in the database shortly afterwards. Now the server itself tells you if the train is still
   * running (field `running'). As long as it is working, we do not give up. Only when it is finished
   * and still comes no answer, a short period of time expires - then something really is broken.
   */
  const convRef = useRef(activeConv);
  useEffect(() => {
    convRef.current = activeConv;
  }, [activeConv]);

  useEffect(() => {
    if (!pendingOnLateArrival || !activeId) return;
    const FOLLOW_UP_MS = 4000;
    let deadline = Date.now() + PATIENCE_MS;

    const poll = setInterval(() => {
      // Every "I still work" prolongs patience — see lib/patience.ts.
      const stepValue = waitStep(Date.now(), convRef.current?.laeuft ?? false, deadline);
      deadline = stepValue.frist;

      if (stepValue.aufgeben) {
        setPendingOnLateArrival(false);
        setStreamError(
          t("The connection dropped and Lukas no longer reports any work in progress. ") +
            t("Reload the page to see the reply if the task finished."),
        );
        return;
      }
      qc.invalidateQueries({ queryKey: getGetAnthropicConversationQueryKey(activeId) });
    }, FOLLOW_UP_MS);
    return () => clearInterval(poll);
  }, [pendingOnLateArrival, activeId, qc, t]);

  // After a reload the running turn may still be waiting for a click on its card.
  useEffect(() => {
    if (!pendingOnLateArrival || !activeId) return;
    const load = () => void api<{ karte: unknown }>(`/anthropic/conversations/${activeId}/frontier`)
      .then(({ karte }) => { const frage = frontierQuestion(karte); setFrontier(frage && { chat: activeId, frage }); }, () => {});
    load();
    const poll = setInterval(load, 4000);
    return () => { clearInterval(poll); setFrontier(null); };
  }, [pendingOnLateArrival, activeId]);

  /*
   * And then the tab -- look right away -- the one where he didn't answer: mobile phone puts the tab
   * to sleep, the line dies, and in the background, the browser throttles the timers. When you came
   * back, the surface waited until the next interval — or had given up long enough — and a look at
   * the reunion costs a query and saves all the raetsel guesses.
   */
  useEffect(() => {
    if (!activeId) return;
    const inspect = () => {
      if (document.visibilityState !== "visible") return;
      qc.invalidateQueries({ queryKey: getGetAnthropicConversationQueryKey(activeId) });
    };
    document.addEventListener("visibilitychange", inspect);
    window.addEventListener("focus", inspect);
    window.addEventListener("pageshow", inspect);
    window.addEventListener("online", inspect);
    return () => {
      document.removeEventListener("visibilitychange", inspect);
      window.removeEventListener("focus", inspect);
      window.removeEventListener("pageshow", inspect);
      window.removeEventListener("online", inspect);
    };
  }, [activeId, qc]);

  /*
   * And then you wait for a reload, and the wait was just in React, and if the tab was discarded or
   * the page was reloaded, it was gone — and so was the enquiry, even though the server was still
   * working, and if it reports a work in progress, we resume the waiting.
   */
  useEffect(() => {
    if (streaming || pendingOnLateArrival) return;
    if (activeConv?.laeuft) setPendingOnLateArrival(true);
  }, [activeConv?.laeuft, streaming, pendingOnLateArrival]);

  // On resume the cache can still end with the PREVIOUS reply. Wait for this turn.
  useEffect(() => {
    if (activeConv?.laeuft || activeConv?.id !== activeId) return;
    const last = activeConv?.messages?.at(-1);
    const expected = expectedReply.current;
    if (last?.role !== "assistant") return;
    if (expected?.chat === activeId && last.id <= expected.user) return;
    if (pendingOnLateArrival) setPendingOnLateArrival(false);
    if (expected?.chat === activeId) {
      expectedReply.current = null;
      // A completed database reply can outlive a frozen Safari stream. Close only the reader.
      if (streaming) abortRef.current?.abort();
    }
  }, [activeConv?.id, activeConv?.messages, activeConv?.laeuft, activeId, streaming, pendingOnLateArrival]);

  /** Nothing of the previous conversation may remain on the screen. He goes on working there, only this page stops listening. */
  const clearView = () => {
    if (streaming) abortRef.current?.abort();
    setFinishedTurn(null); setLearned(null); setAdded([]);
    setPending([]); setUploadError(null); setStreamError(null);
    setLiveSteps([]); setPendingOnLateArrival(false); setNavigationError(null);
  };
  const selectConversation = (id: number | null) => {
    saveDraft(activeId, modelCommand(input) === null ? input : "");
    const transfer = readHandoff();
    if (transfer && (transfer.conversationId === activeId || transfer.conversationId === undefined)) {
      if (transfer.conversationId === undefined) saveHomeDraft(transfer.content);
      clearHandoff(transfer.id); setHandoff(null);
    }
    clearView();
    setActiveId(id); setInput(readDraft(id)); setAbout(readAbout(id));
    if (id === null) setFirst(readHomeDraft());
  };
  useEffect(() => { rememberChat(activeId); }, [activeId]);
  // Until the server has the sent message, its text stays the stored draft.
  useEffect(() => { if (!streaming || turnSaved) saveDraft(activeId, modelCommand(input) === null ? input : ""); }, [activeId, input, streaming, turnSaved]);
  const authHeaders = (): Record<string, string> => {
    const token = localStorage.getItem("lukas_token");
    return token ? { Authorization: `Bearer ${token}` } : {};
  };

  const scoreAnswer = async (messageId: number, positive: boolean, note: string): Promise<boolean> => {
    if (!activeId) return false;
    try {
      const res = await fetch(`${BASE}/api/anthropic/conversations/${activeId}/messages/${messageId}/feedback`, {
        method: "POST",
        headers: { ...authHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ gut: positive, notiz: note }),
      });
      return res.ok;
    } catch {
      return false;
    }
  };

  const uploadChat = useRef(activeId);
  useEffect(() => { uploadChat.current = activeId; }, [activeId]);
  const handleFiles = async (files: ArrayLike<File> | null, exportFormat?: string) => {
    if (!files || files.length === 0 || !activeId || uploading || streaming) return;
    setUploading(true);
    setUploadError(null);
    const local: (string | undefined)[] = [];
    try {
      const selected = Array.from(files);
      const isVideo = (f: File) => f.type.startsWith("video/") || /\.(mp4|mov|webm|avi|mkv|m4v)$/i.test(f.name);
      const sizeError = t("Maximum 128 MiB per video or batch and 20 MiB per other file.");
      const countError = t("Select up to five files at a time.");
      if (selected.length > 5) throw new Error(countError);
      if (selected.reduce((sum, f) => sum + f.size, 0) > 128 * 1024 * 1024 ||
          selected.some(f => !isVideo(f) && f.size > 20 * 1024 * 1024)) throw new Error(sizeError);
      if (selected.filter(isVideo).length + pending.filter(f => f.kind === "video").length > 1 ||
          pending.reduce((n,f) => n + f.sizeBytes, 0) + selected.reduce((n,f) => n + f.size, 0) > 128*1024*1024)
        throw new Error(t("Send one video at a time and at most 128 MiB of attachments per message."));
      setArriving(selected.map((file, i) => {
        const kind = fileKind(file);
        local[i] = kind === "image" ? URL.createObjectURL(file) : undefined;
        return { id: `neu-${i}`, filename: file.name, sizeBytes: file.size, kind, preview: local[i] };
      }));
      const form = new FormData();
      selected.forEach((f) => form.append("files", f));
      const res = await fetch(`${BASE}/api/attachments/${activeId}`, { method: "POST", headers: authHeaders(), body: form });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        if (body?.code === "VIDEO_SELECTION") throw new Error(body.error);
        if (res.status === 413) throw new Error(sizeError);
        if (body?.code === "UPLOAD_FILES") throw new Error(countError);
        throw new Error(body?.detail || body?.error || t("Upload failed ({v1})", { v1: res.status }));
      }
      const uploaded = (await res.json()) as Attachment[];
      if(uploadChat.current !== activeId) return;
      uploaded.forEach((file, i) => {
        if (local[i]) previews.current.set(file.id, local[i]);
        local[i] = undefined;
      });
      if(exportFormat && uploaded.length===1 && uploaded[0].kind==="video")
        setInput(current => current!==input ? current : exportFormat==="review"
          ? t("Describe this video and explain what happens.")
          : exportFormat==="original" ? "Original" : exportFormat.toUpperCase());
      setPending((prev) => [...prev, ...uploaded]);
    } catch (err) {
      if(uploadChat.current === activeId) setUploadError(err instanceof Error ? apiMessage(err.message, t) : t("Upload failed"));
    } finally {
      // Whatever was not taken over belongs to a failed or abandoned transfer.
      for (const url of local) if (url) URL.revokeObjectURL(url);
      setArriving([]);
      setUploading(false);
    }
  };
  useEffect(() => {
    if (!handed || handed.chat !== activeId) return;
    setHanded(null);
    void handleFiles(handed.files);
  }, [handed, activeId]);

  const removePending = async (id: number) => {
    try {
      const response = await fetch(`${BASE}/api/attachments/file/${id}`, { method: "DELETE", headers: authHeaders() });
      if (!response.ok) throw new Error();
      setPending(prev => prev.filter(a => a.id !== id));
    } catch { setUploadError(t("Could not remove the attachment. It is still selected. Try again before sending.")); }
  };

  const handleCancel = useCallback(() => {
    /*
     * First tell the server to cut the connection. A closed socket alone is not a stop — it looks
     * just like a radio hole. Only this call really ends the work.
     */
    if (activeId) {
      holdWaiting(activeId);
      const token = localStorage.getItem("lukas_token");
      fetch(`${BASE}/api/anthropic/conversations/${activeId}/stop`, {
        method: "POST",
        headers: { ...(turnKey.current ? { "X-Lukas-Turn": turnKey.current } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      }).catch(() => {});
    }
    abortRef.current?.abort();
    abortRef.current = null;
    setVideoProgress("");
    setStreaming(false);
    setStreamContent("");
    setOptimisticMsg(null);
    setLiveTool(null);
    setLiveSteps([]);
    if (activeId) qc.invalidateQueries({ queryKey: getGetAnthropicConversationQueryKey(activeId) });
  }, [activeId, qc]);

  const handleSend = useCallback(async (provided?: string, questionId?: string, approvalId?: number, waited = false): Promise<boolean> => {
    const text = typeof provided === 'string' ? provided : input;
    if ((!text.trim() && pending.length === 0) || !activeId || streaming || uploading || sendLock.current) return false;
    // A reserved command cannot fall through to an LLM, including forwarded drafts.
    if (modelCommand(text) !== null) return false;
    const at=videoAt.trim().replace(",",".");
    if (!approvalId && hasPendingVideo && videoMode==="detail" && at &&
        (!/^\d+(?:\.\d+)?$/.test(at) || Number(at)>600)) {
      setUploadError(t("Enter a time between 0 and 600 seconds."));
      return false;
    }
    expectedReply.current = null;
    turnKey.current = globalThis.crypto?.randomUUID?.();
    sendLock.current = true;
    let confirmed = false;
    const preserveDraft = provided !== undefined && text !== input;
    const giveBack = (typed: string) => typed.trim() ? `${text}\n\n${typed}` : text;
    const msg = text.trim() || t("(File attached)");
    // An approval or the answer to a card continues the work and is no question about the notice.
    const notice = approvalId || questionId ? null : about;
    const controller = new AbortController();
    abortRef.current?.abort();
    abortRef.current = controller;

    /*
     * When you switch the app on your phone, the system often cuts the connection without the
     * reading ever ending: no error, no end, just silence, and then it said "thinks" forever, even
     * though the answer was stored long. The server sends a sign of life every 10 seconds; if it is
     * not (or if you are left after a pause), the line is terminated and waiting for the stored
     * response.
     */
    let lastData = Date.now();
    let standstill = false;
    const finishPendingLine = (limitMs: number) => {
      if (standstill || controller.signal.aborted || Date.now() - lastData < limitMs) return;
      standstill = true;
      controller.abort();
    };
    const guard = setInterval(() => finishPendingLine(30000), 5000);
    const duringReturn = () => { if (document.visibilityState === "visible") finishPendingLine(12000); };
    document.addEventListener("visibilitychange", duringReturn);
    window.addEventListener("pageshow", duringReturn);
    window.addEventListener("online", duringReturn);

    const confirmSaved = () => {
      if (confirmed) return;
      confirmed = true;
      setTurnSaved(true);
      saveDraft(activeId, preserveDraft ? input : '');
      if (notice) saveAbout(activeId, null);
      if (questionId) setAnsweredQuestions(prev => {
        const next = new Set([...prev, questionId].slice(-100));
        try { sessionStorage.setItem('lukas_answered_questions', JSON.stringify([...next])); } catch {}
        return next;
      });
      const transfer = readHandoff();
      if (transfer?.conversationId === activeId) {
        clearHandoff(transfer.id); setHandoff(null);
      }
    };

    if (!preserveDraft) setInput("");
    // Files in the message bar belong to the next message, not to an approval.
    if (!approvalId) setPending([]);
    setFinishedTurn(null);
    setLearned(null); setAdded([]);
    setOptimisticMsg(msg);
    const sent = approvalId ? [] : pending;
    setSendingAbout(notice);
    setSendingFiles(sent);
    if (approvalId === undefined && !questionId) react(text);
    setVideoProgress("");
    setTurnSaved(false);
    setStreaming(true);
    setStreamContent("");
    setWholeReply(false);
    setStreamError(null);
    setPendingOnLateArrival(false);
    setLiveTool(null);
    setLiveSteps([]);
    // Keep the entire turn in event order, even while the next paint is pending.
    let history = withPhase([], "lesen");
    let reply = "";
    let savedUserId: number | undefined, newestUserId: number | undefined;
    let verified = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cancelPaint = () => {
      clearTimeout(timer);
      timer = undefined;
    };
    const publish = () => {
      cancelPaint();
      if (controller.signal.aborted) return;
      setLiveHistory(history);
      setStreamContent(reply);
    };
    // A fixed window (not a debounce) keeps continuous streams moving.
    const schedulePaint = () => { timer ??= setTimeout(publish, 200); };
    controller.signal.addEventListener("abort", cancelPaint, { once: true });
    setLiveHistory(history);
    setLiveSince(Date.now());
    setAtBottom(true);

    try {
      const token = localStorage.getItem("lukas_token");
      const response = await fetch(`${BASE}/api/anthropic/conversations/${activeId}/messages`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(turnKey.current ? { "X-Lukas-Turn": turnKey.current } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          content: msg, attachmentIds: approvalId ? [] : pending.map(file => file.id), sprache: activeLanguage(),
          // This page can show the card that asks about a frontier model.
          frontier: true,
          // And it draws charts and calculators.
          grafiken: true,
          ...(!approvalId && hasPendingVideo ? {
            videoMode,
            ...(videoMode==="detail" ? {videoRegion,...(at ? {videoAt:Number(at)} : {})} : {}),
          } : {}),
          ...(choice.modell === "auto" ? {} : { modell: choice.modell }),
          ...(choice.denktiefe === "auto" ? {} : { denktiefe: choice.denktiefe }),
          ...(approvalId ? { freigabe: approvalId } : {}),
          ...(notice ? { meldung: notice.id } : {}),
          // Written before the last answer, so it cannot be the yes to anything in it.
          ...(waited ? { gewartet: true } : {}),
        }),
        signal: controller.signal,
      });
      if (!response.ok) {
        const detail = await response.json().catch(() => null);
        throw new Error(detail?.detail || detail?.error || t("Chat failed ({v1})", { v1: response.status }));
      }

      const reader = response.body?.getReader();
      if (!reader) throw new Error("No stream");
      controller.signal.addEventListener("abort", () => { void reader.cancel().catch(() => {}); }, { once: true });
      const decoder = new TextDecoder();

      // Why is buffered is in lib/sse.ts — it was the reason for the sporadic lack of answers.
      let puffer = "";
      let done = false;
      /*
       * Did the server's FINAL sign come along? It's different from "the stream is over." A deploy,
       * restart, or a decommissioned process ends the line SAUBER — no error, no exception, the loop
       * just runs out. Before that, nothing happened: no text, no message, no demand. The question
       * was there, and it looked like Lukas had ignored it. This is exactly the case, which the
       * operator sees as "he often does not answer" - and today especially often because every
       * deploy cuts off running trains.
       */
      let completionSeen = false;
      while (!done && !controller.signal.aborted) {
        const { value, done: streamDone } = await reader.read();
        if (controller.signal.aborted) break;
        lastData = Date.now();
        if (streamDone) done = true;
        if (value) puffer += decoder.decode(value, { stream: true });

        const { zeilen: lines, rest } = takeCompleteLines(puffer);
        puffer = rest;

        for (const lineValue of lines) {
          const parsed = parseSseData(lineValue);
          if (!parsed) continue;
          if (parsed.savedMessageId || parsed.content || parsed.delta || parsed.denken || parsed.tool || parsed.step || parsed.done) confirmSaved();
          if (typeof parsed.savedMessageId === "number") {
            const messageId = newestUserId = savedUserId = parsed.savedMessageId;
            if (sent.length) setSentAttachments(known => [...(known ?? []).filter(file => !sent.some(({ id }) => id === file.id)), ...sent.map(file => ({ ...file, messageId }))]);
            expectedReply.current = { chat: activeId, user: parsed.savedMessageId };
          }
          const joined = parsed.hinzugefuegt as { key: string; messageId: number } | undefined;
          if (joined) {
            newestUserId = joined.messageId;
            const item = waitingFor(activeId).find(({ key }) => key === joined.key);
            if (item) setAdded(list => [...list, { chat: activeId, id: joined.messageId, text: item.text }]);
            dropWaiting(activeId, joined.key);
          }
          const noted = learnedFrom(parsed.korrektur);
          if (noted) setLearned({ messageId: savedUserId, row: noted });
          // Only presentation is batched. Confirmations and tool events stay immediate.
          if (typeof parsed.videoProgress === 'string') setVideoProgress(parsed.videoProgress);
          if (parsed.runde) {
            history = withPhase(history, "denken");
            schedulePaint();
          }
          if (parsed.frontier) {
            const frage = frontierQuestion(parsed.frontier);
            if (frage) setFrontier({ chat: activeId, frage });
          }
          if (parsed.modell) setUsedModel({ modell: String(parsed.modell), denktiefe: (parsed.denktiefe as UsedModel["denktiefe"]) ?? null, bedarf: parsed.bedarf as UsedModel["bedarf"], eigenerServer: parsed.eigenerServer === true });
          if (parsed.delta) {
            if (!reply) history = withPhase(history, "schreiben");
            verified = false;
            reply += String(parsed.delta);
            schedulePaint();
          }
          if (parsed.neustart) {
            reply = "";
            if (parsed.phase === "pruefen") history = withPhase(history, "pruefen");
            publish();
          }
          if (parsed.denken) {
            history = withThought(history, String(parsed.denken));
            schedulePaint();
          }
          if (parsed.zwischen) {
            // Include even the text that has not been painted yet.
            history = withNote(history, reply.trim());
            reply = "";
            publish();
          }
          if (typeof parsed.content === "string") {
            verified = true;
            // Nothing of it was seen yet: a finished answer does not have to be typed out.
            if (!reply) setWholeReply(true);
            reply = parsed.content;
            publish();
          }
          // Tools are no longer written as "[ name]" in the text — they are their own clickable
          // steps.
          if (parsed.tool) {
            history = withPhase(history, null);
            publish();
            setLiveTool({ tool: String(parsed.tool), input: String(parsed.input ?? ""), seit: Date.now() });
          }
          if (parsed.step) {
            const step = parsed.step as ToolStep;
            if (step.ok && ["set_expression", "mcp_call"].includes(step.tool)) {
              const selected = expressionFromSteps([step]);
              try { if (JSON.parse(step.result).surface === "lukas-web-chat") { calm(); setFaceOverride({ id: activeId, expression: selected }); } } catch {}
            }
            setLiveSteps((prev) => [...prev, parsed.step as ToolStep]);
            history = [...withPhase(history, null), { art: "schritt", schritt: step }];
            publish();
            setLiveTool(null);
            // A stopped step can mean that Lukas needs a yes for it.
            if (!step.ok) void loadApprovals();
          }
          // An error is visible in the chat, not in the console.
          if (parsed.error) {
            setStreamError(apiMessage(String(parsed.error), t));
            done = true; completionSeen = true;
            if (!confirmed) {
              if (!preserveDraft) setInput(giveBack);
              setPending(pending);
            }
          }
          if (parsed.done) {
            if (savedUserId !== undefined && verified && reply) {
              setFinishedTurn({ conversation: activeId, userId: newestUserId ?? savedUserId, prompt: msg, answer: reply, files: sent, about: notice });
            }
            done = true;
            completionSeen = true;
          }
        }
      }

      /*
       * The line is over, but the server never said "finished," and then it may still be working and
       * saving the answer — or it may have died in the middle of the train. Both things look
       * identical from here, and in both cases the question is correct: if the answer comes, it is
       * reloaded; if it does not come, says the logic of patience honestly after its deadline.
       */
      if (!completionSeen && (!controller.signal.aborted || standstill)) {
        // reader.cancel() may resolve with done:true. Restore an unconfirmed
        // draft via the same error path as a rejected read, even on resume.
        if (!confirmed) throw new Error(t("Could not confirm that your message was saved. Check the conversation before resending."));
        setStreamError(null);
        setPendingOnLateArrival(true);
      } else if (reply && !controller.signal.aborted) {
        publish();
        await flowing.current?.finish();
      }
    } catch (err) {
      if (!confirmed) {
        if (!preserveDraft) setInput(giveBack);
        setPending(pending);
      }
      if (standstill) {
        // Haengende line terminated: waiting for the saved response.
        if (confirmed) { setStreamError(null); setPendingOnLateArrival(true); }
        else setStreamError(t("The connection dropped before your message was confirmed. Check the conversation before sending again."));
      } else if (controller.signal.aborted) {
        // Local stop, unmount or a recovered reply. A browser AbortError alone
        // is a transport failure and still needs the normal recovery below.
      } else {
        /*
         * The line is gone — radio gap, screen to, deploy. The server continues to work and saves
         * the response. So DO NOT show as an error and declare the work lost, but wait and reload.
         * Before that, it said "Load failed" and minutes of work looked like it had disappeared.
         */
        if (!confirmed) {
          setStreamError(err instanceof Error ? apiMessage(err.message, t) : t("Could not send. Your draft is still here. #2"));
        } else {
          setStreamError(null); setPendingOnLateArrival(true);
        }
      }
    } finally {
      cancelPaint();
      controller.signal.removeEventListener("abort", cancelPaint);
      clearInterval(guard);
      document.removeEventListener("visibilitychange", duringReturn);
      window.removeEventListener("pageshow", duringReturn);
      window.removeEventListener("online", duringReturn);
      sendLock.current = false;
      if (abortRef.current === controller) abortRef.current = null;
      setVideoProgress("");
      setFrontier(null);
      setStreaming(false);
      setStreamContent("");
      setOptimisticMsg(null);
      setSendingFiles([]);
      if (confirmed && notice) setAbout(current => current?.id === notice.id ? null : current);
      setLiveTool(null);
      // The steps now hang on the saved message — the local copy is allowed away, otherwise they
      // will wander twice there.
      setLiveSteps([]);
      setLiveHistory([]);
      qc.invalidateQueries({ queryKey: getGetAnthropicConversationQueryKey(activeId) });
      qc.invalidateQueries({ queryKey: getListAnthropicConversationsQueryKey() });
      if (uploadChat.current === activeId) void loadApprovals();
    }
    return confirmed;
  }, [input, about, activeId, streaming, uploading, qc, pending, choice, loadApprovals, react, calm, videoMode, videoAt, videoRegion, hasPendingVideo, t]);

  const decideApproval = async (approval: Approval, action: ApprovalAction): Promise<boolean> => {
    try {
      const saved = await api<Approval>(`/lukas/approvals/${approval.id}/${action}`, { method: "POST" });
      approvalRequest.current++;
      setApprovals(rows => rows.map(row => row.id === approval.id ? { ...row, ...saved } : row));
      void updatePending();
      if (action !== "deny") setAllowedNext(queue => [...queue, approval]);
      return true;
    } catch {
      void loadApprovals();
      return false;
    }
  };
  // The yes was given on the card. This only tells Lukas to carry on with exactly that action.
  useEffect(() => {
    const [next, ...rest] = allowedNext;
    if (!next || streaming || uploading || pendingOnLateArrival || sendLock.current) return;
    setAllowedNext(rest);
    const { label } = labelForAgent(next.tool, t, "request");
    void handleSend(t("Approval #{id} granted: {action}", { id: next.id, action: label }), undefined, next.id);
  }, [allowedNext, streaming, uploading, pendingOnLateArrival, handleSend, t]);
  const changeDraft = (approval: Approval) => {
    const target = approvalTarget(approvalPreview(approval.tool, approval.argumentsPreview));
    setInput(target ? t("Change the draft to {target}: ", { target }) : t("Change the draft: "));
    requestAnimationFrame(() => { const el = textareaRef.current; el?.focus(); el?.setSelectionRange(el.value.length, el.value.length); });
  };

  // Keep the handoff until the server accepts it. StrictMode may run the
  // effect twice; the ref and send lock prevent duplicate creation/submission.
  const deliver = async () => {
    const transfer = readHandoff();
    if (!transfer) return;
    try {
      const id = transfer.conversationId ?? (await createConvo.mutateAsync({ data: {
        title: transfer.notice ? t("Question: {v1}", { v1: transfer.notice.betreff.slice(0, 80) }) : `Chat ${new Date().toLocaleTimeString(locale, {hour:'2-digit',minute:'2-digit'})}` } })).id;
      const next = { ...transfer, conversationId: id };
      saveHandoff(next); saveDraft(id, transfer.content); saveAbout(id, transfer.notice ?? null);
      clearView(); handoffSent.current = false;
      setActiveId(id); setInput(transfer.content); setAbout(transfer.notice ?? null); setHandoff(next);
      const files = takeFiles();
      if (files.length) setHanded({ chat: id, files });
      qc.invalidateQueries({ queryKey: getListAnthropicConversationsQueryKey() });
      if (transfer.attempted) { setNavigationError(t("Delivery is still unconfirmed. Check the conversation first. Your draft is still here.")); setHandoff(null); }
      if (transfer.mode === 'draft' || mediaSelection(transfer.content, id, [])) { clearHandoff(transfer.id); setHandoff(null); }
    } catch { setNavigationError(t("Your request is saved. The conversation could not be opened. Please try again.")); }
  };
  useEffect(() => {
    if (handoffStarted.current) return;
    handoffStarted.current = true;
    void deliver();
  }, []);
  useEffect(() => {
    if (streaming || !handoff || handoff.mode !== 'send' || activeId !== handoff.conversationId || handoffSent.current) return;
    handoffSent.current = true;
    if (handoff.attempted) return;
    saveHandoff({ ...handoff, attempted: true });
    void handleSend(handoff.content);
  }, [handoff, activeId, handleSend, streaming]);

  const allMessages = activeConv?.messages ?? NO_MESSAGES;
  /** Lukas has a turn here, on this page's line or on another one. */
  const working = streaming || !!activeConv?.laeuft;
  // A handoff or a reply generated by the app must never start a network fetch.
  const submitComposer = () => {
    const model = modelCommand(input);
    if (model !== null) {
      if (!PrivateImport) {
        setUploadError(t("This command is unavailable. Nothing was sent."));
        return;
      }
      setModelLink(model);
      setInput("");
      return;
    }
    if (working && activeId && !uploading && !pending.length) {
      if (!input.trim()) return;
      const route = followUp(input);
      if (route === "stop") {
        setInput("");
        handleCancel();
        return;
      }
      const item = wait(activeId, input, Math.max(expectedReply.current?.user ?? 0, allMessages.at(-1)?.id ?? 0), route === "correct");
      setInput("");
      const target = streaming && turnSaved ? turnKey.current : undefined;
      if (route === "correct" && target) {
        markWaiting(activeId, item.key, "adding");
        // Preserve arrival order even if the second POST would finish first. The
        // live stream, not the HTTP 202, confirms that the correction was saved.
        const chains = delivery.current;
        const sent = (chains.get(target) ?? Promise.resolve()).then(async () => {
          if (!waitingFor(activeId).some(row => row.key === item.key && row.state === "adding")) return;
          if (turnKey.current !== target) return takeBack(activeId, item.key);
          const accepted = await fetch(`${BASE}/api/anthropic/conversations/${activeId}/add`, {
            method: "POST", headers: { ...authHeaders(), "Content-Type": "application/json" },
            body: JSON.stringify({ key: item.key, content: item.text, sprache: activeLanguage(), priority: true, turn: target }),
          });
          if (!accepted.ok) takeBack(activeId, item.key);
        }).catch(() => takeBack(activeId, item.key));
        chains.set(target, sent);
        void sent.finally(() => { if (chains.get(target) === sent) chains.delete(target); });
      }
      return;
    }
    if (exportLocked || streaming || uploading || sendLock.current || plan.busy || (!input.trim() && !pending.length)) return;
    if (media?.direct) { exportAction.current?.click(); return; }
    void plan.submit(() => { void handleSend(); });
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (commands.onKeyDown(e)) return;
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submitComposer();
    }
  };

  // Handing the browser back continues the task, as soon as Lukas is not in the middle of a reply.
  useEffect(() => {
    if (browserDone === null || streaming) return;
    setBrowserDone(null);
    if (browserDone === activeId) void handleSend(t("I'm done in the browser."));
  }, [browserDone, streaming, activeId, handleSend, t]);

  // Decided requests stay with the reply that asked for them. Open ones wait at the end.
  const openApprovals = approvals.filter(a => (a.status ?? "pending") === "pending" && !a.expired);
  const closedApprovals = approvals.filter(a => !openApprovals.includes(a)).reverse();
  const during = (rows: Approval[], from: number, to: number) => rows.filter(a => {
    const at = new Date(a.createdAt ?? a.expiresAt).getTime();
    return at > from && at <= to;
  });
  const approvalsUntil = (from: number, to: number) => during(closedApprovals, from, to);
  const askedBetween = (before: { createdAt: string } | undefined, reply: { createdAt: string }) =>
    new Set(during(approvals, before ? new Date(before.createdAt).getTime() : 0, new Date(reply.createdAt).getTime()).map(a => a.tool));
  const approvalCards = (rows: Approval[]) => rows.map(a => <ChatApproval key={a.id} approval={a} onDecide={decideApproval} onChange={changeDraft} />);
  const progress = streaming && !streamContent && !videoProgress
    ? progressMessage(liveSteps, liveTool?.tool, locale.startsWith("de")) : "";
  const last = allMessages.at(-1);
  const awaitingRefresh = finishedTurn?.conversation === activeId && (!last || last.id <= finishedTurn.userId)
    ? finishedTurn : null;
  const candidate = last?.role === 'assistant' ? clarificationFromSteps((last as { steps?: ToolStep[] }).steps ?? [], activeId) : null;
  const question = candidate && !answeredQuestions.has(candidate.id) ? candidate : null;
  // The browser stays in sight while Lukas uses it, and afterwards as long as its page is open.
  const lastSteps = last?.role === 'assistant' ? (last as { steps?: ToolStep[] }).steps ?? [] : [];
  const newAccount = newAccountFromSteps(lastSteps, activeId);
  const handover = streaming ? handoverFromSteps(liveSteps, activeId) : handoverFromSteps(lastSteps, activeId);
  const browser = handover?.sitzung ?? (streaming ? browserSession(liveTool) ?? lastSession(liveSteps) : lastSession(lastSteps));
  const waiting = useWaiting({
    chat: activeId, messages: allMessages,
    idle: !working && !pendingOnLateArrival && !awaitingRefresh && activeConv?.id === activeId,
    // What Lukas asks comes first. With an own plan every message needs its own look.
    ready: !uploading && !pending.length && !streamError && !openApprovals.length && !allowedNext.length && !question && !handover && !newAccount && !planPreference(),
    send: text => handleSend(text, undefined, undefined, true),
  });
  const editWaiting = (item: Waiting) => {
    if (!activeId) return;
    dropWaiting(activeId, item.key);
    setInput(typed => typed.trim() ? `${typed}\n\n${item.text}` : item.text);
    textareaRef.current?.focus();
  };
  const sendNow = async (item: Waiting) => {
    if (!activeId) return;
    if (!working) {
      if (planPreference()) editWaiting(item);
      else await sendWaiting(activeId, item, text => handleSend(text));
      return;
    }
    markWaiting(activeId, item.key, "adding");
    // Too late or no connection: it goes out by itself after this answer.
    const accepted = await fetch(`${BASE}/api/anthropic/conversations/${activeId}/add`, {
      method: "POST", headers: { ...authHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ key: item.key, content: item.text, sprache: activeLanguage() }),
    }).then(res => res.ok, () => false);
    if (!accepted) takeBack(activeId, item.key);
  };
  const plan = usePlanRouting(input, activeId, Boolean(
    choice.modell !== "auto" || choice.denktiefe !== "auto" || pending.length || media || about ||
    !activeConv || activeConv.laeuft || openApprovals.length || question || handover || awaitingRefresh || pendingOnLateArrival
  ));
  const face = faceOverride && faceOverride.id === activeId ? faceOverride.expression : expressionFromSteps([...allMessages.flatMap(m => (m as { steps?: ToolStep[] }).steps ?? []), ...liveSteps]);
  const lukasMood = voice.status === "spricht" ? "speaking" : voice.aktiv ? "listening" : streaming || voice.status === "verbindet" ? "thinking" : input.trim() ? "listening" : "idle";
  const addedBubbles = added.filter(row => row.chat === activeId && !allMessages.some(m => m.id === row.id)).map(row => <Bubble key={row.id} own><OwnText text={row.text} /></Bubble>);
  const learnedNote = learned && <LearnedNote row={learned.row} onChange={row => setLearned({ ...learned, row })} />;
  const isMobile = useIsMobile();
  const commands = useCommandList(input, setInput, !streaming && !plan.busy);
  const busy = uploading || createConvo.isPending || (streaming && !turnSaved);
  useReportOpenChat({ activeId, busy, select: selectConversation, deliver: () => void deliver() });
  const writeFirst = (text: string) => { setFirst(text); saveHomeDraft(text); };
  const begin = (mode: ChatHandoff["mode"]) => { queueChat(first, mode); writeFirst(""); void deliver(); };
  const sized = () => { if (atBottom) scrollToBottom("auto"); };
  const removeAbout = () => { setAbout(null); saveAbout(activeId, null); };
  const ownFiles = (files: Attachment[]) => files.length > 0 && <MessageFiles own files={files.map(withPreview)} onExpired={refreshAttachments} onSized={sized} />;

  return (
    <div className="chat-page" data-chat-view={activeId ? "thread" : "welcome"}>
      {PrivateImport && modelLink !== null && <PrivateImport initial={modelLink} onDismiss={() => setModelLink(null)} />}
      {navigationError && <div role="alert" className="p-3 text-sm">{navigationError}<button type="button" onClick={() => { handoffStarted.current = false; window.location.reload(); }}>{t("Try again #2")}</button></div>}
      <div className="chat-workspace">
          <div className="chat-main" key={activeId ?? "welcome"}>
            <h1 className="sr-only">{t("Conversations")}</h1>
            {activeId ? (
              <>
                <div className="chat-thread-heading">
                  <p className="chat-thread-title">{voiceRunning ? t("Voice chat active") : activeConv?.title ?? t("Conversation")}</p>
                  {isMobile && <>
                    <button type="button" onClick={() => selectConversation(null)} disabled={busy} className="chat-header-button" aria-label={t("New chat")} title={t("New chat")}><SquarePen size={20} /></button>
                    <ChatsButton activeId={activeId} onOpen={openChats} className="chat-header-button" />
                  </>}
                </div>

                <div ref={scrollRef} onScroll={handleScroll} className="chat-scroll">
                  <div className="chat-messages">
                    {activeConv && allMessages.length === 0 && !optimisticMsg && !awaitingRefresh && !streaming && !pendingOnLateArrival && (
                      <div className="chat-thread-empty">
                        <h2>{t("What’s on your mind?")}</h2>
                        <PromptSuggestions onFill={(prompt) => { setInput(prompt); textareaRef.current?.focus(); }} />
                      </div>
                    )}
                    {allMessages.map((m, index) => {
                      const own = m.role === "user";
                      const files = sentAttachments?.filter((a) => a.messageId === m.id) ?? [];
                      const films = files.flatMap(a => { const film = filmOrigin(a.origin); return film ? [{ ...a, film }] : []; });
                      const plain = files.filter(a => !films.some(({ id }) => id === a.id));
                      const filesOnly = own && isFilesOnly(m.content);
                      const storedSteps = (m as { steps?: ToolStep[] | null }).steps ?? [];
                      const allSteps = storedSteps.filter(step => !isSourceCard(step));
                      const before = allMessages[index - 1];
                      const workMs = !own && before?.role === "user" ? new Date(m.createdAt).getTime() - new Date(before.createdAt).getTime() : undefined;
                      return (
                        <Fragment key={m.id}>
                        {(index === 0 || new Date(m.createdAt).toDateString() !== new Date(allMessages[index - 1].createdAt).toDateString()) && <div className="chat-date-divider"><span>{relativeDay(m.createdAt)}</span></div>}
                        <Bubble own={own} timeValue={chatTime(m.createdAt)} copyText={filesOnly ? undefined : m.content}
                          files={own && <>
                            {m.noticeId && <NoticeQuote betreff={m.noticeSubject} />}
                            {ownFiles(plain) || (filesOnly && (sentAttachments ? <span className="datei-karte">{t("File is no longer available")}</span> : <span className="datei-bild-laedt" />))}
                          </>}
                          menu={own && !filesOnly ? (open, onOpen) => <MessageMenu used={m.modell} agents={agents} open={open} onOpen={onOpen} disabled={streaming || uploading} onPass={agent => void handleSend(passTo(agent, m.content))} /> : undefined}
                          onEvaluate={!own && typeof m.id === "number" && activeId ? (positive, note) => scoreAnswer(m.id as number, positive, note) : undefined}>
                          {!own && allSteps.length > 0 && <WorkHistory eintraege={historyFromSteps(allSteps)} dauerMs={workMs && workMs > 0 ? workMs : undefined} gefragt={askedBetween(before, m)} />}
                          {own ? !filesOnly && <OwnText text={m.content} agents={agents} /> : <ChatContent text={m.content} />}
                          {!own && <SourceReview steps={storedSteps} />}
                          {films.map(a => <MotionFilm key={a.id} url={`${BASE}${a.url}`} filename={a.filename} origin={a.film} />)}
                          {!own && plain.length > 0 && <MessageFiles files={plain} onExpired={refreshAttachments} onSized={sized} />}
                        </Bubble>
                        {own && learned?.messageId === m.id && learnedNote}
                        {approvalCards(approvalsUntil(before ? new Date(before.createdAt).getTime() : 0, new Date(m.createdAt).getTime()))}
                        </Fragment>
                      );
                    })}
                    {approvalCards(approvalsUntil(last ? new Date(last.createdAt).getTime() : 0, Infinity))}

                    {awaitingRefresh && (
                      <>
                        {last?.id !== awaitingRefresh.userId && <Bubble own files={<>{awaitingRefresh.about && <NoticeQuote betreff={awaitingRefresh.about.betreff} />}{ownFiles(awaitingRefresh.files)}</>}>{!isFilesOnly(awaitingRefresh.prompt) && <OwnText text={awaitingRefresh.prompt} />}</Bubble>}
                        {addedBubbles}
                        <Bubble own={false}><ChatContent text={awaitingRefresh.answer} /></Bubble>
                      </>
                    )}
                    {optimisticMsg && (
                      <Bubble own timeValue={turnSaved ? undefined : t("sending…")} pendingValue={!turnSaved} files={<>{sendingAbout && <NoticeQuote betreff={sendingAbout.betreff} />}{ownFiles(sendingFiles)}</>}>
                        {!(sendingFiles.length && isFilesOnly(optimisticMsg)) && <OwnText text={optimisticMsg} />}
                      </Bubble>
                    )}
                    {optimisticMsg && !allMessages.some(m => m.id === learned?.messageId) && learnedNote}

                    {streaming && addedBubbles}
                    {streaming && (
                      <Bubble own={false}>
                        {progress && <p role="status" aria-live="polite" className="mb-2 leading-relaxed">{progress}</p>}
                        <WorkHistory eintraege={liveHistory} live videoProgress={videoProgress} aktuellesWerkzeug={liveTool} seit={liveSince} gefragt={new Set(openApprovals.map(a => a.tool))} />
                        {streamContent && <FlowingContent ref={flowing} text={streamContent} atOnce={wholeReply} />}
                      </Bubble>
                    )}

                    {frontier?.chat === activeId && <FrontierCard key={frontier.frage.id} frage={frontier.frage} conversationId={activeId} onEntschieden={frage => setFrontier(prev => prev?.chat === activeId && prev.frage.id === frage.id ? { chat: activeId, frage } : prev)} onSichtbar={() => { if (atBottom) scrollToBottom("auto"); }} />}
                    {approvalCards(openApprovals)}
                    {activeId > 0 && <ChatActionReviews key={"reviews-" + activeId} conversation={activeId}
                      busy={streaming || !!pendingOnLateArrival} onVisible={() => { if (atBottom) scrollToBottom("auto"); }} />}
                    {browser && <BrowserCard key={browser} sitzung={browser} uebergabe={handover} live={streaming && !handover} onFertig={() => setBrowserDone(activeId)} onSichtbar={() => { if (atBottom) scrollToBottom("auto"); }} />}
                    {newAccount && <div hidden={streaming || !!optimisticMsg}><NewAccountCard key={newAccount.id} konto={newAccount} busy={streaming} onFertig={() => handleSend(t("The password is in the wallet."))} /></div>}
                    {/* Hidden, not removed, while the reply is on its way: a failed transfer brings it back with its text. */}
                    {question && <div hidden={streaming || !!optimisticMsg}><ClarificationCard key={question.id} frage={question} busy={streaming} antworten={text => handleSend(text, question.id)} /></div>}

                    {pendingOnLateArrival && (
                      <div className="flex min-w-0 animate-in fade-in slide-in-from-left-3 duration-300">
                        <div className="min-w-0 max-w-[85%] rounded-2xl rounded-bl-sm border border-[color:var(--warn-line)] bg-[var(--warn-soft)] px-4 py-3">
                          <div className="text-sm font-medium text-[color:var(--warn)] mb-1 flex items-center gap-2">
                            <Loader2 className="w-4 h-4 animate-spin" />
                            {t("Connection lost")}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {t("Lukas is still working. The reply will be saved and appear here when it is ready.")}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Ein Fehler bleibt stehen, bis die naechste Nachricht raus geht. */}
                    {!streamError && !streaming && !pendingOnLateArrival && !awaitingRefresh && last?.role === "user" && !activeConv?.laeuft && (
                      <div role="status" className="text-sm text-muted-foreground">{t("The reply did not arrive")}</div>
                    )}
                    {streamError && !streaming && (
                      <div className="flex min-w-0 animate-in fade-in slide-in-from-left-3 duration-300">
                        <div className="min-w-0 max-w-[85%] rounded-2xl rounded-bl-sm border border-destructive/30 bg-destructive/10 px-4 py-3">
                          <div className="text-sm font-medium text-destructive mb-1">
                            {t("The reply did not arrive")}
                          </div>
                          <div className="text-xs text-muted-foreground break-words">{streamError}</div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {!atBottom && (
                  <button onClick={() => { setAtBottom(true); scrollToBottom(); }} className="chat-jump-latest">
                    <ArrowDown className="w-3.5 h-3.5" /> {t("Latest")}
                  </button>
                )}

                <div className="chat-composer-area" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); handleFiles(e.dataTransfer.files); }}>
                  {/* Rests until he works, then slow waves of his light run behind the bar. */}
                  <div className="arbeitslicht" data-works={streaming || undefined} aria-hidden="true"><i /><i /><i /></div>
                  <div className="chat-composer-width">
                    {(hasVideo || uploadError) && (
                      <div className="chat-anhaenge mb-2 flex flex-wrap gap-2">
                        {hasVideo && <div className="w-full min-w-0 space-y-2 text-xs">
                          <label className="block font-medium">{t("Review mode for video")}
                            <select className="mt-1 block w-full min-w-0 rounded-lg bg-muted p-2 text-base" value={videoMode}
                              onChange={e=>{setVideoMode(e.target.value); setUploadError(null);}}>
                              <option value="overview">{t("Overview · sampled frames")}</option>
                              <option value="precision">{t("Precision · every frame")}</option>
                              <option value="detail">{t("Detail · crop")}</option>
                              <option value="classic">{t("Classic · smaller batches")}</option>
                            </select>
                          </label>
                          {videoMode==="detail" && <div className="flex flex-wrap gap-2">
                            <label className="min-w-0 flex-1">{t("Playback second")}
                              <input className="mt-1 block w-full rounded-lg bg-muted p-2 text-base" inputMode="decimal" maxLength={10}
                                placeholder={t("Largest change")} value={videoAt} onChange={e=>{setVideoAt(e.target.value);setUploadError(null);}} />
                            </label>
                            <label className="min-w-0 flex-1">{t("Crop position")}
                              <select className="mt-1 block w-full rounded-lg bg-muted p-2 text-base" value={videoRegion}
                                onChange={e=>setVideoRegion(e.target.value)}>
                                <option value="center">{t("Middle of frame")}</option>
                                <option value="top">{t("Upper area")}</option>
                                <option value="bottom">{t("Lower area")}</option>
                                <option value="left">{t("Left area")}</option>
                                <option value="right">{t("Right area")}</option>
                              </select>
                            </label>
                          </div>}
                          <p className="text-muted-foreground">{videoMode==="classic" || videoMode==="precision"
                            ? t("Sending starts a review of every frame and audio track. Multiple model requests may incur costs.")
                            : t("Lukas reviews selected frames and all audio tracks. Brief events may be missed. Sending may incur costs.")}
                            {videoMode==="detail" && " "+t("Lukas also checks a frame and a crop from the original.")}</p>
                        </div>}
                        {uploadError && <div role="alert" className="text-xs text-destructive">{uploadError}</div>}
                      </div>
                    )}

                    {media && <MediaExport key={JSON.stringify([activeId, media.source, media.format])}
                      selection={media} headers={authHeaders} action={exportAction} onLocked={setExportLocked}
                      onReview={file => void handleFiles([file], "review")}
                      onVideo={(files, format) => void handleFiles(files, format)}
                      onChat={() => setSendNormally(true)} onDone={() => { setInput(""); setSendNormally(true); }} />}
                    {!media?.direct && plan.hint}
                    <div className="chat-composer-platz">
                    {/* He looks over the bar, and ducks while older messages are being read. */}
                    <LukasPeek expression={face} reaction={reaction} mood={lukasMood} ducked={!atBottom || !!media} />
                    {commands.list}
                    {activeId && <WaitingMessages list={waiting} working={working} onNow={item => void sendNow(item)} onEdit={editWaiting} onRemove={item => dropWaiting(activeId, item.key)} />}
                    <div className="chat-composer" data-voice-active={voiceRunning}>
                      <VoiceStatus voice={voice} />
                      {about && !streaming && <NoticeQuote betreff={about.betreff} onRemove={removeAbout} />}
                      <DraftFiles files={[...pending.map(withPreview), ...arriving]} onRemove={id => void removePending(id)} />
                      <textarea ref={textareaRef} {...commands.field} value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={handleKeyDown}
                        onPaste={e => { const { files } = e.clipboardData; if (files.length && !e.clipboardData.getData("text/plain")) { e.preventDefault(); void handleFiles(files); } }}
                        placeholder={working ? t("Write the next message …") : t("Message Lukas …")} aria-label={t("Message to Lukas")} rows={1} disabled={plan.busy} className="chat-input" />
                      <div className="chat-composer-controls">
                        <PlusMenu onFiles={handleFiles} search={() => input.trim() || allMessages.findLast(m => m.role === "user")?.content || ""} disabled={streaming || uploading} />
                        <ModelMenu planDraft={input} choice={choice} onChange={setChoice} used={usedModel} disabled={streaming} />
                        <span className="chat-composer-luft" />
                        <VoiceButton voice={voice} />
                        {streaming && input.trim() && (
                          <button onClick={submitComposer} disabled={!turnSaved} className="chat-send-button" aria-label={t("Queue message")} title={t("Queue message")}><ArrowUp className="w-5 h-5" /></button>
                        )}
                        {streaming ? (
                          <button onClick={handleCancel} className="chat-send-button chat-send-button--stop" aria-label={t("Stop reply")} data-testid="button-stop-response">
                            <Square className="w-5 h-5 fill-current" />
                          </button>
                        ) : (
                          <button onClick={submitComposer} disabled={exportLocked || plan.busy || uploading || (!input.trim() && pending.length === 0)} className="chat-send-button" aria-label={media?.direct ? t("Start media export") : t("Send")}>
                            {media?.direct ? <ArrowDownToLine className="w-5 h-5" /> : <ArrowUp className="w-5 h-5" />}
                          </button>
                        )}
                      </div>
                    </div>
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <div className="chat-welcome">
                <section className="start-kopf" aria-label={t("New chat")}>
                  <h2>{t("What’s on your mind?")}</h2>
                  <StartComposer field={firstField} value={first} onChange={writeFirst} placeholder={t("Message Lukas …")} voice={voice} disabled={busy}
                    onSend={() => begin("send")} onAttach={files => { queueFiles(files); begin("draft"); }} />
                  <PromptSuggestions hidden={!!first || voiceRunning} onFill={(prompt) => { writeFirst(prompt); firstField.current?.focus(); }} />
                </section>
              </div>
            )}
          </div>
      </div>
    </div>
  );
}

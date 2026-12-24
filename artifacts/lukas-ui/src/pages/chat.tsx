// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "@/lib/api-message";
import { activeLanguage, currentLocale, t as translate, useLanguage, useT } from "@/lib/i18n";
import { Fragment, useState, useRef, useEffect, useCallback, useLayoutEffect } from "react";
import {
  useListAnthropicConversations,
  useCreateAnthropicConversation,
  useDeleteAnthropicConversation,
  useGetAnthropicConversation,
  getListAnthropicConversationsQueryKey,
  getGetAnthropicConversationQueryKey,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import {
  Check, Copy, Plus, Trash2, ThumbsUp, ThumbsDown, ArrowUp, MessageSquare, Loader2, ArrowLeft, Search,
  X, FileText, Film, ImageIcon, File as FileIcon, ArrowDown, Square, Menu, SquarePen, AudioLines, MicOff,
} from "lucide-react";
import { useIsMobile } from "@/hooks/use-mobile";
import { takeCompleteLines, parseSseData } from "@/lib/sse";
import { waitStep, PATIENCE_MS } from "@/lib/patience";
import { type ToolStep } from "@/components/tool-steps";
import { SourceReview } from "@/components/source-review";
import { isSourceCard } from "@workspace/lukas-core/agent/source-card";
import { WorkHistory, historyFromSteps, withNote, withPhase, withThought, type HistoryEntry, type RunningTool } from "@/components/work-history";
import { ChatApproval, type Approval, type ApprovalAction } from "@/components/approval-card";
import { approvalPreview, approvalTarget } from "@/lib/approval-preview";
import { labelForAgent } from "@/components/tool-steps";
import { ModelMenu, PlusMenu, useChatChoice, type UsedModel } from "@/components/chat-options";
import { updatePending } from "@/hooks/use-pending";
import { ChatContent } from "@/components/chat-content";
import { LukasAvatar } from "@/components/lukas-avatar";
import { LukasPeek } from "@/components/lukas-peek";
import { useReaction } from "@/hooks/use-reaction";
import { MorphButton } from "@/components/morph-button";
import { useVoiceSession } from "@/hooks/use-voice-session";
import { useAppNavigation } from "@/components/app-navigation";
import { api } from "@/lib/lukas-api";
import { useReportLukasState } from "@/lib/lukas-state";
import { expressionFromSteps, type Expression } from "@/lib/expression";
import "./chat.css";
import { BrowserCard } from "@/components/browser-card";
import { browserSession, handoverFromSteps, lastSession } from "@/lib/browser-view";
import { clarificationFromSteps, ClarificationCard, repliedAnswers } from "@/components/clarification";
import { clearHandoff, lastChat, readDraft, readHandoff, rememberChat, saveDraft, saveHandoff, saveHomeDraft, type ChatHandoff } from "@/lib/chat-draft";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

type Attachment = {
  id: number;
  messageId: number | null;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  kind: "image" | "pdf" | "text" | "video" | "other";
  url: string;
};

function Mp3Export({ file, conversationId }: { file: Attachment; conversationId: number }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [download, setDownload] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => { request.current?.abort(); }, []);
  useEffect(() => () => { if (download) URL.revokeObjectURL(download); }, [download]);
  const start = async () => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setError("");
    setBusy(true);
    try {
      const token = localStorage.getItem("lukas_token");
      const response = await fetch(`${BASE}/api/attachments/${conversationId}/${file.id}/mp3`, {
        method: "POST", signal: controller.signal, redirect: "error",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!response.ok || response.headers.get("content-type")?.split(";")[0] !== "audio/mpeg") {
        setError(response.status === 422 ? t("No readable audio track.") :
          response.status === 413 ? t("The audio track exceeds ten minutes.") :
          t("MP3 export unavailable. Try again later."));
        return;
      }
      const audio = await response.blob();
      if (!audio.size) throw new Error();
      if (!controller.signal.aborted) setDownload(URL.createObjectURL(audio));
    } catch {
      if (!controller.signal.aborted) setError(t("MP3 export unavailable. Try again later."));
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  const style = "inline-flex min-h-11 items-center gap-2 rounded-xl bg-muted px-3 text-sm font-medium";
  return <div className="flex flex-wrap items-center gap-2">
    {download ? <a className={style} href={download} download={file.filename.replace(/\.[^.]+$/, "") + ".mp3"}>
      <ArrowDown size={16} aria-hidden="true" />{t("Save MP3")}
    </a> : <button type="button" className={style} onClick={start} disabled={busy}>
      {busy ? <Loader2 className="animate-spin" size={16} /> : <AudioLines size={16} />}
      {busy ? t("Exporting MP3…") : t("Export MP3")}
    </button>}
    {error && <span role="alert" className="text-xs text-destructive">{error}</span>}
  </div>;
}

function attachmentIcon(kind: Attachment["kind"]) {
  if (kind === "image") return ImageIcon;
  if (kind === "video") return Film;
  if (kind === "pdf" || kind === "text") return FileText;
  return FileIcon;
}

function formatSize(bytes: number) {
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function chatTime(iso: string) {
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  const time = d.toLocaleTimeString(currentLocale(), { hour: "2-digit", minute: "2-digit" });
  return sameDay ? time : `${d.toLocaleDateString(currentLocale(), { day: "2-digit", month: "2-digit" })} ${time}`;
}

function relativeDay(iso: string) {
  const d = new Date(iso);
  const now = new Date();
  d.setHours(0, 0, 0, 0);
  now.setHours(0, 0, 0, 0);
  const days = Math.round((now.getTime() - d.getTime()) / 86400000);
  if (days === 0) return translate("Today");
  if (days === 1) return translate("Yesterday");
  if (days < 7) return translate("{v1} days ago", { v1: days });
  return d.toLocaleDateString(currentLocale(), { day: "2-digit", month: "2-digit", year: "2-digit" });
}

function renderWithLinks(text: string) {
  return text.split(/(https?:\/\/[^\s]+)/g).map((part, i) =>
    /^https?:\/\//.test(part) ? (
      <a key={i} href={part} target="_blank" rel="noreferrer" className="text-foreground underline underline-offset-2 break-all hover:opacity-80">
        {part}
      </a>
    ) : <span key={i}>{part}</span>,
  );
}

/** Distinct message surfaces with a shared, readable measure. */
/** An answer to a card shows only what was answered. */
function OwnText({ text }: { text: string }) {
  const answers = repliedAnswers(text);
  return <div className="text-[15px] leading-7 whitespace-pre-wrap break-words">
    {answers && answers.length > 1 ? <ol className="frage-erwidert">{answers.map((answer, i) => <li key={i}>{renderWithLinks(answer)}</li>)}</ol> : renderWithLinks(answers?.[0] ?? text)}
  </div>;
}

function Bubble({
  own,
  zeit: timeValue,
  wartet: pendingValue,
  copyText,
  onBewerten: onEvaluate,
  children,
}: {
  own: boolean;
  zeit?: string;
  wartet?: boolean;
  copyText?: string;
  onBewerten?: (positive: boolean, note: string) => Promise<boolean>;
  children: React.ReactNode;
}) {
  const t = useT();
  const [assessed, setAssessed] = useState<"gut" | "schlecht" | null>(null);
  const [savingRating, setSavingRating] = useState(false);
  const ratingInFlight = useRef(false);
  const [ratingFailed, setRatingFailed] = useState(false);
  async function score(positive: boolean) {
    if (!onEvaluate || assessed || ratingInFlight.current) return;
    const note = positive ? "" : window.prompt(t("What could be better? (Optional, one sentence is enough)"));
    // Cancelling and deliberately leaving the optional note blank mean different things.
    if (note === null) return;
    ratingInFlight.current = true;
    setSavingRating(true);
    setRatingFailed(false);
    try {
      if (await onEvaluate(positive, note)) setAssessed(positive ? "gut" : "schlecht");
      else setRatingFailed(true);
    } catch {
      setRatingFailed(true);
    } finally {
      ratingInFlight.current = false;
      setSavingRating(false);
    }
  }
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  useEffect(() => {
    if (!copied && !copyError) return;
    const timer = setTimeout(() => { setCopied(false); setCopyError(false); }, 2500);
    return () => clearTimeout(timer);
  }, [copied, copyError]);
  async function copy() {
    try { await navigator.clipboard.writeText(copyText ?? ""); setCopied(true); }
    catch { setCopyError(true); }
  }
  return (
    <div
      className={`chat-message flex flex-col min-w-0 ${
        own ? "chat-message--own items-end" : "chat-message--assistant items-start"
      }`}
    >
      <div
        className={`chat-bubble min-w-0 ${
          own
            ? "chat-bubble--own"
            : "chat-bubble--assistant"
        }`}
      >
        {children}
      </div>
      {timeValue && (
        <div className="chat-message-meta">
          {pendingValue && <Loader2 className="w-3 h-3 animate-spin" />}
          <span>{own ? t("You") : "Lukas"}</span><span aria-hidden="true">·</span>{timeValue}
          {copyText && <button type="button" className="chat-copy" onClick={copy} aria-label={copied ? t("Copied") : t("Copy message")}>{copied ? <Check size={13} /> : <Copy size={13} />}<span>{copied ? t("Copied") : t("Copy")}</span></button>}
          {onEvaluate && (
            <span className="chat-feedback">
              <button type="button" className="chat-copy" onClick={() => score(true)} disabled={savingRating || assessed !== null} aria-pressed={assessed === "gut"} aria-label={t("Good reply")}><ThumbsUp size={13} /></button>
              <button type="button" className="chat-copy" onClick={() => score(false)} disabled={savingRating || assessed !== null} aria-pressed={assessed === "schlecht"} aria-label={t("Poor reply")}><ThumbsDown size={13} /></button>
            </span>
          )}
          <span role="status">{copyError ? t("Could not copy") : ratingFailed ? t("Rating was not saved. Please try again.") : assessed ? t("Thanks for your feedback") : ""}</span>
        </div>
      )}
    </div>
  );
}

export default function Chat() {
  const { t, locale } = useLanguage();
  const qc = useQueryClient();
  const openMenu = useAppNavigation();
  const voice = useVoiceSession();
  const voiceRunning = voice.aktiv || voice.status === "verbindet";
  const autoVoice = new URLSearchParams(window.location.search).get("voice") === "auto";
  useEffect(() => { if (autoVoice) void voice.starten(); }, [autoVoice, voice.starten]);
  const { reaction, react, calm } = useReaction();
  const [faceOverride, setFaceOverride] = useState<{ id: number; expression: Expression } | null>(null);
  const [activeId, setActiveId] = useState<number | null>(() => readHandoff() ? null : lastChat());
  const [input, setInput] = useState(() => readHandoff() ? "" : readDraft(lastChat()));
  const [answeredQuestions, setAnsweredQuestions] = useState<Set<string>>(() => {
    try { const ids = JSON.parse(sessionStorage.getItem('lukas_answered_questions') ?? '[]'); return new Set(Array.isArray(ids) ? ids.filter(id => typeof id === 'string') : []); } catch { return new Set(); }
  });
  const [navigationError, setNavigationError] = useState<string | null>(null);
  const [handoff, setHandoff] = useState<ChatHandoff | null>(null);
  const handoffStarted = useRef(false);
  const handoffSent = useRef(false);
  const sendLock = useRef(false);
  const createLock = useRef(false);
  const [creating, setCreating] = useState(false);
  const [conversationSearch, setConversationSearch] = useState("");
  const [streaming, setStreaming] = useState(false);
  useReportLukasState("chat", streaming ? "thinking" : "idle");
  const [streamContent, setStreamContent] = useState("");
  // Keep the verified reply visible between "done" and the conversation refetch.
  const [finishedTurn, setFinishedTurn] = useState<{
    conversation: number; userId: number; prompt: string; answer: string;
  } | null>(null);
  const [pending, setPending] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [videoProgress, setVideoProgress] = useState("");
  const [videoMode,setVideoMode]=useState("overview");
  const [videoAt,setVideoAt]=useState("");
  const [videoRegion,setVideoRegion]=useState("center");
  const hasVideo=pending.some(file=>file.kind==="video");
  useEffect(()=>{
    if (!hasVideo && !streaming) {
      setVideoMode("overview");
      setVideoAt("");
      setVideoRegion("center");
    }
  },[hasVideo,streaming,activeId]);
  const [uploadingVideo, setUploadingVideo] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [optimisticMsg, setOptimisticMsg] = useState<string | null>(null);
  const [streamError, setStreamError] = useState<string | null>(null);
  /** Connect away, answer still on the way — we invite to complain instead. */
  const [pendingOnLateArrival, setPendingOnLateArrival] = useState(false);
  /** Tool that's running right now — for the think-in. */
  const [liveTool, setLiveTool] = useState<RunningTool | null>(null);
  const [liveSince, setLiveSince] = useState(0);
  const [choice, setChoice] = useChatChoice();
  const [usedModel, setUsedModel] = useState<UsedModel | null>(null);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  /** Allowed actions run one after another, each as soon as Lukas is done with his reply. */
  const [allowedNext, setAllowedNext] = useState<Approval[]>([]);
  /** Finished steps of this train so that you can click while watching. */
  const [browserDone, setBrowserDone] = useState<number | null>(null);
  const [liveSteps, setLiveSteps] = useState<ToolStep[]>([]);
  // Work history live: thoughts and steps in order (components/work history.tsx).
  const [liveHistory, setLiveHistory] = useState<HistoryEntry[]>([]);
  const [sentAttachments, setSentAttachments] = useState<Attachment[]>([]);
  const [atBottom, setAtBottom] = useState(true);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const { data: convos = [], isLoading: loadingConvos } = useListAnthropicConversations();
  const { data: activeConv } = useGetAnthropicConversation(activeId!, {
    query: {
      queryKey: getGetAnthropicConversationQueryKey(activeId!),
      enabled: activeId !== null,
      refetchInterval: streaming ? false : 4000,
    },
  });
  const createConvo = useCreateAnthropicConversation();
  const deleteConvo = useDeleteAnthropicConversation();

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
  }, [activeConv?.messages, optimisticMsg, streamContent, streaming, approvals.length, atBottom, scrollToBottom]);
  // While he works, unfolding the steps or a new thought keeps the end in view.
  useEffect(() => {
    const content = scrollRef.current?.firstElementChild;
    if (!streaming || !atBottom || !content || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => scrollToBottom("auto"));
    observer.observe(content);
    return () => observer.disconnect();
  }, [streaming, atBottom, scrollToBottom]);

  useLayoutEffect(() => {
    setAtBottom(true);
    scrollToBottom("auto");
  }, [activeId, scrollToBottom]);

  useEffect(() => {
    if (!activeId) return void setSentAttachments([]);
    const controller = new AbortController();
    const token = localStorage.getItem("lukas_token");
    fetch(`${BASE}/api/attachments/${activeId}`, { signal: controller.signal, headers: token ? { Authorization: `Bearer ${token}` } : {} })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: Attachment[]) => { if (!controller.signal.aborted) setSentAttachments(rows); })
      .catch(() => { if (!controller.signal.aborted) setSentAttachments([]); });
    return () => controller.abort();
  }, [activeId, activeConv?.messages?.length, streaming]);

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
    return () => {
      document.removeEventListener("visibilitychange", inspect);
      window.removeEventListener("focus", inspect);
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

  // When a new answer arrives, the wait is over.
  useEffect(() => {
    const lastMessage = activeConv?.messages?.[activeConv.messages.length - 1];
    if (pendingOnLateArrival && lastMessage?.role === "assistant") setPendingOnLateArrival(false);
  }, [activeConv?.messages, pendingOnLateArrival]);

  const selectConversation = (id: number | null) => {
    saveDraft(activeId, input);
    const transfer = readHandoff();
    if (transfer && (transfer.conversationId === activeId || transfer.conversationId === undefined)) {
      if (transfer.conversationId === undefined) saveHomeDraft(transfer.content);
      clearHandoff(transfer.id); setHandoff(null);
    }
    setFinishedTurn(null);
    setActiveId(id); setInput(readDraft(id));
    setPending([]); setUploadError(null); setStreamError(null);
    setLiveSteps([]); setPendingOnLateArrival(false); setNavigationError(null);
  };
  useEffect(() => { rememberChat(activeId); }, [activeId]);
  useEffect(() => { if (!streaming) saveDraft(activeId, input); }, [activeId, input, streaming]);
  const handleNew = async () => {
    if (createConvo.isPending || sendLock.current || createLock.current) return;
    createLock.current = true; setCreating(true);
    try {
      const res = await createConvo.mutateAsync({ data: { title: `Chat ${new Date().toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })}` } });
      selectConversation(res.id);
      qc.invalidateQueries({ queryKey: getListAnthropicConversationsQueryKey() });
    } catch { setNavigationError(t("Could not start a conversation. Your draft is still here.")); }
    finally { createLock.current = false; setCreating(false); }
  };

  const handleDelete = async (id: number, e: React.MouseEvent) => {
    e.stopPropagation();
    await deleteConvo.mutateAsync({ id });
    if (activeId === id) selectConversation(null);
    saveDraft(id, "");
    qc.invalidateQueries({ queryKey: getListAnthropicConversationsQueryKey() });
  };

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

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0 || !activeId || uploading || streaming) return;
    setUploading(true);
    setUploadError(null);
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
      setUploadingVideo(selected.some(isVideo));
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
      setPending((prev) => [...prev, ...uploaded]);
    } catch (err) {
      setUploadError(err instanceof Error ? apiMessage(err.message, t) : t("Upload failed"));
    } finally {
      setUploading(false);
      setUploadingVideo(false);
    }
  };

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
      const token = localStorage.getItem("lukas_token");
      fetch(`${BASE}/api/anthropic/conversations/${activeId}/stop`, {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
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

  const handleSend = useCallback(async (provided?: string, questionId?: string, approvalId?: number): Promise<boolean> => {
    const text = typeof provided === 'string' ? provided : input;
    if ((!text.trim() && pending.length === 0) || !activeId || streaming || uploading || sendLock.current) return false;
    const at=videoAt.trim().replace(",",".");
    if (!approvalId && hasVideo && videoMode==="detail" && at &&
        (!/^\d+(?:\.\d+)?$/.test(at) || Number(at)>600)) {
      setUploadError(t("Enter a time between 0 and 600 seconds."));
      return false;
    }
    sendLock.current = true;
    let confirmed = false;
    const preserveDraft = provided !== undefined && text !== input;
    const msg = text.trim() || t("(File attached)");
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

    const confirmSaved = () => {
      if (confirmed) return;
      confirmed = true;
      saveDraft(activeId, preserveDraft ? input : '');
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
    setOptimisticMsg(msg);
    if (approvalId === undefined && !questionId) react(text);
    setVideoProgress("");
    setStreaming(true);
    setStreamContent("");
    setStreamError(null);
    setPendingOnLateArrival(false);
    setLiveTool(null);
    setLiveSteps([]);
    // Keep the entire turn in event order, even while the next paint is pending.
    let history = withPhase([], "lesen");
    let reply = "";
    let savedUserId: number | undefined;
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
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          content: msg, attachmentIds: approvalId ? [] : pending.map(file => file.id), sprache: activeLanguage(),
          ...(!approvalId && hasVideo ? {
            videoMode,
            ...(videoMode==="detail" ? {videoRegion,...(at ? {videoAt:Number(at)} : {})} : {}),
          } : {}),
          ...(choice.modell === "auto" ? {} : { modell: choice.modell }),
          ...(choice.denktiefe === "auto" ? {} : { denktiefe: choice.denktiefe }),
          ...(approvalId ? { freigabe: approvalId } : {}),
        }),
        signal: controller.signal,
      });
      if (!response.ok) {
        const detail = await response.json().catch(() => null);
        throw new Error(detail?.detail || detail?.error || t("Chat failed ({v1})", { v1: response.status }));
      }

      const reader = response.body?.getReader();
      if (!reader) throw new Error("No stream");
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
          if (typeof parsed.savedMessageId === "number") savedUserId = parsed.savedMessageId;
          // Only presentation is batched. Confirmations and tool events stay immediate.
          if (typeof parsed.videoProgress === 'string') setVideoProgress(parsed.videoProgress);
          if (parsed.runde) {
            history = withPhase(history, "denken");
            schedulePaint();
          }
          if (parsed.modell) setUsedModel({ modell: String(parsed.modell), denktiefe: (parsed.denktiefe as UsedModel["denktiefe"]) ?? null });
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
            if (!confirmed) {
              if (!preserveDraft) setInput(text);
              setPending(pending); done = true; completionSeen = true;
            }
          }
          if (parsed.done) {
            if (savedUserId !== undefined && verified && reply) {
              setFinishedTurn({ conversation: activeId, userId: savedUserId, prompt: msg, answer: reply });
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
      if (!confirmed && !controller.signal.aborted && !completionSeen) throw new Error(t("Could not confirm that your message was saved. Check the conversation before resending."));
      if (!completionSeen && (!controller.signal.aborted || standstill)) {
        setStreamError(null);
        setPendingOnLateArrival(true);
      }
    } catch (err) {
      if (!confirmed) {
        if (!preserveDraft) setInput(text);
        setPending(pending);
      }
      if (standstill) {
        // Haengende line terminated: waiting for the saved response.
        if (confirmed) { setStreamError(null); setPendingOnLateArrival(true); }
        else setStreamError(t("The connection dropped before your message was confirmed. Check the conversation before sending again."));
      } else if (err instanceof DOMException && err.name === "AbortError") {
        // The user pressed Stop.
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
      sendLock.current = false;
      if (abortRef.current === controller) abortRef.current = null;
      setVideoProgress("");
      setStreaming(false);
      setStreamContent("");
      setOptimisticMsg(null);
      setLiveTool(null);
      // The steps now hang on the saved message — the local copy is allowed away, otherwise they
      // will wander twice there.
      setLiveSteps([]);
      setLiveHistory([]);
      qc.invalidateQueries({ queryKey: getGetAnthropicConversationQueryKey(activeId) });
      void loadApprovals();
    }
    return confirmed;
  }, [input, activeId, streaming, uploading, qc, pending, choice, loadApprovals, react, calm, videoMode, videoAt, videoRegion, hasVideo, t]);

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
  useEffect(() => {
    if (handoffStarted.current) return;
    handoffStarted.current = true;
    const transfer = readHandoff();
    if (!transfer) return;
    const open = async () => {
      try {
        const id = transfer.conversationId ?? (await createConvo.mutateAsync({ data: { title: `Chat ${new Date().toLocaleTimeString(locale, {hour:'2-digit',minute:'2-digit'})}` } })).id;
        const next = { ...transfer, conversationId: id };
        saveHandoff(next); saveDraft(id, transfer.content);
        setActiveId(id); setInput(transfer.content); setHandoff(next);
        qc.invalidateQueries({ queryKey: getListAnthropicConversationsQueryKey() });
        if (transfer.attempted) { setNavigationError(t("Delivery is still unconfirmed. Check the conversation first. Your draft is still here.")); setHandoff(null); }
        if (transfer.mode === 'draft') { clearHandoff(transfer.id); setHandoff(null); }
      } catch { setNavigationError(t("Your request is saved. The conversation could not be opened. Please try again.")); }
    };
    void open();
  }, []);
  useEffect(() => {
    if (!handoff || handoff.mode !== 'send' || activeId !== handoff.conversationId || handoffSent.current) return;
    handoffSent.current = true;
    if (handoff.attempted) return;
    saveHandoff({ ...handoff, attempted: true });
    void handleSend(handoff.content);
  }, [handoff, activeId, handleSend]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleSend();
    }
  };

  // Handing the browser back continues the task, as soon as Lukas is not in the middle of a reply.
  useEffect(() => {
    if (browserDone === null || streaming) return;
    setBrowserDone(null);
    if (browserDone === activeId) void handleSend(t("I'm done in the browser."));
  }, [browserDone, streaming, activeId, handleSend, t]);

  const allMessages = activeConv?.messages ?? [];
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
  const last = allMessages.at(-1);
  const awaitingRefresh = finishedTurn?.conversation === activeId && (!last || last.id <= finishedTurn.userId)
    ? finishedTurn : null;
  const candidate = last?.role === 'assistant' ? clarificationFromSteps((last as { steps?: ToolStep[] }).steps ?? [], activeId) : null;
  const question = candidate && !answeredQuestions.has(candidate.id) ? candidate : null;
  // The browser stays in sight while Lukas uses it, and afterwards as long as its page is open.
  const lastSteps = last?.role === 'assistant' ? (last as { steps?: ToolStep[] }).steps ?? [] : [];
  const handover = streaming ? handoverFromSteps(liveSteps, activeId) : handoverFromSteps(lastSteps, activeId);
  const browser = handover?.sitzung ?? (streaming ? browserSession(liveTool) ?? lastSession(liveSteps) : lastSession(lastSteps));
  const face = faceOverride?.id === activeId ? faceOverride.expression : expressionFromSteps([...allMessages.flatMap(m => (m as { steps?: ToolStep[] }).steps ?? []), ...liveSteps]);
  const lukasMood = voice.status === "spricht" ? "speaking" : voice.aktiv ? "listening" : streaming || voice.status === "verbindet" ? "thinking" : input.trim() ? "listening" : "idle";
  const isMobile = useIsMobile();
  const showList = !isMobile || activeId === null;
  const showChat = !isMobile || activeId !== null;
  const visibleConvos = convos.filter((c) => c.title.toLocaleLowerCase(locale).includes(conversationSearch.trim().toLocaleLowerCase(locale))).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  return (
    <div className="chat-page" data-chat-view={activeId ? "thread" : "list"}>
      {navigationError && <div role="alert" className="p-3 text-sm">{navigationError}<button type="button" onClick={() => { handoffStarted.current = false; window.location.reload(); }}>{t("Try again #2")}</button></div>}
      <div className="chat-workspace">
        {showList && (
          <aside className="chat-sidebar" aria-label={t("Conversations")}>
            <div className="chat-sidebar-heading">
              <p className="chat-kicker">{t("Your conversations")}</p><div><h1>{t("Conversations")}</h1><span>{convos.length}</span></div>
              <Button onClick={handleNew} className="chat-new-button" disabled={createConvo.isPending || creating || streaming || uploading}>
                <Plus className="w-4 h-4" aria-hidden="true" /> {t("New chat")}
              </Button>
              <label className="chat-search">
                <Search size={16} aria-hidden="true" />
                <input type="search" value={conversationSearch} onChange={(e) => setConversationSearch(e.target.value)} placeholder={t("Search conversations")} aria-label={t("Search conversations")} />
              </label>
            </div>
            <div className="chat-conversation-list">
              {loadingConvos && <p className="chat-list-status" role="status">{t("Loading conversations …")}</p>}
              {visibleConvos.map((c, index) => (
                <Fragment key={c.id}>
                {(index === 0 || relativeDay(c.createdAt) !== relativeDay(visibleConvos[index - 1].createdAt)) && <h2 className="chat-list-day">{relativeDay(c.createdAt)}</h2>}
                <div className={"chat-conversation-item " + (activeId === c.id ? "is-selected" : "")}>
                  <button type="button" disabled={streaming || uploading || createConvo.isPending || creating} onClick={() => selectConversation(c.id)} className="chat-conversation-select" aria-current={activeId === c.id ? "true" : undefined}>
                    <MessageSquare size={17} aria-hidden="true" />
                    <span><span>{c.title}</span><small>{t("Started")} {chatTime(c.createdAt)}</small></span>
                  </button>
                  <button type="button" onClick={(e) => handleDelete(c.id, e)} className="chat-conversation-delete" aria-label={t("Delete {v1}", { v1: c.title })}>
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                </div>
                </Fragment>
              ))}
              {!loadingConvos && convos.length === 0 && <p className="chat-list-status">{t("Your conversations will appear here.")}</p>}
              {!loadingConvos && convos.length > 0 && visibleConvos.length === 0 && <p className="chat-list-status">{t("No conversations matching “{query}”.", { query: conversationSearch })}</p>}
            </div>
            <p className="chat-sidebar-footer">{t("A place to think things through.")}</p>
          </aside>
        )}

        {showChat && (
          <div className="chat-main" key={activeId ?? "welcome"}>
            {activeId ? (
              <>
                <div className="chat-thread-heading">
                  {isMobile && <button type="button" onClick={openMenu} className="app-menu-toggle" aria-label={t("Open menu")} aria-haspopup="dialog"><Menu size={22} /></button>}
                  <div className="chat-thread-title"><span>Lukas</span><small>{voiceRunning ? t("Voice chat active") : activeConv?.title ?? t("Conversation")}</small></div>
                  {isMobile && <button type="button" onClick={() => selectConversation(null)} className="chat-header-button" aria-label={t("Back to list")} title={t("Conversations")}><MessageSquare size={20} /></button>}
                  <button type="button" onClick={handleNew} disabled={createConvo.isPending || creating || streaming || uploading} className="chat-header-button" aria-label={t("New chat")} title={t("New chat")}><SquarePen size={20} /></button>
                </div>

                <div ref={scrollRef} onScroll={handleScroll} className="chat-scroll">
                  <div className="chat-messages">
                    {activeConv && allMessages.length === 0 && !optimisticMsg && !awaitingRefresh && !streaming && !pendingOnLateArrival && (
                      <div className="chat-thread-empty">
                        <span className="chat-kicker">{t("A fresh start")}</span>
                        <h2>{t("What’s on your mind?")}</h2>
                        <p>{t("Tell Lukas what you are working on.")}</p>
                        <div className="chat-suggestions">
                          {[t("What matters today?"), t("Help me organize my goals.")].map((proposal) => (
                            <button type="button" key={proposal} onClick={() => { setInput(proposal); textareaRef.current?.focus(); }}>{proposal}<ArrowUp size={15} aria-hidden="true" /></button>
                          ))}
                        </div>
                      </div>
                    )}
                    {allMessages.map((m, index) => {
                      const own = m.role === "user";
                      const files = sentAttachments.filter((a) => a.messageId === m.id);
                      const storedSteps = (m as { steps?: ToolStep[] | null }).steps ?? [];
                      const allSteps = storedSteps.filter(step => !isSourceCard(step));
                      const before = allMessages[index - 1];
                      const workMs = !own && before?.role === "user" ? new Date(m.createdAt).getTime() - new Date(before.createdAt).getTime() : undefined;
                      return (
                        <Fragment key={m.id}>
                        {(index === 0 || new Date(m.createdAt).toDateString() !== new Date(allMessages[index - 1].createdAt).toDateString()) && <div className="chat-date-divider"><span>{relativeDay(m.createdAt)}</span></div>}
                        <Bubble own={own} zeit={chatTime(m.createdAt)} copyText={m.content}
                          onBewerten={!own && typeof m.id === "number" && activeId ? (positive, note) => scoreAnswer(m.id as number, positive, note) : undefined}>
                          {!own && allSteps.length > 0 && <WorkHistory eintraege={historyFromSteps(allSteps)} dauerMs={workMs && workMs > 0 ? workMs : undefined} gefragt={askedBetween(before, m)} />}
                          {own ? <OwnText text={m.content} /> : <ChatContent text={m.content} />}
                          {!own && <SourceReview steps={storedSteps} />}
                          {files.length > 0 && (
                            <div className="mt-3 flex flex-wrap gap-2">
                              {files.map((a) => {
                                const Icon = attachmentIcon(a.kind);
                                return a.kind === "image" ? (
                                  <a key={a.id} href={`${BASE}${a.url}`} target="_blank" rel="noreferrer">
                                    <img
                                      src={`${BASE}${a.url}`}
                                      alt={a.filename}
                                      className="max-h-52 rounded-2xl transition-transform duration-200 hover:scale-[1.02]"
                                    />
                                  </a>
                                ) : (
                                  <Fragment key={a.id}>
                                  <a
                                    href={`${BASE}${a.url}`}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="flex items-center gap-2 rounded-2xl bg-muted/60 px-3.5 py-2 text-sm transition-colors hover:bg-[var(--hd-hover)]"
                                  >
                                    <Icon className="w-4 h-4 text-foreground shrink-0" />
                                    <span className="truncate max-w-[180px]">{a.filename}</span>
                                    <span className="text-muted-foreground text-xs">{formatSize(a.sizeBytes)}</span>
                                  </a>
                                  {a.kind === "video" && activeId && <Mp3Export file={a} conversationId={activeId} />}
                                  </Fragment>
                                );
                              })}
                            </div>
                          )}
                        </Bubble>
                        {approvalCards(approvalsUntil(before ? new Date(before.createdAt).getTime() : 0, new Date(m.createdAt).getTime()))}
                        </Fragment>
                      );
                    })}
                    {approvalCards(approvalsUntil(last ? new Date(last.createdAt).getTime() : 0, Infinity))}

                    {awaitingRefresh && (
                      <>
                        {last?.id !== awaitingRefresh.userId && <Bubble own><OwnText text={awaitingRefresh.prompt} /></Bubble>}
                        <Bubble own={false}><ChatContent text={awaitingRefresh.answer} /></Bubble>
                      </>
                    )}
                    {optimisticMsg && (
                      <Bubble own zeit={t("sending…")} wartet>
                        <OwnText text={optimisticMsg} />
                      </Bubble>
                    )}

                    {streaming && (
                      <Bubble own={false}>
                        <WorkHistory eintraege={liveHistory} live videoProgress={videoProgress} aktuellesWerkzeug={liveTool} seit={liveSince} gefragt={new Set(openApprovals.map(a => a.tool))} />
                        {streamContent && <ChatContent text={streamContent} />}
                      </Bubble>
                    )}

                    {approvalCards(openApprovals)}
                    {browser && <BrowserCard key={browser} sitzung={browser} uebergabe={handover} live={streaming && !handover} onFertig={() => setBrowserDone(activeId)} onSichtbar={() => { if (atBottom) scrollToBottom("auto"); }} />}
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
                  <div className="chat-composer-width">
                    {(pending.length > 0 || uploading || uploadError) && (
                      <div className="chat-anhaenge mb-2 flex flex-wrap gap-2">
                        {pending.map((a) => {
                          const Icon = attachmentIcon(a.kind);
                          return (
                            <div key={a.id} className="flex max-w-[240px] items-center gap-2 rounded-2xl bg-muted/60 py-1.5 pl-2 pr-1">
                              {a.kind === "image" ? <img src={`${BASE}${a.url}`} alt={a.filename} className="w-8 h-8 rounded-lg object-cover shrink-0" /> : <Icon className="w-4 h-4 text-foreground shrink-0" />}
                              <div className="min-w-0"><div className="text-xs truncate">{a.filename}</div><div className="text-[10px] text-muted-foreground">{formatSize(a.sizeBytes)}</div></div>
                              <button onClick={() => removePending(a.id)} className="text-muted-foreground hover:text-destructive shrink-0 p-1" aria-label={t("Remove {v1}", { v1: a.filename })}><X className="w-3.5 h-3.5" /></button>
                            </div>
                          );
                        })}
                        {uploading && <div role="status" className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="w-3.5 h-3.5 animate-spin" /> {uploadingVideo ? t("Uploading video…") : t("uploading…")}</div>}
                        {hasVideo && <div className="w-full min-w-0 space-y-2 text-xs">
                          {activeId && pending.filter(a => a.kind === "video").map(a =>
                            <Mp3Export key={a.id} file={a} conversationId={activeId} />)}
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

                    <div className="chat-composer-platz">
                    {/* He looks over the bar, and ducks while older messages are being read. */}
                    <LukasPeek expression={face} reaction={reaction} mood={lukasMood} ducked={!atBottom} />
                    <div className="chat-composer" data-voice-active={voiceRunning}>
                      <VoiceStatus voice={voice} />
                      <textarea ref={textareaRef} value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={handleKeyDown} placeholder={t("Message Lukas …")} aria-label={t("Message to Lukas")} rows={1} disabled={streaming} className="chat-input" />
                      <div className="chat-composer-controls">
                        <PlusMenu onFiles={handleFiles} disabled={streaming || uploading} />
                        <ModelMenu choice={choice} onChange={setChoice} used={usedModel} disabled={streaming} />
                        <span className="chat-composer-luft" />
                        <VoiceButton voice={voice} />
                        {streaming ? (
                          <button onClick={handleCancel} className="chat-send-button chat-send-button--stop" aria-label={t("Stop reply")} data-testid="button-stop-response">
                            <Square className="w-5 h-5 fill-current" />
                          </button>
                        ) : (
                          <button onClick={() => void handleSend()} disabled={uploading || (!input.trim() && pending.length === 0)} className="chat-send-button" aria-label={t("Send")}>
                            <ArrowUp className="w-5 h-5" />
                          </button>
                        )}
                      </div>
                    </div>
                    </div>
                    <p className="chat-composer-hint">{t("Enter to send · Shift+Enter for a new line")}</p>
                  </div>
                </div>
              </>
            ) : (
              <div className="chat-welcome">
                <LukasAvatar close expression="happy" className="chat-welcome-lukas" />
                <span className="chat-kicker">{t("Room for your ideas")}</span>
                <h2>{t("Great things start")}<br />{t("with a conversation.")}</h2>
                <p>{t("Organize your thoughts, make plans and find the next step together.")}</p>
                <MorphButton auge gross onClick={handleNew} zustand={createConvo.isPending || creating ? "laedt" : "bereit"} disabled={streaming || uploading} label={t("New conversation")}>{t("New conversation")}</MorphButton>
              </div>
            )}
          </div>
        )}
      </div>
      {!activeId && <div className="chat-list-voice"><VoiceStatus voice={voice} /><div><span>{t("Prefer to talk?")}</span><VoiceButton voice={voice} /></div></div>}
    </div>
  );
}


type VoiceSession = ReturnType<typeof useVoiceSession>;
function VoiceButton({ voice }: { voice: VoiceSession }) {
  const t = useT();
  const running = voice.aktiv || voice.status === "verbindet";
  return <button type="button" className={"chat-voice-button" + (running ? " is-active" : "")} onClick={running ? voice.beenden : voice.starten} aria-label={voice.status === "verbindet" ? t("Cancel voice connection") : running ? t("End voice chat") : t("Start voice chat")} aria-pressed={running} data-testid={running ? "button-voice-stop" : "button-voice-start"}>
    {voice.status === "verbindet" ? <Loader2 size={20} className="animate-spin" /> : running ? <MicOff size={20} /> : <AudioLines size={22} />}
  </button>;
}
function VoiceStatus({ voice }: { voice: VoiceSession }) {
  const t = useT();
  const running = voice.aktiv || voice.status === "verbindet";
  if (!running && !voice.fehler && !voice.zeilen.length) return null;
  const label = voice.status === "verbindet" ? t("Connecting … #2") : voice.status === "spricht" ? t("Lukas is speaking") : voice.aktiv ? t("I’m listening") : t("Voice chat ended");
  return <div className="chat-voice-details">
    <div className="chat-voice-status" role="status"><span className={running ? "is-live" : ""} />{voice.fehler || label}</div>
    {voice.zeilen.length > 0 && <details><summary>{t("Read along")}</summary><div className="chat-voice-transcript">{voice.zeilen.map((line, i) => <p key={i}><strong>{line.role === "user" ? t("You") : "Lukas"}</strong> {line.text}</p>)}</div></details>}
  </div>;
}

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "@/lib/api-message";
import { currentLocale, t as translate, useSprache, useT } from "@/lib/i18n";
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
  Paperclip, X, FileText, Film, ImageIcon, File as FileIcon, ArrowDown, Square, Menu, SquarePen, AudioLines, MicOff,
} from "lucide-react";
import { useIsMobile } from "@/hooks/use-mobile";
import { takeCompleteLines, parseSseData } from "@/lib/sse";
import { warteSchritt, GEDULD_MS } from "@/lib/geduld";
import { type ToolStep } from "@/components/tool-steps";
import { Arbeitsverlauf, verlaufAusSchritten, type VerlaufEintrag } from "@/components/arbeitsverlauf";
import { ChatContent } from "@/components/chat-content";
import { LukasAvatar } from "@/components/lukas-avatar";
import { useSprachsitzung } from "@/hooks/use-sprachsitzung";
import { useAppNavigation } from "@/components/app-navigation";
import { useMeldeLukasZustand } from "@/lib/lukas-zustand";
import { expressionFromSteps, type Expression } from "@/lib/expression";
import "./chat.css";
import { rueckfrageAus, RueckfrageFenster } from "@/components/rueckfrage";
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
  if (days === 0) return translate("Heute");
  if (days === 1) return translate("Gestern");
  if (days < 7) return translate("vor {v1} Tagen", { v1: days });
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
function Bubble({
  own,
  zeit,
  wartet,
  copyText,
  expression = "neutral",
  onBewerten,
  children,
}: {
  own: boolean;
  zeit?: string;
  wartet?: boolean;
  copyText?: string;
  expression?: Expression;
  onBewerten?: (gut: boolean, notiz: string) => Promise<boolean>;
  children: React.ReactNode;
}) {
  const t = useT();
  const [bewertet, setBewertet] = useState<"gut" | "schlecht" | null>(null);
  async function bewerte(gut: boolean) {
    if (!onBewerten || bewertet) return;
    // Bei "runter" ein Satz, was nicht stimmte — genau der landet als Korrektur in Lukas' Prompt.
    const notiz = gut ? "" : window.prompt(t("Was war nicht gut? (ein Satz reicht, optional)")) ?? "";
    if (await onBewerten(gut, notiz)) setBewertet(gut ? "gut" : "schlecht");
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
      {!own && <div className="chat-author"><LukasAvatar expression={expression} /><strong>Lukas</strong></div>}
      <div
        className={`chat-bubble min-w-0 ${
          own
            ? "chat-bubble--own"
            : "chat-bubble--assistant"
        }`}
      >
        {children}
      </div>
      {zeit && (
        <div className="chat-message-meta">
          {wartet && <Loader2 className="w-3 h-3 animate-spin" />}
          <span>{own ? t("Du") : "Lukas"}</span><span aria-hidden="true">·</span>{zeit}
          {copyText && <button type="button" className="chat-copy" onClick={copy} aria-label={copied ? t("Kopiert") : t("Nachricht kopieren")}>{copied ? <Check size={13} /> : <Copy size={13} />}<span>{copied ? t("Kopiert") : t("Kopieren")}</span></button>}
          {onBewerten && (
            <span className="chat-feedback">
              <button type="button" className="chat-copy" onClick={() => bewerte(true)} disabled={bewertet !== null} aria-pressed={bewertet === "gut"} aria-label={t("Gute Antwort")}><ThumbsUp size={13} /></button>
              <button type="button" className="chat-copy" onClick={() => bewerte(false)} disabled={bewertet !== null} aria-pressed={bewertet === "schlecht"} aria-label={t("Schlechte Antwort")}><ThumbsDown size={13} /></button>
            </span>
          )}
          <span role="status">{copyError ? t("Kopieren fehlgeschlagen") : bewertet ? t("Danke, ist notiert") : ""}</span>
        </div>
      )}
    </div>
  );
}

/** Gedankentext an den letzten Gedanken haengen oder einen neuen beginnen. */
function mitGedanke(v: VerlaufEintrag[], text: string): VerlaufEintrag[] {
  const letzter = v[v.length - 1];
  if (letzter?.art === "gedanke") return [...v.slice(0, -1), { art: "gedanke", text: letzter.text + text }];
  return [...v, { art: "gedanke", text: text.replace(/^\s+/, "") }];
}

export default function Chat() {
  const { t, locale } = useSprache();
  const qc = useQueryClient();
  const openMenu = useAppNavigation();
  const voice = useSprachsitzung();
  const voiceRunning = voice.aktiv || voice.status === "verbindet";
  const autoVoice = new URLSearchParams(window.location.search).get("voice") === "auto";
  useEffect(() => { if (autoVoice) void voice.starten(); }, [autoVoice, voice.starten]);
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
  useMeldeLukasZustand("chat", streaming ? "thinking" : "idle");
  const [streamContent, setStreamContent] = useState("");
  const [pending, setPending] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [optimisticMsg, setOptimisticMsg] = useState<string | null>(null);
  const [streamError, setStreamError] = useState<string | null>(null);
  /** Verbindung weg, Antwort noch unterwegs — wir laden nach statt zu klagen. */
  const [wartetAufNachzuegler, setWartetAufNachzuegler] = useState(false);
  /** Werkzeug, das gerade laeuft — fuer die Denkanzeige. */
  const [liveTool, setLiveTool] = useState<string | null>(null);
  /** Fertige Schritte dieses Zuges, damit man beim Zuschauen schon klicken kann. */
  const [liveSteps, setLiveSteps] = useState<ToolStep[]>([]);
  // Arbeitsverlauf live: Gedanken und Schritte in Reihenfolge (components/arbeitsverlauf.tsx).
  const [liveVerlauf, setLiveVerlauf] = useState<VerlaufEintrag[]>([]);
  const liveTextRef = useRef("");
  const [sentAttachments, setSentAttachments] = useState<Attachment[]>([]);
  const [atBottom, setAtBottom] = useState(true);

  const fileInputRef = useRef<HTMLInputElement>(null);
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
  }, [activeConv?.messages, optimisticMsg, streamContent, streaming, atBottom, scrollToBottom]);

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
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [input]);

  useEffect(() => () => abortRef.current?.abort(), []);

  /*
   * Nach einem Verbindungsverlust auf die Antwort warten.
   *
   * Lukas arbeitet serverseitig weiter und legt sie ab. Alle 5 Sekunden
   * nachfragen, bis sie da ist — hoechstens zwei Minuten, damit es nicht
   * ewig weiterlaeuft, wenn wirklich etwas kaputt ist.
   */
  /*
   * Nachfragen, solange er arbeitet.
   *
   * Vorher stand hier eine feste Frist von zwei Minuten. Das war die Ursache
   * dafuer, dass er "oefter nicht antwortet": ein Zug, der ein Dutzend Dateien
   * liest, braucht laenger als zwei Minuten — dann stand da "Lad die Seite
   * neu", obwohl Lukas noch mitten in der Arbeit war und die Antwort kurz
   * darauf in der Datenbank landete.
   *
   * Jetzt sagt der Server selbst, ob der Zug noch laeuft (Feld `laeuft`).
   * Solange er arbeitet, geben wir nicht auf. Erst wenn er fertig meldet und
   * trotzdem keine Antwort kommt, laeuft eine kurze Frist ab — dann ist
   * wirklich etwas kaputt.
   */
  const convRef = useRef(activeConv);
  useEffect(() => {
    convRef.current = activeConv;
  }, [activeConv]);

  useEffect(() => {
    if (!wartetAufNachzuegler || !activeId) return;
    const NACHFRAGE_MS = 4000;
    let frist = Date.now() + GEDULD_MS;

    const poll = setInterval(() => {
      // Jedes "ich arbeite noch" verlaengert die Geduld — siehe lib/geduld.ts.
      const schritt = warteSchritt(Date.now(), convRef.current?.laeuft ?? false, frist);
      frist = schritt.frist;

      if (schritt.aufgeben) {
        setWartetAufNachzuegler(false);
        setStreamError(
          t("Die Verbindung war weg und er meldet auch keine laufende Arbeit mehr. ") +
            t("Lad die Seite neu — falls er doch fertig geworden ist, steht die Antwort dann da."),
        );
        return;
      }
      qc.invalidateQueries({ queryKey: getGetAnthropicConversationQueryKey(activeId) });
    }, NACHFRAGE_MS);
    return () => clearInterval(poll);
  }, [wartetAufNachzuegler, activeId, qc, t]);

  /*
   * Zurueck im Tab — sofort nachsehen.
   *
   * Genau der Fall, in dem er "nicht geantwortet" hat: Handy legt den Tab
   * schlafen, die Leitung stirbt, und im Hintergrund drosselt der Browser auch
   * noch die Timer. Beim Zurueckkommen wartete die Oberflaeche bis zum
   * naechsten Intervall — oder hatte laengst aufgegeben. Ein Blick beim
   * Wiedersehen kostet eine Abfrage und spart das ganze Raetselraten.
   */
  useEffect(() => {
    if (!activeId) return;
    const nachsehen = () => {
      if (document.visibilityState !== "visible") return;
      qc.invalidateQueries({ queryKey: getGetAnthropicConversationQueryKey(activeId) });
    };
    document.addEventListener("visibilitychange", nachsehen);
    window.addEventListener("focus", nachsehen);
    return () => {
      document.removeEventListener("visibilitychange", nachsehen);
      window.removeEventListener("focus", nachsehen);
    };
  }, [activeId, qc]);

  /*
   * Nach einem Neuladen weiterwarten.
   *
   * Der Wartezustand lebte nur in React. Wurde der Tab verworfen oder die
   * Seite neu geladen, war er weg — und damit auch das Nachfragen, obwohl der
   * Server weiterarbeitete. Meldet er eine laufende Arbeit, nehmen wir das
   * Warten wieder auf.
   */
  useEffect(() => {
    if (streaming || wartetAufNachzuegler) return;
    if (activeConv?.laeuft) setWartetAufNachzuegler(true);
  }, [activeConv?.laeuft, streaming, wartetAufNachzuegler]);

  // Kommt eine neue Antwort an, ist das Warten vorbei.
  useEffect(() => {
    const letzte = activeConv?.messages?.[activeConv.messages.length - 1];
    if (wartetAufNachzuegler && letzte?.role === "assistant") setWartetAufNachzuegler(false);
  }, [activeConv?.messages, wartetAufNachzuegler]);

  const selectConversation = (id: number | null) => {
    saveDraft(activeId, input);
    const transfer = readHandoff();
    if (transfer && (transfer.conversationId === activeId || transfer.conversationId === undefined)) {
      if (transfer.conversationId === undefined) saveHomeDraft(transfer.content);
      clearHandoff(transfer.id); setHandoff(null);
    }
    setActiveId(id); setInput(readDraft(id));
    setPending([]); setUploadError(null); setStreamError(null);
    setLiveSteps([]); setWartetAufNachzuegler(false); setNavigationError(null);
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
    } catch { setNavigationError(t("Das neue Gespräch konnte nicht angelegt werden. Deine Eingabe bleibt erhalten.")); }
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

  const bewerteAntwort = async (messageId: number, gut: boolean, notiz: string): Promise<boolean> => {
    if (!activeId) return false;
    try {
      const res = await fetch(`${BASE}/api/anthropic/conversations/${activeId}/messages/${messageId}/feedback`, {
        method: "POST",
        headers: { ...authHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ gut, notiz }),
      });
      return res.ok;
    } catch {
      return false;
    }
  };

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0 || !activeId) return;
    setUploading(true);
    setUploadError(null);
    try {
      const form = new FormData();
      Array.from(files).forEach((f) => form.append("files", f));
      const res = await fetch(`${BASE}/api/attachments/${activeId}`, { method: "POST", headers: authHeaders(), body: form });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.detail || body?.error || t("Upload fehlgeschlagen ({v1})", { v1: res.status }));
      }
      const uploaded = (await res.json()) as Attachment[];
      setPending((prev) => [...prev, ...uploaded]);
    } catch (err) {
      setUploadError(err instanceof Error ? apiMessage(err.message, t) : t("Upload fehlgeschlagen"));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const removePending = async (id: number) => {
    try {
      const response = await fetch(`${BASE}/api/attachments/file/${id}`, { method: "DELETE", headers: authHeaders() });
      if (!response.ok) throw new Error();
      setPending(prev => prev.filter(a => a.id !== id));
    } catch { setUploadError(t("Der Anhang konnte nicht entfernt werden und bleibt ausgewählt. Bitte vor dem Senden erneut versuchen.")); }
  };

  const handleCancel = useCallback(() => {
    /*
     * Erst dem Server sagen, DANN die Verbindung kappen.
     *
     * Ein geschlossener Socket allein ist kein Stopp — er sieht genauso aus
     * wie ein Funkloch. Nur dieser Aufruf beendet die Arbeit wirklich.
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
    setStreaming(false);
    setStreamContent("");
    setOptimisticMsg(null);
    setLiveTool(null);
    setLiveSteps([]);
    if (activeId) qc.invalidateQueries({ queryKey: getGetAnthropicConversationQueryKey(activeId) });
  }, [activeId, qc]);

  const handleSend = useCallback(async (provided?: string, questionId?: string): Promise<boolean> => {
    const text = typeof provided === 'string' ? provided : input;
    if ((!text.trim() && pending.length === 0) || !activeId || streaming || sendLock.current) return false;
    sendLock.current = true;
    let confirmed = false;
    const preserveDraft = provided !== undefined && text !== input;
    const msg = text.trim() || t("(Datei angehängt)");
    const controller = new AbortController();
    abortRef.current?.abort();
    abortRef.current = controller;

    /*
     * Haengende Leitung erkennen.
     *
     * Wechselt man auf dem Handy die App, kappt das System die Verbindung oft,
     * ohne dass der Lesevorgang je endet: kein Fehler, kein Ende, nur Stille.
     * Dann stand ewig "denkt nach", obwohl die Antwort laengst gespeichert war.
     * Der Server schickt alle 10 s ein Lebenszeichen; bleibt es aus (oder ist
     * man nach einer Pause zurueck), wird die Leitung beendet und auf die
     * gespeicherte Antwort gewartet. Der Server arbeitet dabei weiter.
     */
    let letzteDaten = Date.now();
    let stillstand = false;
    const beendeHaengendeLeitung = (grenzeMs: number) => {
      if (stillstand || controller.signal.aborted || Date.now() - letzteDaten < grenzeMs) return;
      stillstand = true;
      controller.abort();
    };
    const waechter = setInterval(() => beendeHaengendeLeitung(30000), 5000);
    const beimZurueckkommen = () => { if (document.visibilityState === "visible") beendeHaengendeLeitung(12000); };
    document.addEventListener("visibilitychange", beimZurueckkommen);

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
    setPending([]);
    setOptimisticMsg(msg);
    setStreaming(true);
    setStreamContent("");
    setStreamError(null);
    setWartetAufNachzuegler(false);
    setLiveTool(null);
    setLiveSteps([]);
    setLiveVerlauf([]);
    liveTextRef.current = "";
    setAtBottom(true);

    try {
      const token = localStorage.getItem("lukas_token");
      const response = await fetch(`${BASE}/api/anthropic/conversations/${activeId}/messages`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ content: msg }),
        signal: controller.signal,
      });
      if (!response.ok) {
        const detail = await response.json().catch(() => null);
        throw new Error(detail?.detail || detail?.error || t("Chat fehlgeschlagen ({v1})", { v1: response.status }));
      }

      const reader = response.body?.getReader();
      if (!reader) throw new Error("No stream");
      const decoder = new TextDecoder();

      // Warum gepuffert wird, steht in lib/sse.ts — es war der Grund für die
      // sporadisch ausbleibenden Antworten.
      let puffer = "";
      let done = false;
      /*
       * Kam das ABSCHLUSSSIGNAL des Servers?
       *
       * Das ist etwas anderes als "der Stream ist zu Ende". Ein Deploy, ein
       * Neustart oder ein abgestuerzter Prozess beenden die Leitung SAUBER —
       * kein Fehler, keine Ausnahme, die Schleife laeuft einfach aus. Vorher
       * passierte dann gar nichts: kein Text, keine Meldung, keine
       * Nachfrage. Die Frage stand da, und es sah aus, als habe Lukas sie
       * ignoriert.
       *
       * Genau das ist der Fall, den der Betreiber als "er antwortet oft nicht" sieht —
       * und heute besonders oft, weil jeder Deploy laufende Zuege abschneidet.
       */
      let abschlussGesehen = false;
      while (!done && !controller.signal.aborted) {
        const { value, done: streamDone } = await reader.read();
        letzteDaten = Date.now();
        if (streamDone) done = true;
        if (value) puffer += decoder.decode(value, { stream: true });

        const { zeilen, rest } = takeCompleteLines(puffer);
        puffer = rest;

        for (const zeile of zeilen) {
          const parsed = parseSseData(zeile);
          if (!parsed) continue;
          if (parsed.savedMessageId || parsed.content || parsed.delta || parsed.denken || parsed.tool || parsed.step || parsed.done) confirmSaved();
          // Antwort entsteht Token fuer Token; "content" ist die geprüfte Endfassung und ersetzt sie.
          if (parsed.delta) { liveTextRef.current += String(parsed.delta); setStreamContent(liveTextRef.current); }
          if (parsed.neustart) { liveTextRef.current = ""; setStreamContent(""); }
          if (parsed.denken) setLiveVerlauf((v) => mitGedanke(v, String(parsed.denken)));
          if (parsed.zwischen) {
            // Text einer Runde, nach der Werkzeuge folgen, ist ein Zwischenschritt.
            const zwischen = liveTextRef.current.trim();
            if (zwischen) setLiveVerlauf((v) => mitGedanke(v, "\n\n" + zwischen));
            liveTextRef.current = ""; setStreamContent("");
          }
          if (parsed.content) { liveTextRef.current = String(parsed.content); setStreamContent(liveTextRef.current); }
          // Werkzeuge stehen nicht mehr als "[⚙ name]" im Text — sie sind
          // eigene, anklickbare Schritte.
          if (parsed.tool) setLiveTool(String(parsed.tool));
          if (parsed.step) {
            const step = parsed.step as ToolStep;
            if (step.ok && ["set_expression", "mcp_call"].includes(step.tool)) {
              const selected = expressionFromSteps([step]);
              try { if (JSON.parse(step.result).surface === "lukas-web-chat") setFaceOverride({ id: activeId, expression: selected }); } catch {}
            }
            setLiveSteps((prev) => [...prev, parsed.step as ToolStep]);
            setLiveVerlauf((v) => [...v, { art: "schritt", schritt: parsed.step as ToolStep }]);
            setLiveTool(null);
          }
          // Ein Fehler gehört sichtbar in den Chat, nicht in die Konsole.
          if (parsed.error) {
            setStreamError(apiMessage(String(parsed.error), t));
            if (!confirmed) {
              if (!preserveDraft) setInput(text);
              setPending(pending); done = true; abschlussGesehen = true;
            }
          }
          if (parsed.done) {
            done = true;
            abschlussGesehen = true;
          }
        }
      }

      /*
       * Die Leitung ist zu Ende, aber der Server hat nie "fertig" gesagt.
       *
       * Dann arbeitet er womoeglich noch und speichert die Antwort gleich —
       * oder er ist mitten im Zug gestorben. Beides sieht von hier aus
       * identisch aus, und in beiden Faellen ist Nachfragen richtig: kommt die
       * Antwort, wird sie nachgeladen; kommt sie nicht, sagt die Geduldslogik
       * es nach ihrer Frist ehrlich. Nur stillschweigend nichts tun ist
       * falsch.
       */
      if (!confirmed && !controller.signal.aborted && !abschlussGesehen) throw new Error(t("Die Speicherung deiner Nachricht konnte nicht bestätigt werden. Prüfe vor erneutem Senden den Verlauf."));
      if (!abschlussGesehen && (!controller.signal.aborted || stillstand)) {
        setStreamError(null);
        setWartetAufNachzuegler(true);
      }
    } catch (err) {
      if (!confirmed) {
        if (!preserveDraft) setInput(text);
        setPending(pending);
      }
      if (stillstand) {
        // Haengende Leitung beendet: auf die gespeicherte Antwort warten.
        if (confirmed) { setStreamError(null); setWartetAufNachzuegler(true); }
        else setStreamError(t("Die Verbindung ist abgerissen, bevor deine Nachricht bestätigt war. Prüfe den Verlauf, bevor du sie erneut sendest."));
      } else if (err instanceof DOMException && err.name === "AbortError") {
        // Vom Stopp-Knopf — kein Fehler.
      } else {
        /*
         * Die Leitung ist weg — Funkloch, Bildschirm zu, Deploy. Der Server
         * arbeitet weiter und speichert die Antwort. Also NICHT als Fehler
         * anzeigen und die Arbeit für verloren erklären, sondern warten und
         * nachladen. Vorher stand hier "Load failed" und minutenlange Arbeit
         * sah aus wie verschwunden.
         */
        if (!confirmed) {
          setStreamError(err instanceof Error ? apiMessage(err.message, t) : t("Senden fehlgeschlagen. Die Eingabe bleibt erhalten."));
        } else {
          setStreamError(null); setWartetAufNachzuegler(true);
        }
      }
    } finally {
      clearInterval(waechter);
      document.removeEventListener("visibilitychange", beimZurueckkommen);
      sendLock.current = false;
      if (abortRef.current === controller) abortRef.current = null;
      setStreaming(false);
      setStreamContent("");
      setOptimisticMsg(null);
      setLiveTool(null);
      // Die Schritte haengen jetzt an der gespeicherten Nachricht — die lokale
      // Kopie darf weg, sonst stuenden sie doppelt da.
      setLiveSteps([]);
      setLiveVerlauf([]);
      liveTextRef.current = "";
      qc.invalidateQueries({ queryKey: getGetAnthropicConversationQueryKey(activeId) });
    }
    return confirmed;
  }, [input, activeId, streaming, qc, pending]);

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
        if (transfer.attempted) { setNavigationError(t("Die Zustellung deiner Anfrage ist noch nicht bestätigt. Prüfe zuerst den Gesprächsverlauf; dein Entwurf bleibt erhalten.")); setHandoff(null); }
        if (transfer.mode === 'draft') { clearHandoff(transfer.id); setHandoff(null); }
      } catch { setNavigationError(t("Deine Anfrage ist gesichert. Das Gespräch konnte nicht geöffnet werden. Bitte erneut versuchen.")); }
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

  const allMessages = activeConv?.messages ?? [];
  const last = allMessages.at(-1);
  const candidate = last?.role === 'assistant' ? rueckfrageAus((last as { steps?: ToolStep[] }).steps ?? [], activeId) : null;
  const question = candidate && !answeredQuestions.has(candidate.id) ? candidate : null;
  const face = faceOverride?.id === activeId ? faceOverride.expression : expressionFromSteps([...allMessages.flatMap(m => (m as { steps?: ToolStep[] }).steps ?? []), ...liveSteps]);
  const isMobile = useIsMobile();
  const showList = !isMobile || activeId === null;
  const showChat = !isMobile || activeId !== null;
  const visibleConvos = convos.filter((c) => c.title.toLocaleLowerCase(locale).includes(conversationSearch.trim().toLocaleLowerCase(locale))).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  return (
    <div className="chat-page" data-chat-view={activeId ? "thread" : "list"}>
      {navigationError && <div role="alert" className="p-3 text-sm">{navigationError}<button type="button" onClick={() => { handoffStarted.current = false; window.location.reload(); }}>{t("Erneut versuchen")}</button></div>}
      <div className="chat-workspace">
        {showList && (
          <aside className="chat-sidebar" aria-label={t("Gespräche")}>
            <div className="chat-sidebar-heading">
              <p className="chat-kicker">{t("Dein Gesprächsraum")}</p><div><h1>{t("Gespräche")}</h1><span>{convos.length}</span></div>
              <Button onClick={handleNew} className="chat-new-button" disabled={createConvo.isPending || creating || streaming || uploading}>
                <Plus className="w-4 h-4" aria-hidden="true" /> {t("Neuer Chat")}
              </Button>
              <label className="chat-search">
                <Search size={16} aria-hidden="true" />
                <input type="search" value={conversationSearch} onChange={(e) => setConversationSearch(e.target.value)} placeholder={t("Gespräche suchen")} aria-label={t("Gespräche suchen")} />
              </label>
            </div>
            <div className="chat-conversation-list">
              {loadingConvos && <p className="chat-list-status" role="status">{t("Gespräche werden geladen …")}</p>}
              {visibleConvos.map((c, index) => (
                <Fragment key={c.id}>
                {(index === 0 || relativeDay(c.createdAt) !== relativeDay(visibleConvos[index - 1].createdAt)) && <h2 className="chat-list-day">{relativeDay(c.createdAt)}</h2>}
                <div className={"chat-conversation-item " + (activeId === c.id ? "is-selected" : "")}>
                  <button type="button" disabled={streaming || uploading || createConvo.isPending || creating} onClick={() => selectConversation(c.id)} className="chat-conversation-select" aria-current={activeId === c.id ? "true" : undefined}>
                    <MessageSquare size={17} aria-hidden="true" />
                    <span><span>{c.title}</span><small>{t("Begonnen")} {chatTime(c.createdAt)}</small></span>
                  </button>
                  <button type="button" onClick={(e) => handleDelete(c.id, e)} className="chat-conversation-delete" aria-label={t("{v1} löschen", { v1: c.title })}>
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                </div>
                </Fragment>
              ))}
              {!loadingConvos && convos.length === 0 && <p className="chat-list-status">{t("Hier entsteht dein Gesprächsverlauf.")}</p>}
              {!loadingConvos && convos.length > 0 && visibleConvos.length === 0 && <p className="chat-list-status">{t("Keine Gespräche zu „{query}“.", { query: conversationSearch })}</p>}
            </div>
            <p className="chat-sidebar-footer">{t("Platz für Gedanken, die weiterführen.")}</p>
          </aside>
        )}

        {showChat && (
          <div className="chat-main" key={activeId ?? "welcome"}>
            {activeId ? (
              <>
                <div className="chat-thread-heading">
                  {isMobile && <button type="button" onClick={openMenu} className="app-menu-toggle" aria-label={t("Menü öffnen")} aria-haspopup="dialog"><Menu size={22} /></button>}
                  <LukasAvatar className="chat-thread-avatar" expression={face} mood={voice.status === "spricht" ? "speaking" : voice.aktiv ? "listening" : streaming || voice.status === "verbindet" ? "thinking" : "idle"} />
                  <div className="chat-thread-title"><span>Lukas</span><small>{streaming ? t("Denkt nach …") : voiceRunning ? t("Sprachchat aktiv") : activeConv?.title ?? t("Gespräch")}</small></div>
                  {isMobile && <button type="button" onClick={() => selectConversation(null)} className="chat-header-button" aria-label={t("Zurück zur Liste")} title={t("Gespräche")}><MessageSquare size={20} /></button>}
                  <button type="button" onClick={handleNew} disabled={createConvo.isPending || creating || streaming || uploading} className="chat-header-button" aria-label={t("Neuer Chat")} title={t("Neuer Chat")}><SquarePen size={20} /></button>
                </div>

                <div ref={scrollRef} onScroll={handleScroll} className="chat-scroll">
                  <div className="chat-messages">
                    {activeConv && allMessages.length === 0 && !optimisticMsg && !streaming && !wartetAufNachzuegler && (
                      <div className="chat-thread-empty">
                        <span className="chat-kicker">{t("Ein neuer Anfang")}</span>
                        <h2>{t("Was hast du vor?")}</h2>
                        <p>{t("Erzähl Lukas, was dich beschäftigt.")}</p>
                        <div className="chat-suggestions">
                          {[t("Was ist heute wichtig?"), t("Lass uns meine Ziele sortieren.")].map((vorschlag) => (
                            <button type="button" key={vorschlag} onClick={() => { setInput(vorschlag); textareaRef.current?.focus(); }}>{vorschlag}<ArrowUp size={15} aria-hidden="true" /></button>
                          ))}
                        </div>
                      </div>
                    )}
                    {allMessages.map((m, index) => {
                      const own = m.role === "user";
                      const files = sentAttachments.filter((a) => a.messageId === m.id);
                      const alleSchritte = (m as { steps?: ToolStep[] | null }).steps ?? [];
                      const steps = alleSchritte.filter((st) => st.tool !== "gedanke" && st.tool !== "gedankengang");
                      const vorher = allMessages[index - 1];
                      const arbeitMs = !own && vorher?.role === "user" ? new Date(m.createdAt).getTime() - new Date(vorher.createdAt).getTime() : undefined;
                      return (
                        <Fragment key={m.id}>
                        {(index === 0 || new Date(m.createdAt).toDateString() !== new Date(allMessages[index - 1].createdAt).toDateString()) && <div className="chat-date-divider"><span>{relativeDay(m.createdAt)}</span></div>}
                        <Bubble own={own} zeit={chatTime(m.createdAt)} copyText={m.content} expression={expressionFromSteps(steps)}
                          onBewerten={!own && typeof m.id === "number" && activeId ? (gut, notiz) => bewerteAntwort(m.id as number, gut, notiz) : undefined}>
                          {!own && alleSchritte.length > 0 && <Arbeitsverlauf eintraege={verlaufAusSchritten(alleSchritte)} dauerMs={arbeitMs && arbeitMs > 0 ? arbeitMs : undefined} />}
                          {own ? <div className="text-[15px] leading-7 whitespace-pre-wrap break-words">{renderWithLinks(m.content)}</div> : <ChatContent text={m.content} />}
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
                                  <a
                                    key={a.id}
                                    href={`${BASE}${a.url}`}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="flex items-center gap-2 rounded-2xl bg-muted/60 px-3.5 py-2 text-sm transition-colors hover:bg-[var(--hd-hover)]"
                                  >
                                    <Icon className="w-4 h-4 text-foreground shrink-0" />
                                    <span className="truncate max-w-[180px]">{a.filename}</span>
                                    <span className="text-muted-foreground text-xs">{formatSize(a.sizeBytes)}</span>
                                  </a>
                                );
                              })}
                            </div>
                          )}
                        </Bubble>
                        </Fragment>
                      );
                    })}

                    {optimisticMsg && (
                      <Bubble own zeit={t("senden…")} wartet>
                        <div className="text-[15px] leading-7 whitespace-pre-wrap break-words">
                          {renderWithLinks(optimisticMsg)}
                        </div>
                      </Bubble>
                    )}

                    {streaming && (
                      <Bubble own={false} expression={face}>
                        <Arbeitsverlauf eintraege={liveVerlauf} live aktuellesWerkzeug={liveTool} />
                        {streamContent && (
                          <div className="chat-streaming-content">
                            <ChatContent text={streamContent} />
                            <span className="inline-block w-[3px] h-[1.1em] align-[-0.15em] ml-0.5 bg-primary animate-pulse rounded-full" />
                          </div>
                        )}
                      </Bubble>
                    )}

                    {wartetAufNachzuegler && (
                      <div className="flex min-w-0 animate-in fade-in slide-in-from-left-3 duration-300">
                        <div className="min-w-0 max-w-[85%] rounded-2xl rounded-bl-sm border border-[color:var(--warn-line)] bg-[var(--warn-soft)] px-4 py-3">
                          <div className="text-sm font-medium text-[color:var(--warn)] mb-1 flex items-center gap-2">
                            <Loader2 className="w-4 h-4 animate-spin" />
                            {t("Verbindung war weg")}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {t("Lukas arbeitet weiter — seine Antwort wird gespeichert und erscheint hier, sobald sie fertig ist.")}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Ein Fehler bleibt stehen, bis die naechste Nachricht raus geht. */}
                    {streamError && !streaming && (
                      <div className="flex min-w-0 animate-in fade-in slide-in-from-left-3 duration-300">
                        <div className="min-w-0 max-w-[85%] rounded-2xl rounded-bl-sm border border-destructive/30 bg-destructive/10 px-4 py-3">
                          <div className="text-sm font-medium text-destructive mb-1">
                            {t("Die Antwort ist nicht angekommen")}
                          </div>
                          <div className="text-xs text-muted-foreground break-words">{streamError}</div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {!atBottom && (
                  <button onClick={() => { setAtBottom(true); scrollToBottom(); }} className="chat-jump-latest">
                    <ArrowDown className="w-3.5 h-3.5" /> {t("Neueste")}
                  </button>
                )}

                <div className="chat-composer-area" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); handleFiles(e.dataTransfer.files); }}>
                  <div className="chat-composer-width">
                    {(pending.length > 0 || uploading || uploadError) && (
                      <div className="mb-2 flex flex-wrap gap-2">
                        {pending.map((a) => {
                          const Icon = attachmentIcon(a.kind);
                          return (
                            <div key={a.id} className="flex max-w-[240px] items-center gap-2 rounded-2xl bg-muted/60 py-1.5 pl-2 pr-1">
                              {a.kind === "image" ? <img src={`${BASE}${a.url}`} alt={a.filename} className="w-8 h-8 rounded-lg object-cover shrink-0" /> : <Icon className="w-4 h-4 text-foreground shrink-0" />}
                              <div className="min-w-0"><div className="text-xs truncate">{a.filename}</div><div className="text-[10px] text-muted-foreground">{formatSize(a.sizeBytes)}</div></div>
                              <button onClick={() => removePending(a.id)} className="text-muted-foreground hover:text-destructive shrink-0 p-1" aria-label={t("{v1} entfernen", { v1: a.filename })}><X className="w-3.5 h-3.5" /></button>
                            </div>
                          );
                        })}
                        {uploading && <div className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="w-3.5 h-3.5 animate-spin" /> {t("lädt hoch…")}</div>}
                        {uploadError && <div className="text-xs text-destructive">{uploadError}</div>}
                      </div>
                    )}

                    <div className="chat-composer" data-voice-active={voiceRunning}>
                      <VoiceStatus voice={voice} />
                      <div className="chat-composer-controls">
                      <input ref={fileInputRef} type="file" multiple className="hidden" onChange={(e) => handleFiles(e.target.files)} />
                      <button onClick={() => fileInputRef.current?.click()} disabled={streaming || uploading} className="chat-attach-button" aria-label={t("Datei anhängen")} data-testid="button-attach">
                        <Paperclip className="w-5 h-5" />
                      </button>
                      <textarea ref={textareaRef} value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={handleKeyDown} placeholder={t("Schreibe Lukas …")} aria-label={t("Nachricht an Lukas")} rows={1} disabled={streaming} className="chat-input" />
                      <VoiceButton voice={voice} />
                      {streaming ? (
                        <button onClick={handleCancel} className="chat-send-button chat-send-button--stop" aria-label={t("Antwort stoppen")} data-testid="button-stop-response">
                          <Square className="w-5 h-5 fill-current" />
                        </button>
                      ) : (
                        <button onClick={() => void handleSend()} disabled={(!input.trim() && pending.length === 0)} className="chat-send-button" aria-label={t("Senden")}>
                          <ArrowUp className="w-5 h-5" />
                        </button>
                      )}
                    </div>
                    </div>
                    <p className="chat-composer-hint">{t("Enter zum Senden · Shift+Enter für eine neue Zeile")}</p>
                  </div>
                </div>
              </>
            ) : (
              <div className="chat-welcome">
                <div className="chat-welcome-symbol" aria-hidden="true"><MessageSquare size={30} strokeWidth={1.3} /></div>
                <span className="chat-kicker">{t("Raum für deine Ideen")}</span>
                <h2>{t("Große Dinge beginnen")}<br />{t("mit einem Gespräch.")}</h2>
                <p>{t("Gedanken sortieren. Pläne entwickeln. Gemeinsam den nächsten Schritt finden.")}</p>
                <Button onClick={handleNew} className="chat-welcome-action" disabled={createConvo.isPending || creating || streaming || uploading}><Plus className="w-4 h-4" aria-hidden="true" /> {t("Neues Gespräch")}</Button>
              </div>
            )}
          </div>
        )}
      </div>
      {question && <div className="absolute bottom-24 right-5 z-30"><RueckfrageFenster key={question.id} frage={question} busy={streaming} antworten={text => handleSend(text, question.id)} /></div>}
      {!activeId && <div className="chat-list-voice"><VoiceStatus voice={voice} /><div><span>{t("Lieber sprechen?")}</span><VoiceButton voice={voice} /></div></div>}
    </div>
  );
}


type VoiceSession = ReturnType<typeof useSprachsitzung>;
function VoiceButton({ voice }: { voice: VoiceSession }) {
  const t = useT();
  const running = voice.aktiv || voice.status === "verbindet";
  return <button type="button" className={"chat-voice-button" + (running ? " is-active" : "")} onClick={running ? voice.beenden : voice.starten} aria-label={voice.status === "verbindet" ? t("Sprachaufbau abbrechen") : running ? t("Sprachchat beenden") : t("Sprachchat starten")} aria-pressed={running} data-testid={running ? "button-voice-stop" : "button-voice-start"}>
    {voice.status === "verbindet" ? <Loader2 size={20} className="animate-spin" /> : running ? <MicOff size={20} /> : <AudioLines size={22} />}
  </button>;
}
function VoiceStatus({ voice }: { voice: VoiceSession }) {
  const t = useT();
  const running = voice.aktiv || voice.status === "verbindet";
  if (!running && !voice.fehler && !voice.zeilen.length) return null;
  const label = voice.status === "verbindet" ? t("Verbindung wird aufgebaut …") : voice.status === "spricht" ? t("Lukas spricht") : voice.aktiv ? t("Ich höre dir zu") : t("Sprachchat beendet");
  return <div className="chat-voice-details">
    <div className="chat-voice-status" role="status"><span className={running ? "is-live" : ""} />{voice.fehler || label}</div>
    {voice.zeilen.length > 0 && <details><summary>{t("Gespräch mitlesen")}</summary><div className="chat-voice-transcript">{voice.zeilen.map((line, i) => <p key={i}><strong>{line.role === "user" ? t("Du") : "Lukas"}</strong> {line.text}</p>)}</div></details>}
  </div>;
}

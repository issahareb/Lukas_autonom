// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useState, useRef, useEffect } from "react";
import { Check, Copy, ThumbsUp, ThumbsDown, Loader2 } from "lucide-react";
import { repliedAnswers } from "@/components/clarification";
import { useT } from "@/lib/i18n";

function webLink(part: string) {
  if (!/^https?:\/\//i.test(part) || /[<>"'\\\p{Cc}]/u.test(part)) return null;
  try {
    const url = new URL(part);
    if (url.username || url.password) return null;
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

function renderWithLinks(text: string) {
  return text.split(/(https?:\/\/[^\s]+)/gi).map((part, i) => {
    const href = webLink(part);
    if (!href) return <span key={i}>{part}</span>;
    return <a key={i} href={href} target="_blank" rel="noopener noreferrer" className="text-foreground underline underline-offset-2 break-all hover:opacity-80">
      {part}
    </a>;
  });
}

/** An answer to a card shows only what was answered. */
export function OwnText({ text }: { text: string }) {
  const answers = repliedAnswers(text);
  return <div className="text-[15px] leading-7 whitespace-pre-wrap break-words">
    {answers && answers.length > 1 ? <ol className="frage-erwidert">{answers.map((answer, i) => <li key={i}>{renderWithLinks(answer)}</li>)}</ol> : renderWithLinks(answers?.[0] ?? text)}
  </div>;
}

export function Bubble({
  own,
  timeValue,
  pendingValue,
  copyText,
  onEvaluate,
  children,
}: {
  own: boolean;
  timeValue?: string;
  pendingValue?: boolean;
  copyText?: string;
  onEvaluate?: (positive: boolean, note: string) => Promise<boolean>;
  children: React.ReactNode;
}) {
  const t = useT();
  const [assessed, setAssessed] = useState<"positive" | "negative" | null>(null);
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
      if (await onEvaluate(positive, note)) setAssessed(positive ? "positive" : "negative");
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
              <button type="button" className="chat-copy" onClick={() => score(true)} disabled={savingRating || assessed !== null} aria-pressed={assessed === "positive"} aria-label={t("Good reply")}><ThumbsUp size={13} /></button>
              <button type="button" className="chat-copy" onClick={() => score(false)} disabled={savingRating || assessed !== null} aria-pressed={assessed === "negative"} aria-label={t("Poor reply")}><ThumbsDown size={13} /></button>
            </span>
          )}
          <span role="status">{copyError ? t("Could not copy") : ratingFailed ? t("Rating was not saved. Please try again.") : assessed ? t("Thanks for your feedback") : ""}</span>
        </div>
      )}
    </div>
  );
}

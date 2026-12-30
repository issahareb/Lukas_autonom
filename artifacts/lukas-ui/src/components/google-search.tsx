// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from "react";
import { ExternalLink, Loader2 } from "lucide-react";
import { googleAddress, googleProblem } from "@workspace/lukas-core/agent/google-text";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { apiMessage } from "@/lib/api-message";
import { activeLanguage, useT } from "@/lib/i18n";
import { api } from "@/lib/lukas-api";
import "./google-search.css";

type Rights = { open: boolean; research: boolean };
type Answer = { text: string; sources: { title: string; url: string }[]; suggestions: string; searched: boolean };

/**
 * Searching with Google by hand. The person sees and changes what goes out, and nothing goes out before
 * they tap. The answer of a research lives only in this window: Google does not allow keeping it or
 * giving it to another model, so there is no way from here into the conversation.
 */
export function GoogleSearch({ start, onClose }: { start: string; onClose: () => void }) {
  const t = useT();
  const [text, setText] = useState(start.replace(/\s+/g, " ").trim());
  const [rights, setRights] = useState<Rights | null>(null);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");
  const link = useRef<HTMLAnchorElement>(null);
  const request = useRef<AbortController | null>(null);

  useEffect(() => {
    const stop = new AbortController();
    api<Rights>("/lukas/google", { signal: stop.signal }).then(setRights, () => { if (!stop.signal.aborted) setError(t("Could not check whether Google may be used here.")); });
    return () => { stop.abort(); request.current?.abort(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const problem = googleProblem(text, window.location.hostname);
  const reason = problem === "secret" ? t("This looks like a password or a key. Remove it first.")
    : problem === "internal" ? t("This contains an internal address. Remove it first.")
    : problem === "long" ? t("Shorten the text to 300 characters.") : "";
  const ready = !!rights?.open && !problem && !asking;

  async function research() {
    request.current = new AbortController();
    setAsking(true); setError(""); setAnswer(null);
    try { setAnswer(await api<Answer>("/lukas/google", { method: "POST", body: { frage: text, sprache: activeLanguage() }, signal: request.current.signal })); }
    catch (err) { if (!request.current.signal.aborted) setError(apiMessage((err as Error).message, t)); }
    finally { setAsking(false); }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="google-fenster">
        <DialogTitle>{t("Search with Google")}</DialogTitle>
        <DialogDescription>{t("Google gets only this text, nothing else from the conversation. You can change it.")}</DialogDescription>
        <textarea value={text} rows={2} autoFocus aria-label={t("Search text")} aria-invalid={!!reason} aria-describedby={reason ? "google-grund" : undefined}
          onChange={e => { setText(e.target.value); setAnswer(null); }}
          onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); if (ready) link.current?.click(); } }} />
        {reason && <p id="google-grund" role="alert" className="google-hinweis">{reason}</p>}
        {rights && !rights.open && <p role="alert" className="google-hinweis">{t("This installation works locally only. Searching with Google is switched off.")}</p>}
        {error && <p role="alert" className="google-hinweis">{error}</p>}
        <div className="google-knoepfe">
          {/* A link of its own is never blocked as a pop-up, and it tells Google nothing about this page. */}
          {ready ? <a ref={link} className="google-los" href={googleAddress(text)} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" onClick={onClose}>{t("Open in Google")}<ExternalLink size={16} aria-hidden="true" /></a>
            : <button type="button" className="google-los" disabled>{t("Open in Google")}<ExternalLink size={16} aria-hidden="true" /></button>}
          {rights?.research && <button type="button" className="google-ruhig" disabled={!ready} onClick={() => void research()}>{asking && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}{t("Research with Google")}</button>}
        </div>
        {rights?.research && !answer && <p className="google-klein">{t("The research answers right here and may cost money on the operator’s Google account. It is not saved, and Lukas does not see it.")}</p>}
        {answer && <section className="google-antwort" aria-live="polite" aria-label={t("Answer from Google")}>
          {!answer.searched && <p className="google-hinweis">{t("Google names no source for this. It may be outdated or wrong.")}</p>}
          <p className="google-text">{answer.text}</p>
          {answer.sources.length > 0 && <><h3>{t("Sources")}</h3><ol>{answer.sources.map((source, i) => <li key={i}><a href={source.url} target="_blank" rel="noopener noreferrer">{source.title}</a></li>)}</ol></>}
          {/* Google's own piece of a page, unchanged. It cannot run anything and cannot reach this page. */}
          {answer.suggestions && <iframe title={t("Search suggestions from Google")} sandbox="allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer" srcDoc={`<base target="_blank">${answer.suggestions}`} />}
        </section>}
      </DialogContent>
    </Dialog>
  );
}

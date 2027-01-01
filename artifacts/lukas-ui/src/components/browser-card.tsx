// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import "./browser-card.css";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ArrowLeft, ArrowUp, Check, CornerDownLeft, Delete, Globe, Hand, KeyRound, Loader2, Lock, RotateCw, ArrowRightToLine } from "lucide-react";
import { apiMessage } from "@/lib/api-message";
import { useT } from "@/lib/i18n";
import { KEY_NAMES, mergeView, operateBrowser, queueInput, returnBrowser, siteName, takeBrowser, watchBrowser, type BrowserInput, type BrowserView, type Handover } from "@/lib/browser-view";
import { dropCode, keepCode } from "@/lib/wallet";
import { LukasAvatar } from "./lukas-avatar";
import { Button } from "./ui/button";
import { WalletKeys } from "./wallet-keys";

const picture = (view: BrowserView | null) => view?.bild ? `data:image/jpeg;base64,${view.bild}` : undefined;

/** Look over Lukas' shoulder. Without a browser service, or an open page, there is simply nothing to see. */
function useWatch(session: string, everyMs: number | null) {
  const [view, setView] = useState<BrowserView | null>(null);
  useEffect(() => {
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout>, seen: BrowserView | null = null, failures = 0;
    const look = async () => {
      if (!document.hidden) try {
        seen = mergeView(seen, await watchBrowser(session, seen?.stand, stop.signal)); failures = 0;
        if (!stop.signal.aborted) setView(seen);
      } catch { if (++failures > 2) return; }
      if (everyMs && !stop.signal.aborted) timer = setTimeout(look, everyMs * (failures + 1));
    };
    void look();
    return () => { stop.abort(); clearTimeout(timer); };
  }, [session, everyMs]);
  return view;
}

/** Lukas' browser inside the conversation: live while he works, with the wheel one tap away. */
export function BrowserCard({ sitzung: session, uebergabe: handover, live, onFertig: onDone, onSichtbar: onAppear }: {
  sitzung: string; uebergabe?: Handover | null; live?: boolean; onFertig: () => void; onSichtbar?: () => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const view = useWatch(session, open ? null : live ? 1500 : handover ? 5000 : 20_000);
  const visible = Boolean(handover || view?.offen);
  const appear = useRef(onAppear); appear.current = onAppear;
  useLayoutEffect(() => { if (visible) appear.current?.(); }, [visible]);
  if (!visible) return null;
  const site = siteName(view?.url) || siteName(handover?.seite);
  return (
    <section className="browser-karte" data-bitte={handover ? "" : undefined} aria-label={handover ? t("Lukas needs you in the browser") : t("Lukas' browser")}>
      <div className="browser-kopf">
        {handover ? <span className="browser-zeichen"><Hand aria-hidden="true" /></span> : <span className="browser-punkt" data-live={live || undefined} />}
        <div><h3>{handover ? t("Lukas needs you in the browser") : live ? t("Lukas is working in the browser") : t("The browser is still open")}</h3>
          {handover && <p>{handover.grund}</p>}</div>
      </div>
      <button type="button" className="browser-bild" onClick={() => setOpen(true)} aria-label={t("Take over the browser")}>
        <span className="browser-adresse"><Lock aria-hidden="true" />{site || t("Opens when you take over")}</span>
        {picture(view) ? <img src={picture(view)} alt="" /> : <span className="browser-leer"><Globe aria-hidden="true" /></span>}
      </button>
      <div className="browser-fuss">
        <Button size="sm" variant={handover ? "default" : "secondary"} onClick={() => setOpen(true)}><Hand aria-hidden="true" />{t("Take the wheel")}</Button>
        <p>{t("Lukas waits while you are at the wheel.")}</p>
      </div>
      {open && <BrowserStage session={session} handover={handover} onClose={done => { setOpen(false); if (done) onDone(); }} />}
    </section>
  );
}

/** The browser at full size. Clicks and keys go straight to the page, not to Lukas and not into the chat. */
export function BrowserStage(props: StageProps) {
  return <Dialog.Root open onOpenChange={() => {}}><Dialog.Portal><Dialog.Overlay className="browser-dunkel" data-lukas-overlay="" /><Stage {...props} /></Dialog.Portal></Dialog.Root>;
}

type StageProps = { session: string; handover?: Handover | null; onClose: (done: boolean) => void };
/** Mounts together with its page area, which the first request measures. */
function Stage({ session, handover, onClose }: StageProps) {
  const t = useT(), page = handover?.seite;
  const area = useRef<HTMLDivElement>(null), field = useRef<HTMLInputElement>(null);
  const queue = useRef<BrowserInput[]>([]), sending = useRef(false), closed = useRef(false), press = useRef<{ x: number; y: number; lastY: number; moved: boolean } | null>(null);
  const [view, setView] = useState<BrowserView | null>(null);
  const [error, setError] = useState("");
  const [lost, setLost] = useState(false);
  const [text, setText] = useState("");
  const managed = session.startsWith("cloud-");
  const [address, setAddress] = useState<string | null>(null);
  const [touch, setTouch] = useState<{ x: number; y: number; id: number } | null>(null);
  const [height, setHeight] = useState<number>();
  const [keysOpen, setKeysOpen] = useState(false);
  const focusY = useRef(0);

  const show = useCallback((next: BrowserView) => {
    if (closed.current) return;
    if (next.abgelaufen || (next.offen && next.uebernommen === false)) { setLost(true); return; }
    setView(before => mergeView(before, next));
    setError(next.fehler ? t("The page did not accept that.") : "");
  }, [t]);
  const take = useCallback(async () => {
    const box = area.current!.getBoundingClientRect();
    setError(""); setLost(false);
    try {
      const next = await takeBrowser(session, { breite: Math.round(Math.max(320, box.width)), hoehe: Math.round(Math.max(320, box.height)) });
      if (next.offen === false) setError(t("This browser session is closed."));
      // A fresh session starts on an empty page. The person at the wheel goes where Lukas needs them.
      else if (page && !siteName(next.url)) show(await operateBrowser(session, [{ art: "gehe", url: page }]));
      else show(next);
    } catch (e) { setError(apiMessage((e as Error).message, t)); }
  }, [session, page, show, t]);
  const flush = useCallback(async () => {
    if (sending.current) return;
    sending.current = true;
    while (queue.current.length && !closed.current) {
      const batch = queue.current.splice(0, 50);
      try { show(await operateBrowser(session, batch)); }
      catch (e) { queue.current = []; if (batch.some(input => input.art === "wallet")) dropCode(); setError(apiMessage((e as Error).message, t)); }
    }
    sending.current = false;
  }, [session, show, t]);
  const send = (input: BrowserInput) => { queue.current = queueInput(queue.current, input); void flush(); };

  useEffect(() => {
    closed.current = false;
    void take();
    const giveBack = () => { if (!closed.current) { closed.current = true; void returnBrowser(session).catch(() => {}); } };
    window.addEventListener("pagehide", giveBack);
    return () => { window.removeEventListener("pagehide", giveBack); giveBack(); };
  }, [take, session]);
  // The page may still be loading after a click, so keep looking.
  useEffect(() => {
    if (lost) return;
    const timer = setInterval(() => { if (!sending.current && !document.hidden) void watchBrowser(session, view?.stand).then(next => { if (!sending.current) show(next); }).catch(() => {}); }, 900);
    return () => clearInterval(timer);
  }, [session, view?.stand, lost, show]);
  // The on-screen keyboard covers the lower half. The stage ends above it and keeps the clicked spot in sight.
  useEffect(() => {
    const visible = window.visualViewport;
    if (!visible) return;
    const fit = () => setHeight(visible.height);
    fit(); visible.addEventListener("resize", fit);
    return () => visible.removeEventListener("resize", fit);
  }, []);
  const [shift, setShift] = useState(0);
  useLayoutEffect(() => {
    const box = area.current?.getBoundingClientRect(), full = view?.hoehe ?? 0;
    setShift(box && full > box.height + 4 ? Math.min(full - box.height, Math.max(0, focusY.current * full - box.height / 2)) : 0);
  }, [height, view?.hoehe, view?.feld]);

  const spot = (e: { clientX: number; clientY: number }) => {
    const box = area.current!.querySelector("img")!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)), y: Math.min(1, Math.max(0, (e.clientY - box.top) / box.height)) };
  };
  const down = (e: PointerEvent) => { if (view?.bild && e.button === 0) press.current = { x: e.clientX, y: e.clientY, lastY: e.clientY, moved: false }; };
  const move = (e: PointerEvent) => {
    const p = press.current;
    if (!p || e.pointerType === "mouse") return;
    if (!p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 9) return;
    p.moved = true; send({ art: "scroll", ...spot(e), dx: 0, dy: Math.round((p.lastY - e.clientY) * 1.4) }); p.lastY = e.clientY;
  };
  const up = (e: PointerEvent) => {
    const p = press.current; press.current = null;
    if (!p || p.moved || lost) return;
    const at = spot(e), box = area.current!.getBoundingClientRect();
    focusY.current = at.y; setText("");
    setTouch({ x: e.clientX - box.left, y: e.clientY - box.top, id: Date.now() });
    send({ art: "klick", ...at, doppelt: e.detail === 2 || undefined });
    if (e.pointerType === "mouse") area.current!.focus();
  };
  const keys = (e: KeyboardEvent) => {
    if (e.target !== area.current || e.nativeEvent.isComposing || lost) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") { e.preventDefault(); return send({ art: "taste", taste: "Control+A" }); }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const name = KEY_NAMES[e.key];
    if (name) { e.preventDefault(); e.stopPropagation(); send({ art: "taste", taste: name === "Tab" && e.shiftKey ? "Shift+Tab" : name }); }
    else if (e.key.length === 1) { e.preventDefault(); send({ art: "text", text: e.key }); }
  };
  const wheel = useRef<(e: WheelEvent) => void>(() => {});
  wheel.current = e => { e.preventDefault(); if (view?.bild && !lost) send({ art: "scroll", ...spot(e), dx: Math.round(e.deltaX), dy: Math.round(e.deltaY) }); };
  useEffect(() => { const node = area.current!, on = (e: WheelEvent) => wheel.current(e); node.addEventListener("wheel", on, { passive: false }); return () => node.removeEventListener("wheel", on); }, []);

  const target = view?.feld;
  const finish = (done: boolean) => { closed.current = true; void returnBrowser(session).catch(() => {}).then(() => onClose(done)); };
  const insert = () => { if (!text) return; send({ art: "text", text }); setText(""); };
  return (
    <Dialog.Content className="browser-buehne" style={height ? { height } as CSSProperties : undefined} onEscapeKeyDown={e => e.preventDefault()} onOpenAutoFocus={e => { e.preventDefault(); area.current?.focus(); }}>
      <header className="browser-leiste">
        <button type="button" disabled={managed} onClick={() => send({ art: "zurueck" })} aria-label={t("Previous page")}><ArrowLeft aria-hidden="true" /></button>
        <button type="button" disabled={managed} className="browser-neu" onClick={() => send({ art: "neu" })} aria-label={t("Reload page")}><RotateCw aria-hidden="true" /></button>
        <form onSubmit={e => { e.preventDefault(); if (address?.trim()) send({ art: "gehe", url: address.trim() }); setAddress(null); area.current?.focus(); }}>
          <Lock aria-hidden="true" />
          <input disabled={managed} value={address ?? siteName(view?.url)} aria-label={t("Web address")} inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false}
            onFocus={e => { setAddress(view?.url ?? ""); requestAnimationFrame(() => e.target.select()); }} onBlur={() => setAddress(null)} onChange={e => setAddress(e.target.value)} />
        </form>
        <Button size="sm" onClick={() => finish(true)}><Check aria-hidden="true" />{t("Done")}</Button>
      </header>
      <div className="browser-hinweis">
        <span className="browser-lukas"><LukasAvatar mood="listening" /></span>
        <div><Dialog.Title>{handover?.grund ?? t("You have the wheel")}</Dialog.Title>
          <Dialog.Description>{t("Lukas waits. Passwords you type here never reach him.")}</Dialog.Description></div>
      </div>
      <div ref={area} className="browser-flaeche" tabIndex={0} role="application" aria-label={t("Browser page")} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { press.current = null; }}
        onKeyDown={keys} onPaste={e => { if (e.target === area.current) { const pasted = e.clipboardData.getData("text"); if (pasted) { e.preventDefault(); send({ art: "text", text: pasted.slice(0, 5000) }); } } }}>
        {picture(view) ? <img src={picture(view)} alt="" draggable={false} style={{ transform: `translateY(${-shift}px)` }} /> : <span className="browser-laedt">{error ? null : <Loader2 aria-hidden="true" />}{error || t("Opening the browser …")}</span>}
        {touch && <i key={touch.id} className="browser-tipp" style={{ left: touch.x, top: touch.y }} />}
        {lost && <div className="browser-pause"><p>{t("Nothing happened for a while, so Lukas may continue.")}</p><Button onClick={() => void take()}><Hand aria-hidden="true" />{t("Take over again")}</Button></div>}
      </div>
      {error && picture(view) && <p role="alert" className="browser-fehler">{error}</p>}
      {keysOpen && <WalletKeys seite={view?.url && URL.canParse(view.url) ? new URL(view.url).hostname : ""} geheim={target?.geheim} onZu={() => setKeysOpen(false)} onEinsetzen={(id, feld, code) => { keepCode(code); setText(""); setKeysOpen(false); send({ art: "wallet", id, feld, code }); }} />}
      <footer className="browser-tasten" data-feld={target ? "" : undefined}>
        {target?.optionen ? (
          <select value={target.gewaehlt} aria-label={target.name || t("Choose")} onChange={e => send({ art: "waehle", index: Number(e.target.value) })}>
            {target.optionen.map((option, i) => <option key={i} value={i}>{option}</option>)}
          </select>
        ) : (
          <form onSubmit={e => { e.preventDefault(); insert(); }}>
            <input ref={field} value={text} onChange={e => setText(e.target.value)} disabled={!target || lost} type={target?.geheim ? "password" : "text"}
              inputMode={target?.art === "email" ? "email" : target?.art === "tel" ? "tel" : target?.art === "number" || handover?.art === "code" ? "numeric" : "text"}
              autoComplete={handover?.art === "code" ? "one-time-code" : "off"} autoCapitalize="none" autoCorrect="off" spellCheck={false} data-1p-ignore data-lpignore="true"
              placeholder={target ? target.name || t("Type here") : t("Tap a field first")} aria-label={target?.name || t("Text for the page")} />
            {text && <button type="submit" aria-label={t("Enter text")}><ArrowUp aria-hidden="true" /></button>}
          </form>
        )}
        <button type="button" onClick={() => setKeysOpen(!keysOpen)} disabled={managed || !target || lost} aria-expanded={keysOpen} aria-label={t("From the wallet")}><KeyRound aria-hidden="true" /></button>
        <button type="button" onClick={() => send({ art: "taste", taste: "Backspace" })} aria-label={t("Delete a character")}><Delete aria-hidden="true" /></button>
        <button type="button" onClick={() => { insert(); send({ art: "taste", taste: "Tab" }); }} aria-label={t("Next field")}><ArrowRightToLine aria-hidden="true" /></button>
        <button type="button" className="browser-enter" onClick={() => { insert(); send({ art: "taste", taste: "Enter" }); }}><CornerDownLeft aria-hidden="true" />{t("Enter")}</button>
      </footer>
    </Dialog.Content>
  );
}

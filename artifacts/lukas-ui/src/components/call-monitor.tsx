// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { listenToCall } from "@/lib/phone-listener";
import { useT } from "@/lib/i18n";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { activatePhonePlayback, PhoneAudio } from "@/lib/phone-audio";
import { PhoneHint } from "./phone-notice";

export function LiveMonitor({ id, aktiv: activeValue, zustimmung: consent }: { id: number; aktiv: boolean; zustimmung: boolean }) {
  const t = useT();
  const session = useRef<{ id: number; cancel: () => void; player: PhoneAudio; freigeben: () => void } | null>(null);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState("");
  const [level, setLevel] = useState(0);
  const stop = () => { const current = session.current; session.current = null; current?.cancel(); current?.player.close(); current?.freigeben(); };
  useEffect(() => () => stop(), []);
  useEffect(() => {
    if (!running) { setLevel(0); return; }
    const timer = window.setInterval(() => setLevel(session.current?.player.pegel() ?? 0), 200);
    return () => window.clearInterval(timer);
  }, [running]);
  useEffect(() => {
    if (session.current && (!activeValue || !consent || session.current.id !== id)) { stop(); setRunning(false); setStatus(t("Listening ended.")); }
  }, [activeValue, consent, id]);
  const startValue = () => {
    stop();
    const approve = activatePhonePlayback();
    let context: AudioContext | undefined;
    try {
      const Audio = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Audio) { approve(); setStatus(t("This browser does not support live playback.")); return; }
      context = new Audio();
      const player = new PhoneAudio(context);
      const unlock = context.createBufferSource();
      unlock.buffer = context.createBuffer(1, 1, context.sampleRate);
      unlock.connect(context.destination);
      unlock.onended = () => unlock.disconnect();
      unlock.start();
      const cancel = listenToCall(id, context, player, t, setStatus, message => {
        stop(); setRunning(false); setStatus(message);
      });
      session.current = { id, player, cancel, freigeben: approve };
      setRunning(true);
    } catch {
      void context?.close().catch(() => {});
      approve();
      setStatus(t("Playback did not start. Tap again."));
    }
  };
  if (!consent) return activeValue ? <div className="w-full space-y-2"><p className="text-xs text-muted-foreground">{t("Record the contact’s written consent before the next call to enable live listening.")}</p><PhoneHint id={id} onRecording={() => {}} /></div> : null;
  if (!activeValue && !status) return null;
  return <div className="w-full space-y-2">
    {activeValue && <Button variant={running ? "outline" : "secondary"} size="sm" onClick={running
      ? () => { stop(); setRunning(false); setStatus(t("Listening stopped. The call is still in progress.")); }
      : startValue}>{running ? t("Stop listening") : t("Listen live")}</Button>}
    {activeValue && <PhoneHint id={id} onRecording={active => session.current?.player.mute(active)} />}
    {status && <p role="status" className="text-xs text-muted-foreground">{status}</p>}
    {running && <div className="flex items-center gap-2 text-xs text-muted-foreground">
      <span>{t("Audio level")}</span><progress aria-label={t("Audio level")} max={1} value={level} className="h-2 w-28 accent-primary" />
    </div>}
  </div>;
}

// Preserve the existing module API for consumers.
export { LiveMonitor as LiveMithoeren };

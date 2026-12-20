// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "@/lib/api-message";
import { useT } from "@/lib/i18n";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { aktiviereTelefonWiedergabe as activatePhonePlayback, TelefonAudio as PhoneAudio } from "@/lib/phone-audio";
import { TelefonHinweis as PhoneHint } from "./phone-notice";
const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

function LiveMonitor({ id, aktiv: activeValue, zustimmung: consent }: { id: number; aktiv: boolean; zustimmung: boolean }) {
  const t = useT();
  const session = useRef<{ controller: AbortController; player: PhoneAudio; freigeben: () => void } | null>(null);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState("");
  const [level, setLevel] = useState(0);
  const stop = () => { const current = session.current; session.current = null; current?.controller.abort(); current?.player.close(); current?.freigeben(); };
  useEffect(() => () => stop(), []);
  useEffect(() => {
    if (!running) { setLevel(0); return; }
    const timer = window.setInterval(() => setLevel(session.current?.player.pegel() ?? 0), 200);
    return () => window.clearInterval(timer);
  }, [running]);
  useEffect(() => {
    if ((!activeValue || !consent) && session.current) { stop(); setRunning(false); setStatus(t("Listening ended.")); }
  }, [activeValue, consent]);
  useEffect(() => {
    const changed = () => {
      if (document.hidden && session.current) { stop(); setRunning(false); setStatus(t("Listening paused. Restart to continue and keep this page open.")); }
    };
    document.addEventListener("visibilitychange", changed);
    return () => document.removeEventListener("visibilitychange", changed);
  }, []);

  const startValue = async () => {
    stop(); setStatus(t("Waiting for call audio …")); setRunning(true);
    let current: typeof session.current = null;
    const approve = activatePhonePlayback();
    try {
      const Audio = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Audio) throw new Error(t("This browser does not support live playback."));
      const context = new Audio();
      const player = new PhoneAudio(context), controller = new AbortController();
      current = { player, controller, freigeben: approve }; session.current = current;
      // Resume synchronously from the tap, before fetch: required for iPhone Safari.
      const resumed = context.resume();
      const unlock = context.createBufferSource();
      unlock.buffer = context.createBuffer(1, 1, context.sampleRate); unlock.connect(context.destination);
      unlock.onended = () => unlock.disconnect(); unlock.start();
      await resumed;
      if (controller.signal.aborted) return;
      if (context.state !== "running") throw new Error(t("Playback did not start. Tap again."));
      context.onstatechange = () => {
        if (context.state !== "running" && session.current === current) {
          stop(); setRunning(false); setStatus(t("Playback interrupted. Restart to resume."));
        }
      };
      const token = localStorage.getItem("lukas_token");
      const response = await fetch(`${BASE}/api/lukas/telefon/anrufe/${id}/live-ticket`, {
        method: "POST", headers: token ? { Authorization: `Bearer ${token}` } : {}, signal: controller.signal,
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || t("Could not connect to live call audio."));
      if (controller.signal.aborted) return;
      const url = new URL(`${BASE}/api/telefon/live-player`, window.location.href);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      url.searchParams.set("ticket", result.ticket);
      await new Promise<void>((resolve, reject) => {
        const socket = new WebSocket(url);
        let ended = false;
        const timeout = window.setTimeout(() => { socket.close(); reject(new Error(t("The audio stream is unresponsive. Try starting it again."))); }, 10000);
        // Waiting/heartbeat messages prove a connection, not arriving audio.
        // Only real playable frames renew the separate audio deadline.
        let audioDeadline = window.setTimeout(() => {
          cleanup(); socket.close(); reject(new Error(t("Connected, but no call audio arrived for 15 seconds. Please reconnect. The call is still in progress.")));
        }, 15000);
        const cleanup = () => { window.clearTimeout(timeout); window.clearTimeout(audioDeadline); controller.signal.removeEventListener("abort", abort); };
        const abort = () => { cleanup(); socket.close(); resolve(); };
        controller.signal.addEventListener("abort", abort, { once: true });
        socket.onmessage = event => {
          if (controller.signal.aborted) return;
          window.clearTimeout(timeout);
          try {
            const data = JSON.parse(event.data);
            if (data.type === "format") { player.format(data.codec, data.streamId); setStatus(t("Audio stream connected …")); }
            else if (data.type === "audio") {
              if (player.play(data)) {
                setStatus(t("Receiving call audio"));
                window.clearTimeout(audioDeadline);
                audioDeadline = window.setTimeout(() => {
                  cleanup(); socket.close(); reject(new Error(t("No new audio for 15 seconds. Please reconnect. The call is still in progress.")));
                }, 15000);
              }
            } else if (data.type === "waiting") setStatus(data.message ? apiMessage(data.message, t) : t("Waiting for call audio …"));
            else if (data.type === "end") { ended = true; setStatus(apiMessage(data.message, t)); socket.close(); }
          } catch { cleanup(); socket.close(); reject(new Error(t("Invalid audio stream."))); }
        };
        socket.onerror = () => { cleanup(); socket.close(); reject(new Error(t("Live connection failed. Try starting it again."))); };
        socket.onclose = () => { cleanup(); ended || controller.signal.aborted ? resolve() : reject(new Error(t("Live connection interrupted. Restart to resume."))); };
      });
    } catch (err) {
      if (!current?.controller.signal.aborted) setStatus(err instanceof Error ? apiMessage(err.message, t) : t("Live listening is currently unavailable."));
    } finally {
      if (session.current === current) { stop(); setRunning(false); }
      if (!current) approve();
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

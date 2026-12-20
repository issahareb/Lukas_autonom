// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "@/lib/api-message";
import { useT } from "@/lib/i18n";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { aktiviereTelefonWiedergabe, TelefonAudio } from "@/lib/telefon-audio";
import { TelefonHinweis } from "./telefon-hinweis";
const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

export function LiveMithoeren({ id, aktiv, zustimmung }: { id: number; aktiv: boolean; zustimmung: boolean }) {
  const t = useT();
  const session = useRef<{ controller: AbortController; player: TelefonAudio; freigeben: () => void } | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const [status, setStatus] = useState("");
  const [pegel, setPegel] = useState(0);
  const stop = () => { const current = session.current; session.current = null; current?.controller.abort(); current?.player.close(); current?.freigeben(); };
  useEffect(() => () => stop(), []);
  useEffect(() => {
    if (!laeuft) { setPegel(0); return; }
    const timer = window.setInterval(() => setPegel(session.current?.player.pegel() ?? 0), 200);
    return () => window.clearInterval(timer);
  }, [laeuft]);
  useEffect(() => {
    if ((!aktiv || !zustimmung) && session.current) { stop(); setLaeuft(false); setStatus(t("Listening ended.")); }
  }, [aktiv, zustimmung]);
  useEffect(() => {
    const changed = () => {
      if (document.hidden && session.current) { stop(); setLaeuft(false); setStatus(t("Listening paused. Restart to continue and keep this page open.")); }
    };
    document.addEventListener("visibilitychange", changed);
    return () => document.removeEventListener("visibilitychange", changed);
  }, []);

  const starten = async () => {
    stop(); setStatus(t("Waiting for call audio …")); setLaeuft(true);
    let current: typeof session.current = null;
    const freigeben = aktiviereTelefonWiedergabe();
    try {
      const Audio = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Audio) throw new Error(t("This browser does not support live playback."));
      const context = new Audio();
      const player = new TelefonAudio(context), controller = new AbortController();
      current = { player, controller, freigeben }; session.current = current;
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
          stop(); setLaeuft(false); setStatus(t("Playback interrupted. Restart to resume."));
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
      if (session.current === current) { stop(); setLaeuft(false); }
      if (!current) freigeben();
    }
  };
  if (!zustimmung) return aktiv ? <div className="w-full space-y-2"><p className="text-xs text-muted-foreground">{t("Record the contact’s written consent before the next call to enable live listening.")}</p><TelefonHinweis id={id} onRecording={() => {}} /></div> : null;
  if (!aktiv && !status) return null;
  return <div className="w-full space-y-2">
    {aktiv && <Button variant={laeuft ? "outline" : "secondary"} size="sm" onClick={laeuft
      ? () => { stop(); setLaeuft(false); setStatus(t("Listening stopped. The call is still in progress.")); }
      : starten}>{laeuft ? t("Stop listening") : t("Listen live")}</Button>}
    {aktiv && <TelefonHinweis id={id} onRecording={active => session.current?.player.mute(active)} />}
    {status && <p role="status" className="text-xs text-muted-foreground">{status}</p>}
    {laeuft && <div className="flex items-center gap-2 text-xs text-muted-foreground">
      <span>{t("Audio level")}</span><progress aria-label={t("Audio level")} max={1} value={pegel} className="h-2 w-28 accent-primary" />
    </div>}
  </div>;
}

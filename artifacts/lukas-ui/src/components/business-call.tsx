// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { BusinessReplay } from "./business-replay";
import { useCallback, useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n";
import { activatePhonePlayback, PhoneAudio } from "@/lib/phone-audio";
import { Button } from "@/components/ui/button";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

export function BusinessCall() {
  const t = useT();
  const active = useRef<AbortController | null>(null);
  const [status, setStatus] = useState("");
  const [running, setRunning] = useState(false);
  const resumeAudio = useRef<(() => void) | null>(null);
  const [paused, setPaused] = useState(false);
  const [recording, setRecording] = useState(false);
  const onRecording = useCallback((active: boolean) => {
    setRecording(active);
    if (active) setStatus("");
  }, []);
  useEffect(() => {
    const stop = () => { active.current?.abort(); setStatus(""); };
    window.addEventListener("pagehide", stop);
    return () => { window.removeEventListener("pagehide", stop); stop(); };
  }, []);

  async function listen(testOnly = false) {
    const control = new AbortController();
    active.current = control;
    setRunning(true);
    setStatus(testOnly ? t("Playing a short local test tone.") : t("Connecting to the private receiver…"));
    const release = activatePhonePlayback();
    let player: PhoneAudio | undefined;
    let context: AudioContext | undefined;
    const resume = () => {
      if (!context || control.signal.aborted || document.hidden || context.state === "running") return;
      void context.resume().then(syncState, syncState);
    };
    function syncState() {
      if (!control.signal.aborted) setPaused(context?.state !== "running");
    }
    control.signal.onabort = () => {
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("pageshow", resume);
      if (context) context.onstatechange = null;
      resumeAudio.current = null;
      setPaused(false);
      active.current = null;
      if (player) player.close();
      else void context?.close();
      release();
      setRunning(false);
    };
    try {
      const Audio = window.AudioContext ?? (window as any).webkitAudioContext;
      const audio: AudioContext = context = new Audio();
      player = new PhoneAudio(audio);
      await audio.resume();
      if (audio.state !== "running" || control.signal.aborted) throw Error();
      if (testOnly) {
        // A quiet 500 Hz G.711 test through the same decoder, gain and output.
        // No API request, microphone, caller audio, or receiver reservation.
        const cycle = String.fromCharCode(255,195,186,178,176,178,186,195,127,67,58,50,48,50,58,67);
        player.format("PCMU", "test");
        if (!player.play({streamId:"test", track:"inbound", chunk:1, timestamp:0, payload:btoa(cycle.repeat(250))})) throw Error();
        await new Promise(resolve => setTimeout(resolve, player!.queuedMs() + 80));
        if (!control.signal.aborted) setStatus(t("Sound test finished. No call was requested."));
        return;
      }
      const token = localStorage.getItem("lukas_token");
      if (!token) throw Error();
      // Safari can interrupt Web Audio while the same HTTP receiver stays alive.
      // Resume that context only. Never arm a second call or replay missed audio.
      resumeAudio.current = resume;
      audio.onstatechange = syncState;
      document.addEventListener("visibilitychange", resume);
      window.addEventListener("pageshow", resume);
      const response = await fetch(BASE + "/api/lukas/telefon/business-call", {
        method: "POST", cache: "no-store", signal: control.signal, headers: { Authorization: "Bearer " + token },
      });
      if (control.signal.aborted) return;
      if (response.status === 409) {
        setStatus(t("Another reception or recording is still active."));
        return;
      }
      if (!response.ok || !response.body) throw Error();
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let pending = "";
      let heardSignal = false, receivedSamples = false;
      while (true) {
        const { value, done } = await reader.read();
        if (control.signal.aborted) return;
        if (done) throw Error();
        pending += decoder.decode(value, { stream: true });
        const lines = pending.split("\n");
        pending = lines.pop()!;
        for (const line of lines) {
          const event = JSON.parse(line);
          if (event.type === "ready") setStatus(t("Ready for 90 seconds. Request the Apple call now."));
          if (event.type === "format") {
            player.format(event.codec, event.streamId);
            setStatus(t("Connected. Waiting for audio."));
          }
          if (event.type === "audio") {
            if (audio.state !== "running") {
              syncState();
              continue;
            }
            // Pace batched HTTP frames so the player's one-second backlog guard
            // never flushes the beginning of a burst of ordinary 20 ms frames.
            const queued = player.queuedMs();
            if (queued > 650) {
              await new Promise(resolve => setTimeout(resolve, queued - 300));
              if (control.signal.aborted) return;
            }
            if (player.play(event) && !heardSignal) {
              receivedSamples = true;
              if (player.pegel() > 0.001) {
                heardSignal = true;
                setStatus(t("Audio signal received."));
              }
            }
          }
          if (event.type === "end") {
            if (event.reason === "expired") setStatus(t("Time expired. No call received."));
            else if (event.reason === "done" || event.reason === "limit") {
              const tail = player.queuedMs();
              if (tail > 0) await new Promise(resolve => setTimeout(resolve, tail + 80));
              if (control.signal.aborted) return;
              if (receivedSamples && !heardSignal) setStatus(t("Call ended. The incoming audio was silent or very quiet."));
              else setStatus(t("Private call ended."));
            } else throw Error();
            return;
          }
        }
      }
    } catch {
      if (!control.signal.aborted) setStatus(testOnly ? t("Could not start the test tone.")
        : t("Private reception unavailable or interrupted. Check before trying again."));
    } finally { control.abort(); }
  }

  return <section className="space-y-2 rounded-xl border p-4">
    <h3 className="font-medium">{t("Verify your business number with Apple")}</h3>
    {!recording && <>
      <p className="text-sm text-muted-foreground">{t("Live only, without recording. Keep this page open for up to 60 seconds of audio. Caller identity is unverified. Carrier charges may apply.")}</p>
      <Button variant="outline" onClick={running ? () => { active.current?.abort(); setStatus(""); } : () => listen()}>
        {running ? t("End private reception") : t("Listen once for 90 seconds")}
      </Button>
      {!running && <Button variant="outline" onClick={() => listen(true)}>{t("Test live audio without a call")}</Button>}
      {paused && <Button onClick={() => resumeAudio.current?.()}>{t("Resume live audio")}</Button>}
      {paused ? <p role="status" className="text-sm">{t("Audio paused. Tap to resume the current call.")}</p>
        : status && <p role="status" className="text-sm">{status}</p>}
    </>}
    <BusinessReplay live={running} onRecording={onRecording} />
  </section>;
}

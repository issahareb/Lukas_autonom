// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { BusinessReplay } from "./business-replay";
import { useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n";
import { activatePhonePlayback, PhoneAudio } from "@/lib/phone-audio";
import { Button } from "@/components/ui/button";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

export function BusinessCall() {
  const t = useT();
  const active = useRef<AbortController | null>(null);
  const [status, setStatus] = useState("");
  const [running, setRunning] = useState(false);
  useEffect(() => {
    const stop = () => { active.current?.abort(); setStatus(""); };
    window.addEventListener("pagehide", stop);
    return () => { window.removeEventListener("pagehide", stop); stop(); };
  }, []);

  async function listen() {
    const control = new AbortController();
    active.current = control;
    setRunning(true);
    setStatus(t("Connecting to the private receiver…"));
    const release = activatePhonePlayback();
    let player: PhoneAudio | undefined;
    let context: AudioContext | undefined;
    control.signal.onabort = () => {
      active.current = null;
      if (player) player.close();
      else void context?.close();
      release();
      setRunning(false);
    };
    try {
      const token = localStorage.getItem("lukas_token");
      if (!token) throw Error();
      const Audio = window.AudioContext ?? (window as any).webkitAudioContext;
      const audio: AudioContext = context = new Audio();
      player = new PhoneAudio(audio);
      await audio.resume();
      if (audio.state !== "running" || control.signal.aborted) throw Error();
      const response = await fetch(BASE + "/api/lukas/telefon/business-call", {
        method: "POST", cache: "no-store", signal: control.signal, headers: { Authorization: "Bearer " + token },
      });
      if (!response.ok || !response.body) throw Error();
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let pending = "";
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
            if (audio.state !== "running") throw Error();
            player.play(event);
            if (player.pegel() > 0.001) setStatus(t("Audio signal received."));
          }
          if (event.type === "end") {
            if (event.reason === "expired") setStatus(t("Time expired. No call received."));
            else if (event.reason === "done" || event.reason === "limit") {
              await new Promise(resolve => setTimeout(resolve, 450));
              if (!control.signal.aborted) setStatus(t("Private call ended."));
            } else throw Error();
            return;
          }
        }
      }
    } catch {
      if (!control.signal.aborted) setStatus(t("Private reception unavailable or interrupted. Check before trying again."));
    } finally { control.abort(); }
  }

  return <section className="space-y-2 rounded-xl border p-4">
    <h3 className="font-medium">{t("Verify your business number with Apple")}</h3>
    <p className="text-sm text-muted-foreground">{t("The next caller will be connected for up to 60 seconds. Caller identity is unverified. Keep this page open. Carrier charges may apply.")}</p>
    <Button variant="outline" onClick={running ? () => { active.current?.abort(); setStatus(""); } : listen}>
      {running ? t("End private reception") : t("Listen once for 90 seconds")}
    </Button>
    {status && <p role="status" className="text-sm">{status}</p>}
    <BusinessReplay live={running} />
  </section>;
}

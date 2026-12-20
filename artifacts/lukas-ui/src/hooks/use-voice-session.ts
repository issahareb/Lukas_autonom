// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "@/lib/api-message";
import { t as translate, useT } from "@/lib/i18n";
import { useCallback, useEffect, useRef, useState } from "react";
import { useMeldeLukasZustand as useReportLukasState } from "@/lib/lukas-state";

type VoiceStatus = "aus" | "verbindet" | "bereit" | "hoert" | "spricht" | "fehler";
type ConversationLine = { role: "user" | "assistant"; text: string };
type Section = ConversationLine & { start: number; ende: number };
type Session = {
  peer?: RTCPeerConnection; channel?: RTCDataChannel; mikro?: MediaStream;
  audio?: HTMLAudioElement; messung?: AudioContext;
  messTimer?: ReturnType<typeof setInterval>;
  startTimer?: ReturnType<typeof setTimeout>; netzTimer?: ReturnType<typeof setTimeout>;
  iceAbbrechen?: () => void; sessionId?: string; closeToken?: string;
  schliessenGesendet?: boolean; geschlossen: boolean; bereit: boolean;
  token: string | null; zeilen: Section[]; events: Set<string>;
};
const header = (token: string | null): Record<string, string> => ({
  "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}),
});
function serverClose(s: Session) {
  if (!s.sessionId || !s.closeToken || s.schliessenGesendet) return;
  s.schliessenGesendet = true;
  void fetch("/api/lukas/live-session/" + encodeURIComponent(s.sessionId) + "/close", {
    method: "POST", credentials: "same-origin", headers: header(s.token),
    body: JSON.stringify({ closeToken: s.closeToken }), keepalive: true,
  }).catch(() => { /* Der Server begrenzt auch verwaiste Sitzungen. */ });
}
function cleanUp(s: Session) {
  if (s.geschlossen) return;
  s.geschlossen = true;
  clearTimeout(s.startTimer); clearTimeout(s.netzTimer); clearInterval(s.messTimer);
  s.iceAbbrechen?.();
  try {
    if (s.bereit && s.channel?.readyState === "open") s.channel.send(JSON.stringify({ type: "session.close" }));
  } catch { /* Die HTTP-Schließung bleibt als zweiter Weg. */ }
  serverClose(s);
  s.mikro?.getTracks().forEach((track) => track.stop());
  s.channel?.close(); s.peer?.close();
  if (s.audio) { s.audio.pause(); s.audio.srcObject = null; s.audio.remove(); }
  void s.messung?.close().catch(() => {});
}
function iceCollect(s: Session, peer: RTCPeerConnection): Promise<void> {
  if (peer.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve, reject) => {
    const done = (err?: Error) => {
      clearTimeout(timer);
      peer.removeEventListener("icegatheringstatechange", change);
      s.iceAbbrechen = undefined;
      err ? reject(err) : resolve();
    };
    const change = () => { if (peer.iceGatheringState === "complete") done(); };
    const timer = setTimeout(() => done(new Error(translate("Could not connect to voice chat."))), 10_000);
    s.iceAbbrechen = () => done(new Error(translate("Voice connection canceled.")));
    peer.addEventListener("icegatheringstatechange", change);
    change();
  });
}
/** Live delivers fragments, not finished turns, and the gap only groups the display. */
function transcript(s: Session, event: Record<string, unknown>): ConversationLine[] | null {
  if (typeof event.delta !== "string" || !event.delta) return null;
  if (typeof event.start_ms !== "number" || !Number.isFinite(event.start_ms) ||
      typeof event.end_ms !== "number" || !Number.isFinite(event.end_ms)) return null;
  if (typeof event.event_id === "string") {
    if (s.events.has(event.event_id)) return null;
    s.events.add(event.event_id);
    if (s.events.size > 5000) s.events.delete(s.events.values().next().value!);
  }
  const role = event.type === "session.input_transcript.delta" ? "user" : "assistant";
  const last = [...s.zeilen].reverse().find((z) => z.role === role);
  if (last && event.start_ms >= last.start && event.start_ms - last.ende <= 750) {
    last.text += event.delta;
    last.ende = Math.max(last.ende, event.end_ms);
  } else s.zeilen.push({ role, text: event.delta, start: event.start_ms, ende: event.end_ms });
  s.zeilen.sort((a, b) => a.start - b.start);
  if (s.zeilen.length > 200) s.zeilen.splice(0, s.zeilen.length - 200);
  return s.zeilen.map(({ role: r, text }) => ({ role: r, text }));
}
/** GPT Live: SDP via our protected API, audio directly via WebRTC. */
function useVoiceSession() {
  const t = useT();
  const [status, setStatus] = useState<VoiceStatus>("aus");
  useReportLukasState("sprache", status === "spricht" ? "speaking" : status === "hoert" ? "listening" : status === "verbindet" ? "thinking" : "idle");
  const [errorValue, setError] = useState<string | null>(null);
  const [lines, setLines] = useState<ConversationLine[]>([]);
  const [microphone, setMicrophone] = useState<MediaStream | null>(null);
  const [output, setOutput] = useState<HTMLAudioElement | null>(null);
  const activeRef = useRef<Session | null>(null);
  const end = useCallback(() => {
    const s = activeRef.current;
    activeRef.current = null;
    if (s) cleanUp(s);
    setMicrophone(null); setOutput(null); setStatus("aus");
  }, []);
  useEffect(() => {
    window.addEventListener("pagehide", end);
    return () => {
      window.removeEventListener("pagehide", end);
      const s = activeRef.current;
      activeRef.current = null;
      if (s) cleanUp(s);
    };
  }, [end]);
  const startValue = useCallback(async () => {
    if (activeRef.current) return;
    const s: Session = { geschlossen: false, bereit: false, token: localStorage.getItem("lukas_token"), zeilen: [], events: new Set() };
    activeRef.current = s;
    const currentValue = () => activeRef.current === s && !s.geschlossen;
    const failed = (text: string) => {
      if (!currentValue()) return;
      activeRef.current = null;
      cleanUp(s);
      setMicrophone(null); setOutput(null); setStatus("fehler"); setError(text);
    };
    setStatus("verbindet"); setError(null); setLines([]);
    s.startTimer = setTimeout(() => failed(t("Voice connection timed out. Please try again.")), 45_000);
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === "undefined")
        throw new Error(t("This browser does not support voice chat. Use a current browser with microphone access."));
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (!currentValue()) { stream.getTracks().forEach((track) => track.stop()); return; }
      s.mikro = stream; setMicrophone(stream);
      const audio = document.createElement("audio");
      audio.autoplay = true; audio.setAttribute("playsinline", ""); audio.style.display = "none";
      document.body.appendChild(audio); s.audio = audio;
      const peer = s.peer = new RTCPeerConnection();
      for (const track of stream.getAudioTracks()) {
        // Leave it open: GPT Live listens and speaks at the same time.
        peer.addTrack(track, stream);
        track.addEventListener("ended", () => failed(t("Microphone access ended.")));
      }
      peer.addEventListener("track", (event) => {
        if (!currentValue()) return;
        const remote = event.streams[0] ?? new MediaStream([event.track]);
        audio.srcObject = remote; setOutput(audio);
        void audio.play().catch(() => failed(t("Audio playback was blocked. Select “Speak” to restart voice chat.")));
        if (s.messung) return;
        try {
          const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
          if (!Ctor) return;
          const ctx = s.messung = new Ctor();
          const analyser = ctx.createAnalyser(); analyser.fftSize = 512;
          ctx.createMediaStreamSource(remote).connect(analyser);
          const dataValue = new Uint8Array(analyser.fftSize);
          let latestLoud = -Infinity;
          if (ctx.state === "suspended") void ctx.resume().catch(() => {});
          s.messTimer = setInterval(() => {
            if (!currentValue() || !s.bereit) return;
            analyser.getByteTimeDomainData(dataValue);
            const rms = Math.sqrt(dataValue.reduce((sum, value) => sum + ((value - 128) / 128) ** 2, 0) / dataValue.length);
            if (rms > 0.012) latestLoud = Date.now();
            setStatus(Date.now() - latestLoud < 300 ? "spricht" : "hoert");
          }, 100);
        } catch { /* Pegelmessung darf die Audioverbindung nicht unterbrechen. */ }
      });
      peer.addEventListener("connectionstatechange", () => {
        if (!currentValue()) return;
        clearTimeout(s.netzTimer);
        if (peer.connectionState === "failed" || peer.connectionState === "closed") failed(t("Voice connection interrupted."));
        else if (peer.connectionState === "disconnected") s.netzTimer = setTimeout(() => failed(t("Voice connection interrupted.")), 5000);
      });
      const channel = s.channel = peer.createDataChannel("oai-events");
      channel.addEventListener("close", () => failed(t("Voice connection ended.")));
      channel.addEventListener("error", () => failed(t("Voice connection failed.")));
      channel.addEventListener("message", ({ data }) => {
        if (!currentValue() || typeof data !== "string") return;
        let event: Record<string, unknown>;
        try { event = JSON.parse(data); } catch { return; }
        if (!event || typeof event !== "object") return;
        if (event.type === "session.started") {
          s.bereit = true; clearTimeout(s.startTimer); setStatus("hoert");
        } else if (event.type === "session.input_transcript.delta" || event.type === "session.output_transcript.delta") {
          const newValue = transcript(s, event); if (newValue) setLines(newValue);
        } else if (event.type === "session.closed") end();
        else if (event.type === "error") {
          const detail = event.error as { message?: unknown } | undefined;
          failed(typeof detail?.message === "string" ? detail.message.slice(0, 500) : t("The voice session reported an error."));
        }
      });
      await peer.setLocalDescription(await peer.createOffer());
      if (!currentValue()) return;
      await iceCollect(s, peer);
      if (!currentValue()) return;
      const offer = peer.localDescription?.sdp;
      if (!offer) throw new Error(t("Could not create a voice connection offer."));
      const response = await fetch("/api/lukas/live-session", {
        method: "POST", credentials: "same-origin", headers: header(s.token),
        body: JSON.stringify({ sdp: offer }), signal: AbortSignal.timeout(45_000),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.detail || body?.error || ("HTTP " + response.status));
      if (typeof body?.sessionId === "string") s.sessionId = body.sessionId;
      if (typeof body?.closeToken === "string") s.closeToken = body.closeToken;
      if (!currentValue()) { serverClose(s); return; }
      if (typeof body?.sdp !== "string" || !body.sdp || !s.sessionId || !s.closeToken)
        throw new Error(t("The server returned an invalid voice connection."));
      await peer.setRemoteDescription({ type: "answer", sdp: body.sdp });
    } catch (err) { failed(err instanceof Error ? apiMessage(err.message, t) : t("Could not start the voice connection.")); }
  }, [end]);
  const active = status === "bereit" || status === "hoert" || status === "spricht";
  return { status, fehler: errorValue, zeilen: lines, mikro: microphone, ausgabe: output, aktiv: active, starten: startValue, beenden: end };
}

// Preserve the existing module API for consumers.
export type { VoiceStatus as SprachStatus };
export type { ConversationLine as Gespraechszeile };
export { useVoiceSession as useSprachsitzung };

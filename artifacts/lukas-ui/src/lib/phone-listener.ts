// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "./api-message";
import { PhoneAudio } from "./phone-audio";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

/** One explicit listening request. Never redial the call or reuse an owner ticket. */
export function listenToCall(id: number, context: AudioContext, player: PhoneAudio,
  t: (key: string) => string, status: (text: string) => void, finish: (text: string) => void) {
  let stopped = false, paused = false, retries = 0;
  let attempt: AbortController | undefined;
  let retryTimer: number | undefined, deadline: number | undefined;
  const disconnect = () => {
    window.clearTimeout(retryTimer);
    window.clearTimeout(deadline);
    attempt?.abort();
    attempt = undefined;
    player.reset();
  };
  const retry = () => {
    disconnect();
    if (retries >= 3) return finish(t("Live connection interrupted. Restart to resume."));
    status(t("Reconnecting to call audio …"));
    retryTimer = window.setTimeout(connect, 500 * 2 ** retries++);
  };
  async function connect() {
    if (stopped || paused) return;
    const controller = new AbortController();
    attempt = controller;
    const { signal } = controller;
    status(t("Waiting for call audio …"));
    deadline = window.setTimeout(retry, 10000);
    try {
      // Keep the tap-unlocked iOS context, but never play buffered private audio on return.
      await context.resume();
      if (signal.aborted) return;
      if (context.state !== "running") return finish(t("Playback did not start. Tap again."));
      const token = localStorage.getItem("lukas_token");
      const response = await fetch(`${BASE}/api/lukas/telefon/anrufe/${id}/live-ticket`, {
        method: "POST", headers: token ? { Authorization: `Bearer ${token}` } : {}, signal,
      });
      if (signal.aborted) return;
      if (response.status >= 500) return retry();
      const result = await response.json().catch(() => null);
      if (signal.aborted) return;
      if (!response.ok || typeof result?.ticket !== "string" || !result.ticket) {
        return finish(typeof result?.error === "string" ? apiMessage(result.error, t) : t("Could not connect to live call audio."));
      }
      const url = new URL(`${BASE}/api/telefon/live-player`, window.location.href);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      url.searchParams.set("ticket", result.ticket);
      const socket = new WebSocket(url);
      signal.addEventListener("abort", () => {
        socket.onclose = socket.onmessage = socket.onerror = null;
        socket.close();
      }, { once: true });
      let received = false;
      socket.onmessage = event => {
        if (signal.aborted) return;
        try {
          const data = JSON.parse(event.data);
          if (!received) {
            received = true;
            window.clearTimeout(deadline);
            deadline = window.setTimeout(retry, 15000);
          }
          if (data.type === "format") {
            player.format(data.codec, data.streamId);
            status(t("Audio stream connected …"));
          } else if (data.type === "audio") {
            if (player.play(data)) {
              retries = 0;
              status(t("Receiving call audio"));
              window.clearTimeout(deadline);
              deadline = window.setTimeout(retry, 15000);
            }
          } else if (data.type === "waiting") {
            status(data.message ? apiMessage(data.message, t) : t("Waiting for call audio …"));
          } else if (data.type === "end") finish(apiMessage(data.message, t));
        } catch { finish(t("Invalid audio stream.")); }
      };
      socket.onerror = retry;
      socket.onclose = event => {
        if (event.code === 1008) finish(t("Listening ended."));
        else retry();
      };
    } catch { if (!signal.aborted) retry(); }
  }
  function hide() {
    paused = true;
    disconnect();
    status(t("Listening paused. Returning to this page will reconnect."));
  }
  function visibility() {
    if (document.hidden) hide();
    else if (paused) { paused = false; void connect(); }
  }
  document.addEventListener("visibilitychange", visibility);
  window.addEventListener("pagehide", hide);
  window.addEventListener("pageshow", visibility);
  context.onstatechange = () => {
    if (!paused && attempt && context.state !== "running") retry();
  };
  if (document.hidden) hide();
  else void connect();
  return () => {
    stopped = true;
    context.onstatechange = null;
    document.removeEventListener("visibilitychange", visibility);
    window.removeEventListener("pagehide", hide);
    window.removeEventListener("pageshow", visibility);
    disconnect();
  };
}

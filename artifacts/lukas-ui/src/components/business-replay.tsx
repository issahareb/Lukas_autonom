// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n";
import { Button } from "@/components/ui/button";

const endpoint = import.meta.env.BASE_URL.replace(/\/$/, "") + "/api/lukas/telefon/business-call/replay";
const slot = "lukas_business_replay";
const stored = () => sessionStorage.getItem(slot) || "";

async function access(method: "GET" | "POST" | "DELETE", key: string, signal: AbortSignal) {
  const token = localStorage.getItem("lukas_token");
  if (!token) throw Error();
  return fetch(endpoint, { method, signal, cache: "no-store",
    headers: { Authorization: "Bearer " + token, "X-Replay-Key": key } });
}

export function BusinessReplay({ live, onRecording }: { live: boolean; onRecording?: (active: boolean) => void }) {
  const t = useT();
  const [key, setKey] = useState(stored);
  const [status, setStatus] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const action = useRef<AbortController | null>(null);
  const player = useRef<HTMLAudioElement>(null);

  // Both modes claim the same incoming call. Lock live reception even during POST
  // and when restoring a tab, before the next browser paint.
  useLayoutEffect(() => { onRecording?.(busy || !!key); }, [busy, key, onRecording]);
  useEffect(() => { if (live) setStatus(""); }, [live]);

  function forget(message: string) {
    sessionStorage.removeItem(slot);
    setKey("");
    setStatus(message);
  }
  useEffect(() => () => action.current?.abort(), []);
  useEffect(() => {
    if (!key || busy) return;
    let timer: number, blob = "", deadline = 0;
    let request: AbortController | undefined;
    function cleanup() {
      window.clearTimeout(timer);
      request?.abort();
      if (blob) {
        player.current?.pause();
        URL.revokeObjectURL(blob);
        blob = "";
        setUrl("");
      }
    }
    const expired = () => {
      cleanup();
      forget(t("The announcement is no longer available."));
    };
    async function check() {
      cleanup();
      if (document.hidden) return;
      const controller = request = new AbortController();
      const started = Date.now();
      try {
        const response = await access("GET", key, controller.signal);
        if (controller.signal.aborted) return;
        if (response.status === 404) return expired();
        if (response.status === 204) return forget(t("No audio received. Nothing was saved."));
        if (response.status === 202) {
          const info = await response.json();
          if (controller.signal.aborted) return;
          setStatus(info.state === "waiting" ? t("Recording ready for 90 seconds. Request the Apple call now. The recording will appear here after the call.") : t("Call received. Waiting for the announcement to finish."));
          timer = window.setTimeout(check, 2500);
          return;
        }
        const ttl = Number(response.headers.get("X-Remaining-Ms"));
        if (response.status !== 200 || response.headers.get("Content-Type") !== "audio/wav" ||
            !Number.isInteger(ttl) || ttl < 1 || ttl > 300000) throw Error();
        deadline = started + ttl;
        const audio = await response.blob();
        if (controller.signal.aborted) return;
        if (deadline <= Date.now()) return expired();
        blob = URL.createObjectURL(audio);
        setUrl(blob);
        setStatus(response.headers.get("X-Audio-Silent") === "true"
          ? t("The recording contains only silence.") : t("Announcement ready. Press play to listen."));
        timer = window.setTimeout(expired, deadline - Date.now());
      } catch {
        if (!controller.signal.aborted) setStatus(t("Could not check the announcement. Refresh its status."));
      }
    }
    const refresh = () => { void check(); };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("pageshow", refresh);
    window.addEventListener("pagehide", cleanup);
    refresh();
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("pageshow", refresh);
      window.removeEventListener("pagehide", cleanup);
      cleanup();
    };
  }, [key, busy, retry, t]);

  async function change() {
    const controller = action.current = new AbortController();
    setBusy(true);
    setStatus("");
    try {
      const secret = key || Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, "0")).join("");
      if (!key) sessionStorage.setItem(slot, secret);
      const response = await access(key ? "DELETE" : "POST", secret, controller.signal);
      if (controller.signal.aborted) return;
      if (key && (response.status === 204 || response.status === 404)) return forget(t("Reception stopped and audio deleted."));
      if (!key && response.status === 202) {
        setKey(secret);
        setStatus(t("Recording ready for 90 seconds. Request the Apple call now. The recording will appear here after the call."));
        return;
      }
      if (!key) return forget(response.status === 409
        ? t("Another reception or recording is still active.") : t("Could not start private recording."));
      throw Error();
    } catch {
      if (!controller.signal.aborted) {
        setKey(stored());
        setStatus(t("Request interrupted. Check the status before trying again."));
      }
    } finally { setBusy(false); }
  }

  return <div className="space-y-2 border-t pt-3">
    {!key && <p className="text-sm">{t("Save the next caller only if you have permission. Identity is not verified. Up to 60 seconds of audio, automatically deleted from the server five minutes after the call. Return to this tab to listen.")}</p>}
    {!key && <Button disabled={busy || live} onClick={change}>{t("Save announcement")}</Button>}
    {status && <p role="status" className="text-sm">{status}</p>}
    {url && <audio ref={player} src={url} controls controlsList="nodownload" preload="metadata" className="w-full" aria-label={t("Private announcement")} />}
    {key && <div className="flex flex-wrap gap-2">
      {!url && <Button variant="outline" disabled={busy} onClick={() => setRetry(n => n + 1)}>{t("Refresh status")}</Button>}
      <Button variant="outline" disabled={busy} onClick={change}>{t("Stop and delete")}</Button>
    </div>}
  </div>;
}

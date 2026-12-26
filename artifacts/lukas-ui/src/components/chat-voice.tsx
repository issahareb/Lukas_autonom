// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { AudioLines, Loader2, MicOff } from "lucide-react";
import type { useVoiceSession } from "@/hooks/use-voice-session";
import { useT } from "@/lib/i18n";

type VoiceSession = ReturnType<typeof useVoiceSession>;
export function VoiceButton({ voice }: { voice: VoiceSession }) {
  const t = useT();
  const running = voice.aktiv || voice.status === "verbindet";
  return <button type="button" className={"chat-voice-button" + (running ? " is-active" : "")} onClick={running ? voice.beenden : voice.starten} aria-label={voice.status === "verbindet" ? t("Cancel voice connection") : running ? t("End voice chat") : t("Start voice chat")} aria-pressed={running} data-testid={running ? "button-voice-stop" : "button-voice-start"}>
    {voice.status === "verbindet" ? <Loader2 size={20} className="animate-spin" /> : running ? <MicOff size={20} /> : <AudioLines size={22} />}
  </button>;
}
export function VoiceStatus({ voice }: { voice: VoiceSession }) {
  const t = useT();
  const running = voice.aktiv || voice.status === "verbindet";
  if (!running && !voice.fehler && !voice.zeilen.length) return null;
  const label = voice.status === "verbindet" ? t("Connecting … #2") : voice.status === "spricht" ? t("Lukas is speaking") : voice.aktiv ? t("I’m listening") : t("Voice chat ended");
  return <div className="chat-voice-details">
    <div className="chat-voice-status" role="status"><span className={running ? "is-live" : ""} />{voice.fehler || label}</div>
    {voice.zeilen.length > 0 && <details><summary>{t("Read along")}</summary><div className="chat-voice-transcript">{voice.zeilen.map((line, i) => <p key={i}><strong>{line.role === "user" ? t("You") : "Lukas"}</strong> {line.text}</p>)}</div></details>}
  </div>;
}

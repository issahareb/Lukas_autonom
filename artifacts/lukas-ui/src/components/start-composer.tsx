// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import "./start-composer.css";
import { useEffect, useRef, useState, type RefObject } from "react";
import { ArrowUp, AudioLines, Paperclip, X } from "lucide-react";
import type { LukasMood } from "@/components/lukas-avatar";
import { LukasPeek } from "@/components/lukas-peek";
import type { useVoiceSession } from "@/hooks/use-voice-session";
import { useCommandList } from "@/components/command-list";
import type { Expression } from "@/lib/expression";
import { useT } from "@/lib/i18n";

const idleFaces = [
  { expression: "happy", duration: 1500 },
  { expression: "neutral", duration: 2300 },
  { expression: "curious", duration: 1800 },
  { expression: "neutral", duration: 2800 },
  { expression: "wink", duration: 600 },
  { expression: "happy", duration: 1200 },
  { expression: "neutral", duration: 3200 },
] as const;

/** While nothing happens his face changes now and then. */
function useIdleFace(mood: LukasMood) {
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    if (mood !== "idle") return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let timer: number;
    let index = 0;
    function advance() {
      index = (index + 1) % idleFaces.length;
      setFrame(index);
      timer = window.setTimeout(advance, idleFaces[index].duration);
    }
    function restart() {
      window.clearTimeout(timer);
      index = 0;
      setFrame(0);
      if (!motion.matches && !document.hidden) timer = window.setTimeout(advance, idleFaces[0].duration);
    }
    restart();
    motion.addEventListener("change", restart);
    document.addEventListener("visibilitychange", restart);
    return () => {
      window.clearTimeout(timer);
      motion.removeEventListener("change", restart);
      document.removeEventListener("visibilitychange", restart);
    };
  }, [mood]);
  return mood === "idle" ? idleFaces[frame].expression : mood === "speaking" ? "neutral" : "curious";
}

export function voiceMood(voice: ReturnType<typeof useVoiceSession>): LukasMood {
  return voice.status === "spricht" ? "speaking" : voice.aktiv ? "listening" : voice.status === "verbindet" ? "thinking" : "idle";
}

/** The first message of a conversation: Lukas looks over the bar, one button on the right does the next thing. */
export function StartComposer({ value, onChange, onSend, onAttach, voice, disabled = false, placeholder, field, feeling, onComfort }: {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onAttach: (files: File[]) => void;
  voice: ReturnType<typeof useVoiceSession>;
  disabled?: boolean;
  placeholder?: string;
  field?: RefObject<HTMLTextAreaElement | null>;
  /** The face of his mood. Without one he is in good spirits. */
  feeling?: Expression;
  onComfort?: () => void;
}) {
  const t = useT();
  const own = useRef<HTMLTextAreaElement>(null);
  const input = field ?? own;
  const chooser = useRef<HTMLInputElement>(null);
  const mood = voiceMood(voice);
  const idle = useIdleFace(mood);
  const isDown = feeling === "sad" || feeling === "frustrated";
  const expression = mood === "idle" && isDown ? feeling : idle;
  const connecting = voice.status === "verbindet";
  const commands = useCommandList(value, onChange, !disabled);
  const lastLine = voice.zeilen[voice.zeilen.length - 1];
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  }, [value, input]);
  return <div className="start-leiste">
    <div className="start-platz">
    <LukasPeek mood={mood} expression={expression} feeling={isDown ? feeling : "happy"} onComfort={onComfort}
      label={mood === "speaking" ? t("Lukas is speaking") : mood === "listening" ? t("Lukas is listening") : mood === "thinking" ? t("Lukas is connecting") : t("Lukas is waiting")} />
    {commands.list}
    <div className="home-composer">
      <textarea
        {...commands.field}
        ref={input}
        value={value}
        disabled={disabled}
        onChange={e => onChange(e.target.value)}
        onKeyDown={e => {
          if (commands.onKeyDown(e)) return;
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            if (value.trim()) onSend();
          }
        }}
        rows={1}
        placeholder={voice.aktiv ? t("Or write to me …") : placeholder ?? t("What’s on your mind?")}
        aria-label={t("Question for Lukas")}
      />
      <div className="home-composer-actions">
        <input ref={chooser} type="file" multiple hidden aria-label={t("Files")} data-testid="input-start-files"
          onChange={e => { const files = Array.from(e.target.files ?? []); e.target.value = ""; if (files.length) onAttach(files); }} />
        <button type="button" className="home-attach" disabled={disabled} onClick={() => chooser.current?.click()} aria-label={t("Attach file in chat")}>
          <Paperclip size={19} aria-hidden="true" />
        </button>
        {value.trim() && !voice.aktiv && !connecting ? (
          <button type="button" className="home-send" disabled={disabled} onClick={onSend} aria-label={t("Send")}><ArrowUp size={21} aria-hidden="true" /></button>
        ) : (
          <button
            type="button"
            className={"home-speak " + (voice.aktiv ? "is-active" : "")}
            onClick={voice.aktiv || connecting ? voice.beenden : voice.starten}
            aria-label={connecting ? t("Cancel connection") : voice.aktiv ? t("End conversation") : t("Talk to Lukas #2")}
          >
            {voice.aktiv ? <X size={18} aria-hidden="true" /> : <AudioLines size={19} aria-hidden="true" />}
          </button>
        )}
      </div>
    </div>
    </div>
    {voice.aktiv && lastLine && (
      <p className="home-transcript">
        <span>{lastLine.role === "user" ? t("You") : "Lukas"}</span>
        {lastLine.text}
      </p>
    )}
    {voice.fehler && <p className="home-voice-error" role="alert">{voice.fehler}</p>}
  </div>;
}

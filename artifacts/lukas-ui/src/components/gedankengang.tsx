import { useEffect, useRef, useState } from "react";
import { Brain, ChevronDown } from "lucide-react";

/*
 * Gedankengang: was Lukas auf dem Weg zur Antwort gedacht und getan hat —
 * die Denk-Zusammenfassung des Modells (wo der Anbieter sie liefert) und
 * seine Zwischenschritte zwischen Werkzeugrunden. Live offen und
 * mitlaufend, an gespeicherten Antworten eingeklappt.
 */
export function Gedankengang({ text, live = false, ms }: { text: string; live?: boolean; ms?: number }) {
  const [offen, setOffen] = useState(live);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (live && offen && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [text, live, offen]);
  if (!text.trim()) return null;
  const sekunden = ms ? Math.max(1, Math.round(ms / 1000)) : 0;
  return (
    <div className="mb-2 min-w-0">
      <button
        type="button"
        className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
        aria-expanded={offen}
        onClick={() => setOffen((o) => !o)}
      >
        <Brain size={14} className={live ? "animate-pulse" : ""} aria-hidden="true" />
        {live ? "Denkt nach …" : `Gedankengang${sekunden ? ` · ${sekunden < 60 ? `${sekunden} s` : `${Math.round(sekunden / 60)} min`}` : ""}`}
        <ChevronDown size={14} className={`transition-transform ${offen ? "rotate-180" : ""}`} aria-hidden="true" />
      </button>
      {offen && (
        <div
          ref={box}
          className="mt-1.5 max-h-56 overflow-y-auto whitespace-pre-wrap break-words border-l-2 border-[color:var(--hd-line,#ddd)] pl-3 text-[13px] leading-6 text-muted-foreground"
        >
          {text.trim()}
        </div>
      )}
    </div>
  );
}

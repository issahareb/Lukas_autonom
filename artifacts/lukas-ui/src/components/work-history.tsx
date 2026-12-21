// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useT } from "@/lib/i18n";
import { useEffect, useRef, useState } from "react";
import { ChevronRight, AlertTriangle } from "lucide-react";
import { labelForAgent as labelValue, duration, summarizeToolInput, StepDetails, type ToolStep } from "@/components/tool-steps";

/*
 * The work history of a response — a line instead of a wall of chips — is folded down to what is
 * happening ("Searched code ...") or after work has been done "Worked for 1 min 12 s". The timeline
 * follows: thoughts (think summary, intermediate steps) and tool steps in the order in which they
 * happened; one step opens its details.
 */
export type HistoryEntry = { art: "gedanke"; text: string } | { art: "schritt"; schritt: ToolStep };

/** Translate saved steps of a response into inputs. */
export function historyFromSteps(steps: ToolStep[]): HistoryEntry[] {
  return steps.map((s) => (s.tool === "gedanke" || s.tool === "gedankengang"
    ? { art: "gedanke" as const, text: s.result }
    : { art: "schritt" as const, schritt: s }));
}

function timeText(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return s % 60 ? `${m} min ${s % 60} s` : `${m} min`;
}

function lastLine(text: string): string {
  const lines = text.trim().split(/\n+/).map((z) => z.trim()).filter(Boolean);
  return (lines[lines.length - 1] ?? "").replace(/^[*_#>\-\s]+|[*_]+$/g, "");
}

export function WorkHistory({ eintraege: entries, live = false, dauerMs: durationMs, aktuellesWerkzeug: currentTool }: {
  eintraege: HistoryEntry[];
  live?: boolean;
  dauerMs?: number;
  /** Tool that is currently running (still without result). */
  aktuellesWerkzeug?: string | null;
}) {
  const t = useT();
  const [pending, setPending] = useState(false);
  const [details, setDetails] = useState<ToolStep | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const countSteps = entries.filter((e) => e.art === "schritt").length;
  const error = entries.filter((e) => e.art === "schritt" && !e.schritt.ok).length;

  useEffect(() => {
    if (live && pending && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [entries.length, live, pending]);

  if (!live && entries.length === 0) return null;

  const last = entries[entries.length - 1];
  const title = live
    ? currentTool ? `${labelValue(currentTool, t).label} …`
      : last?.art === "gedanke" ? lastLine(last.text) || t("Thinking …")
      : last?.art === "schritt" ? t("Thinking …")
      : t("Thinking …")
    : `${countSteps ? t("Worked") : t("Thought")}${durationMs ? t(" for {v1}", { v1: timeText(durationMs) }) : ""}`;

  return (
    <div className="arbeitsverlauf mb-2 min-w-0">
      <button
        type="button"
        className="arbeitsverlauf-kopf"
        aria-expanded={pending}
        onClick={() => setPending((o) => !o)}
      >
        <span className={`truncate ${live ? "text-schimmer" : ""}`}>{title}</span>
        {!live && countSteps > 0 && <span className="arbeitsverlauf-zahl">· {countSteps} {countSteps === 1 ? t("step") : t("steps")}</span>}
        {!live && error > 0 && <span className="arbeitsverlauf-fehler"><AlertTriangle size={12} aria-hidden="true" /> {error}</span>}
        <ChevronRight size={14} className={`shrink-0 transition-transform duration-200 ${pending ? "rotate-90" : ""}`} aria-hidden="true" />
      </button>

      {pending && (
        <ol ref={list} className="arbeitsverlauf-liste" aria-label={t("Work steps")}>
          {entries.map((e, i) => e.art === "gedanke" ? (
            <li key={i} className="arbeitsverlauf-gedanke">{e.text.trim()}</li>
          ) : (
            <li key={i}>
              <button type="button" className={`arbeitsverlauf-schritt ${e.schritt.ok ? "" : "is-fehler"}`} onClick={() => setDetails(e.schritt)}>
                <StepLine schritt={e.schritt} />
              </button>
            </li>
          ))}
          {live && currentTool && (
            <li className="arbeitsverlauf-schritt is-laeuft"><span className="text-schimmer">{labelValue(currentTool, t).label} …</span></li>
          )}
          {!live && <li className="arbeitsverlauf-ende">{t("Done")}</li>}
        </ol>
      )}
      <StepDetails schritt={details} onClose={() => setDetails(null)} />
    </div>
  );
}

function StepLine({ schritt: step }: { schritt: ToolStep }) {
  const t = useT();
  const { label, icon: Icon } = labelValue(step.tool, t);
  const core = summarizeToolInput(step.input);
  return (
    <>
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="shrink-0 font-medium">{label}</span>
      {core && <span className="min-w-0 truncate text-muted-foreground">{core}</span>}
      <span className="ml-auto shrink-0 tabular-nums text-muted-foreground/70">{duration(step.ms)}</span>
    </>
  );
}

// Preserve the existing module API for consumers.
export type { HistoryEntry as VerlaufEintrag };
export { historyFromSteps as verlaufAusSchritten };
export { WorkHistory as Arbeitsverlauf };

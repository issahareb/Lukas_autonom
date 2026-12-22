// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useT } from "@/lib/i18n";
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, BookOpenText, Check, ChevronRight, PenLine, ShieldCheck, Sparkles } from "lucide-react";
import { labelForAgent as labelValue, duration, stepTarget, StepDetails, type ToolStep } from "@/components/tool-steps";

/*
 * The work history of a response: one line that says what is happening right now, or how long it
 * took. A click opens every phase, thought and step in the order in which it happened.
 */
export type Phase = "lesen" | "denken" | "schreiben" | "pruefen";
export type HistoryEntry =
  | { art: "gedanke"; text: string }
  | { art: "schritt"; schritt: ToolStep }
  /** What Lukas is doing between thoughts and tools. `ms` is set once it is over. */
  | { art: "phase"; phase: Phase; seit: number; ms?: number };
export type RunningTool = { tool: string; input: string; seit: number };

/** Translate saved steps of a response into inputs. */
export function historyFromSteps(steps: ToolStep[]): HistoryEntry[] {
  return steps.map((s) => (s.tool === "gedanke" || s.tool === "gedankengang"
    ? { art: "gedanke" as const, text: s.result }
    : { art: "schritt" as const, schritt: s }));
}

/** Ends the running phase and starts the next one. Repeating the same phase changes nothing. */
export function withPhase(entries: HistoryEntry[], phase: Phase | null, now = Date.now()): HistoryEntry[] {
  const running = entries.findLastIndex(e => e.art === "phase" && e.ms === undefined);
  const current = entries[running];
  if (current?.art === "phase" && current.phase === phase) return entries;
  const closed = current?.art === "phase"
    ? entries.map((e, i) => i === running ? { ...current, ms: now - current.seit } : e)
    : entries;
  return phase ? [...closed, { art: "phase", phase, seit: now }] : closed;
}

/** Text before a tool was a note in passing, not the reply. It joins the thoughts. */
export function withNote(entries: HistoryEntry[], text: string): HistoryEntry[] {
  const last = entries[entries.length - 1];
  const writing = last?.art === "phase" && last.phase === "schreiben" && last.ms === undefined;
  return withThought(writing ? entries.slice(0, -1) : entries, text && "\n\n" + text);
}

/** The text of the thoughts continues the last thought or begins a new one. */
export function withThought(entries: HistoryEntry[], text: string): HistoryEntry[] {
  const last = entries[entries.length - 1];
  if (last?.art === "gedanke") return [...entries.slice(0, -1), { art: "gedanke", text: last.text + text }];
  return text.trim() ? [...entries, { art: "gedanke", text: text.replace(/^\s+/, "") }] : entries;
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

const PHASE_ICON = { lesen: BookOpenText, denken: Sparkles, schreiben: PenLine, pruefen: ShieldCheck } as const;

export function WorkHistory({ eintraege: entries, live = false, dauerMs: durationMs, aktuellesWerkzeug: currentTool, seit: since, gefragt: asked }: {
  eintraege: HistoryEntry[];
  live?: boolean;
  dauerMs?: number;
  /** Tool that is currently running (still without result). */
  aktuellesWerkzeug?: RunningTool | null;
  /** Start of the running response. */
  seit?: number;
  /** Tools of this turn that asked for approval. Stopping for a yes is not a failure. */
  gefragt?: ReadonlySet<string>;
}) {
  const t = useT();
  const [pending, setPending] = useState(false);
  const [details, setDetails] = useState<ToolStep | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const list = useRef<HTMLOListElement>(null);
  const countSteps = entries.filter((e) => e.art === "schritt").length;
  const waits = (step: ToolStep) => !step.ok && !!asked?.has(step.tool);
  const error = entries.filter((e) => e.art === "schritt" && !e.schritt.ok && !waits(e.schritt)).length;

  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [live]);
  useEffect(() => {
    if (live && pending && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [entries, currentTool, live, pending]);

  if (!live && entries.length === 0) return null;

  const phaseText = (phase: Phase, running: boolean) => ({
    lesen: running ? t("Reading the conversation and memory") : t("Read the conversation and memory"),
    denken: running ? t("Thinking it through") : t("Thought it through"),
    schreiben: running ? t("Writing the reply") : t("Wrote the reply"),
    pruefen: running ? t("Checking the reply") : t("Checked the reply"),
  })[phase];

  const last = entries[entries.length - 1];
  const running = entries.findLast(e => e.art === "phase" && e.ms === undefined);
  const target = currentTool && stepTarget(currentTool.tool, currentTool.input);
  const title = live
    ? currentTool ? `${labelValue(currentTool.tool, t, "running").label}${target ? `: ${target}` : ""}`
      : (last?.art === "gedanke" && lastLine(last.text)) || (running?.art === "phase" ? phaseText(running.phase, true) : t("Thinking …"))
    : `${countSteps ? t("Worked") : t("Thought")}${durationMs ? t(" for {v1}", { v1: timeText(durationMs) }) : ""}`;

  return (
    <div className="arbeitsverlauf mb-2 min-w-0" data-live={live || undefined}>
      <button
        type="button"
        className="arbeitsverlauf-kopf"
        aria-expanded={pending}
        onClick={() => setPending((o) => !o)}
      >
        <span className={`truncate ${live ? "text-schimmer" : ""}`}>{title}</span>
        {live && since !== undefined && <span className="arbeitsverlauf-zahl tabular-nums">{timeText(now - since)}</span>}
        {!live && countSteps > 0 && <span className="arbeitsverlauf-zahl">· {countSteps} {countSteps === 1 ? t("step") : t("steps")}</span>}
        {!live && error > 0 && <span className="arbeitsverlauf-fehler"><AlertTriangle size={12} aria-hidden="true" /> {error}</span>}
        <ChevronRight size={14} className={`shrink-0 transition-transform duration-200 ${pending ? "rotate-90" : ""}`} aria-hidden="true" />
      </button>

      {pending && (
        <ol ref={list} className="arbeitsverlauf-liste" aria-label={t("Work steps")}>
          {entries.map((e, i) => {
            if (e.art === "gedanke") return <li key={i} className="arbeitsverlauf-gedanke">{e.text.trim()}</li>;
            if (e.art === "phase") {
              const Icon = PHASE_ICON[e.phase];
              const active = e.ms === undefined;
              return (
                <li key={i} className="arbeitsverlauf-phase" data-laeuft={active || undefined}>
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className={active ? "text-schimmer" : ""}>{phaseText(e.phase, active)}</span>
                  <span className="arbeitsverlauf-zeit">{active ? timeText(now - e.seit) : duration(e.ms!)}</span>
                </li>
              );
            }
            return (
              <li key={i}>
                <button type="button" className={`arbeitsverlauf-schritt ${e.schritt.ok ? "" : waits(e.schritt) ? "is-gefragt" : "is-fehler"}`} onClick={() => setDetails(e.schritt)}>
                  <StepLine schritt={e.schritt} gefragt={waits(e.schritt)} />
                </button>
              </li>
            );
          })}
          {live && currentTool && (
            <li className="arbeitsverlauf-phase" data-laeuft>
              {(() => { const { icon: Icon, label } = labelValue(currentTool.tool, t, "running"); return <><Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /><span className="text-schimmer shrink-0">{label}</span></>; })()}
              {target && <span className="min-w-0 truncate">{target}</span>}
              <span className="arbeitsverlauf-zeit">{timeText(now - currentTool.seit)}</span>
            </li>
          )}
          {!live && <li className="arbeitsverlauf-phase"><Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{t("Done")}</li>}
        </ol>
      )}
      <StepDetails schritt={details} onClose={() => setDetails(null)} />
    </div>
  );
}

function StepLine({ schritt: step, gefragt: asked }: { schritt: ToolStep; gefragt: boolean }) {
  const t = useT();
  const { label, icon: Icon } = labelValue(step.tool, t, asked ? "request" : "done");
  const core = stepTarget(step.tool, step.input);
  return (
    <>
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="shrink-0 font-medium">{label}</span>
      {core && <span className="min-w-0 truncate text-muted-foreground">{core}</span>}
      <span className="arbeitsverlauf-zeit">{asked ? t("Asked for approval") : duration(step.ms)}</span>
    </>
  );
}

// Preserve the existing module API for consumers.
export type { HistoryEntry as VerlaufEintrag };
export { historyFromSteps as verlaufAusSchritten };
export { WorkHistory as Arbeitsverlauf };

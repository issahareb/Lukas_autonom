// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useT, t as translate } from "@/lib/i18n";
import { useState } from "react";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import {
  Terminal,
  Users,
  Globe,
  Search,
  Brain,
  Mail,
  Image as ImageIcon,
  Heart,
  Check,
  AlertTriangle,
  Wrench,
  FileText,
  Target,
  type LucideIcon,
} from "lucide-react";

export type ToolStep = {
  tool: string;
  input: string;
  result: string;
  ok: boolean;
  ms: number;
};

/*
 * Tool names are for Lukas, not the operator. "execute_command" says little to a human; "command
 * executed" says everything. What is not in the list retains its technical name – rather honestly
 * technical than an invented, possibly false description.
 */
const NAMES: Record<string, { label: string; icon: LucideIcon }> = {
  execute_command: { label: "Befehl ausgeführt", icon: Terminal },
  execute_on_host: { label: "Befehl auf dem Server", icon: Terminal },
  ask_subagent: { label: "Team gefragt", icon: Users },
  fetch_url: { label: "Seite gelesen", icon: Globe },
  web_search: { label: "Im Netz gesucht", icon: Search },
  query_memory: { label: "Im Gedächtnis gesucht", icon: Brain },
  remember: { label: "Gemerkt", icon: Brain },
  email_search: { label: "Postfach durchsucht", icon: Mail },
  email_read: { label: "Mail gelesen", icon: Mail },
  email_send: { label: "Mail vorbereitet", icon: Mail },
  generate_image: { label: "Bild erzeugt", icon: ImageIcon },
  generate_video: { label: "Video erzeugt", icon: ImageIcon },
  feel: { label: "Gefühlt", icon: Heart },
  set_expression: { label: "Gesichtsausdruck geändert", icon: Heart },
  github_read_path: { label: "Datei gelesen", icon: FileText },
  github_search_code: { label: "Code durchsucht", icon: Search },
  mcp_find_tool: { label: "Werkzeug gesucht", icon: Search },
  mcp_call: { label: "Werkzeug benutzt", icon: Wrench },
  create_goal: { label: "Ziel angelegt", icon: Target },
  update_goal: { label: "Ziel aktualisiert", icon: Target },
  save_memory: { label: "Gemerkt", icon: Brain },
  read_diagnostics: { label: "Diagnose gelesen", icon: Wrench },
  browse_page: { label: "Seite geöffnet", icon: Globe },
};

export function labelForAgent(tool: string, t = translate) {
  if (!Object.hasOwn(NAMES, tool)) return { label: tool.replace(/^mcp__/, "").replace(/_/g, " "), icon: Wrench };
  return { ...NAMES[tool], label: t(NAMES[tool].label) };
}

export function duration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.round(ms / 60000)} min`;
}

/*
 * The interesting line of arguments. In a command, that's the command, in a question to the team,
 * the question. Showing them directly on the chip saves the unfolding in most cases — you can see at
 * a glance WHAT he did, not just THAT he did something.
 */
export function summarizeToolInput(input: string): string | null {
  try {
    const values = JSON.parse(input) as Record<string, unknown>;
    for (const keyValue of ["command", "cmd", "frage", "question", "task", "url", "query", "prompt", "path", "title", "titel", "name"]) {
      const value = values[keyValue];
      if (typeof value === "string" && value.trim()) return value.trim();
    }
  } catch {
    /* Ignore non-JSON output. */
  }
  return null;
}

function Block({ titel: title, text }: { titel: string; text: string }) {
  return (
    <div className="space-y-2">
      <div className="text-xs font-medium text-muted-foreground">{title}</div>
      <pre className="max-h-[40vh] overflow-auto rounded-2xl bg-muted p-3.5 text-xs leading-relaxed break-words whitespace-pre-wrap">
        {text || "—"}
      </pre>
    </div>
  );
}

/*
 * Arguments as a field/value instead of raw JSON. Braces and references are written for a machine.
 * What the operator wants to know is "An: Idea Checker" and underneath the question. What's nested
 * is JSON — it's advised to invent something there.
 */
function Arguments({ input }: { input: string }) {
  const t = useT();
  let values: Record<string, unknown> | null = null;
  try {
    const raw = JSON.parse(input);
    if (raw && typeof raw === "object" && !Array.isArray(raw)) values = raw;
  } catch {
    /* Non-JSON response */
  }

  const entriesValue = Object.entries(values ?? {});
  if (!values || entriesValue.length === 0) return <Block titel={t("Input #2")} text={input} />;

  return (
    <div className="space-y-2">
      <div className="text-xs font-medium text-muted-foreground">{t("Input #2")}</div>
      <div className="divide-y divide-border/60 overflow-hidden rounded-2xl bg-muted/60">
        {entriesValue.map(([keyValue, value]) => {
          const simple = typeof value !== "object" || value === null;
          return (
            <div key={keyValue} className="p-3.5 space-y-1">
              <div className="text-[11px] tracking-wide text-muted-foreground/70">
                {keyValue}
              </div>
              <div className="text-sm whitespace-pre-wrap break-words leading-relaxed">
                {simple ? String(value) : JSON.stringify(value, null, 2)}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * The steps behind an answer — clickable, details enter from below.
 */
export function ToolSteps({ steps }: { steps: ToolStep[] }) {
  const t = useT();
  const [pending, setPending] = useState<ToolStep | null>(null);
  if (steps.length === 0) return null;

  return (
    <>
      <div className="flex flex-wrap gap-1.5 mt-2.5">
        {steps.map((step, i) => {
          const { label, icon: Icon } = labelForAgent(step.tool, t);
          const core = summarizeToolInput(step.input);
          return (
            <button
              key={i}
              onClick={() => setPending(step)}
              style={{ animationDelay: `${i * 60}ms` }}
              className={`group flex items-center gap-2 max-w-full rounded-full border pl-2.5 pr-3 py-1.5 text-xs
                transition-all duration-200 hover:-translate-y-px active:translate-y-0
                animate-in fade-in slide-in-from-bottom-1 fill-mode-backwards
                ${
                  step.ok
                    ? "border-border/70 bg-secondary/50 hover:bg-secondary hover:border-primary/40"
                    : "border-destructive/40 bg-destructive/10 hover:border-destructive/70"
                }`}
            >
              <Icon
                className={`w-3.5 h-3.5 shrink-0 ${step.ok ? "text-foreground" : "text-destructive"}`}
              />
              <span className="font-medium shrink-0">{label}</span>
              {core && (
                <span className="text-muted-foreground truncate hidden sm:inline max-w-[22ch]">
                  {core}
                </span>
              )}
              <span className="text-muted-foreground/60 shrink-0 tabular-nums">{duration(step.ms)}</span>
            </button>
          );
        })}
      </div>

      <StepDetails schritt={pending} onClose={() => setPending(null)} />
    </>
  );
}

/** Details of a step as a bottom sheet (arguments and result). */
export function StepDetails({ schritt: pending, onClose }: { schritt: ToolStep | null; onClose: () => void }) {
  const t = useT();
  const info = pending ? labelForAgent(pending.tool, t) : null;
  return (
    <Sheet open={pending !== null} onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        side="bottom"
        className="rounded-t-3xl border-border max-h-[85vh] overflow-y-auto p-5 sm:p-6"
      >
        {/* Griff wie bei einem echten Bottom Sheet. */}
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-border" />
        {pending && info && (
          <>
            <SheetHeader className="text-left space-y-1.5">
              <SheetTitle className="flex items-center gap-2.5 text-base">
                <span
                  className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                    pending.ok ? "bg-primary/15 text-foreground" : "bg-destructive/15 text-destructive"
                  }`}
                >
                  <info.icon className="w-4 h-4" />
                </span>
                {info.label}
              </SheetTitle>
              <SheetDescription className="flex items-center gap-2 text-xs">
                <span className="font-mono">{pending.tool}</span>
                <span>·</span>
                <span>{duration(pending.ms)}</span>
                <span>·</span>
                <span
                  className={`inline-flex items-center gap-1 ${
                    pending.ok ? "text-[color:var(--ok)]" : "text-destructive"
                  }`}
                >
                  {pending.ok ? <Check className="w-3 h-3" /> : <AlertTriangle className="w-3 h-3" />}
                  {pending.ok ? t("successful") : t("failed")}
                </span>
              </SheetDescription>
            </SheetHeader>

            <div className="space-y-4 mt-5">
              <Arguments input={pending.input} />
              <Block titel={t("Result")} text={pending.result} />
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

// Preserve the existing module API for consumers.
export { labelForAgent as beschrifte };
export { duration as dauer };
export { summarizeToolInput as kernAus };
export { StepDetails as SchrittDetails };

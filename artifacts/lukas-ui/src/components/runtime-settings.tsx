// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "@/lib/api-message";
import { useEffect, useState } from "react";
import { AnimatePresence, LayoutGroup, motion } from "framer-motion";
import { ArrowRight, Check, HeartPulse, Loader2, Rocket, Zap } from "lucide-react";
import { Error as ErrorValue } from "@/components/page";
import { api } from "@/lib/lukas-api";
import { useLanguage, useT } from "@/lib/i18n";
import { BUDGET_CHANGED } from "@/components/work-budget";

/*
 * Operation: heartbeat, resting rate and the strongest models. Heartbeat = how often Lukas
 * looks on his own. He also automatically wakes up early when something happens and at the times of
 * his continuous performance. Rest time = how long he waits without any reason, until he continues
 * to work anyway.
 */
type PremiumMode = "fragen" | "automatisch" | "aus";
export type RuntimeAnswer = {
  /** False: no AI is connected yet, so a budget would lead nowhere. */
  kiVerbunden?: boolean;
  autonomousSpending?: "missing" | "exhausted" | "unavailable" | "local" | "available";
  betrieb: { herzschlagMin: number; ruhetaktMin: number; premium: PremiumMode };
  herzschlag: { minuten: number; quelle: "variable" | "dashboard" };
  ruhetakt: { minuten: number; quelle: "variable" | "dashboard" };
  /** Newest model of every frontier family that a connected provider offers. */
  frontierModelle?: Array<{ spec: string; name: string }>;
  /** Last model change due to the escalation, latest first. */
  modellWechsel?: Array<{ zeit: string; von: string; nach: string; grund: string; anbieterGewechselt: boolean }>;
  naechsterHerzschlag?: string | null;
  letzterLauf?: string | null;
};

const HEART: Array<{ min: number; de: string }> = [
  { min: 0, de: "Aus" }, { min: 15, de: "15 min" }, { min: 30, de: "30 min" }, { min: 60, de: "1 h" },
  { min: 120, de: "2 h" }, { min: 270, de: "4½ h" }, { min: 480, de: "8 h" }, { min: 1440, de: "24 h" },
];
const IDLE: Array<{ min: number | "herz"; de: string }> = [
  { min: "herz", de: "Bei jedem Herzschlag" }, { min: 720, de: "Alle 12 h" }, { min: 1440, de: "Täglich" }, { min: 0, de: "Nur bei Anlass" },
];

function useRuntime() {
  const t = useT();
  const [data, setData] = useState<RuntimeAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => {
    const load = () => api<RuntimeAnswer>("/lukas/betrieb").then(setData).catch((e) => setError(e instanceof Error ? apiMessage(e.message, t) : t("Error")));
    void load();
    // The budget card on the same page decides whether background work is paused.
    window.addEventListener(BUDGET_CHANGED, load);
    return () => window.removeEventListener(BUDGET_CHANGED, load);
  }, []);
  const set = async (field: string, valuesValue: Partial<RuntimeAnswer["betrieb"]>) => {
    setSaving(field); setError(null); setSaved(null);
    try {
      setData(await api<RuntimeAnswer>("/lukas/betrieb", { method: "PUT", body: valuesValue }));
      setSaved(field);
      setTimeout(() => setSaved((g) => (g === field ? null : g)), 1800);
    } catch (e) { setError(e instanceof Error ? apiMessage(e.message, t) : t("Saving failed")); }
    finally { setSaving(null); }
  };
  return { daten: data, fehler: error, speichert: saving, gespeichert: saved, setze: set };
}

/** Small, moving selection — the active background moves with (layoutId). */
function Segments<T extends string | number>({ name, optionen: options, wert: value, onWahl: onChoice, gesperrt: blocked }: {
  name: string; optionen: Array<{ wert: T; label: string }>; wert: T; onWahl: (w: T) => void; gesperrt?: boolean;
}) {
  return (
    <LayoutGroup id={name}>
      <div role="radiogroup" aria-label={name} className="betrieb-segmente">
        {options.map((o) => {
          const active = o.wert === value;
          return (
            <button key={String(o.wert)} type="button" role="radio" aria-checked={active} disabled={blocked}
              className={`betrieb-segment ${active ? "is-aktiv" : ""}`} onClick={() => onChoice(o.wert)}>
              {active && <motion.span layoutId="aktiv" className="betrieb-segment-hg" transition={{ type: "spring", stiffness: 420, damping: 34 }} />}
              <span className="relative">{o.label}</span>
            </button>
          );
        })}
      </div>
    </LayoutGroup>
  );
}

function Saved({ sichtbar: visible }: { sichtbar: boolean }) {
  const { t } = useLanguage();
  return (
    <AnimatePresence>
      {visible && (
        <motion.span className="inline-flex items-center gap-1 text-xs text-[color:var(--ok)]"
          initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
          <Check size={13} /> {t("Saved")}
        </motion.span>
      )}
    </AnimatePresence>
  );
}

/** Under the model selection: may a frontier model take over hard tasks, and when did it last. */
export function FrontierSetting() {
  const { t, locale } = useLanguage();
  const { daten: data, fehler: error, speichert: saving, gespeichert: saved, setze: set } = useRuntime();
  const mode = data?.betrieb?.premium ?? "fragen";
  const models = data?.frontierModelle ?? [];
  const change = data?.modellWechsel ?? [];
  return (
    <div className="mt-5 flex items-start gap-3 border-t border-border/60 pt-4">
      <Rocket size={18} className="mt-0.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="font-medium">{t("Frontier models for hard tasks")}</p>
        <p className="text-sm text-muted-foreground">
          {mode === "automatisch" ? t("If a task gets stuck, Lukas switches to a frontier model without asking, also when he works in the background. It costs several times as much.")
            : mode === "aus" ? t("Lukas always stays with the normal model, even when a task is hard.")
              : t("For a hard task, Lukas asks in the chat whether a frontier model may take over. Without your yes he continues with the normal model.")}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Segments<PremiumMode> name={t("Frontier models for hard tasks")} wert={mode} gesperrt={!data || saving === "premium"}
            optionen={[{ wert: "fragen", label: t("Ask me") }, { wert: "automatisch", label: t("Automatic") }, { wert: "aus", label: t("Off") }]}
            onWahl={(premium) => void set("premium", { premium })} />
          {saving === "premium" && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
          <Saved sichtbar={saved === "premium"} />
        </div>
        {mode !== "aus" && models.length > 0 && <p className="mt-2 text-sm [overflow-wrap:anywhere]">{t("Available: {modelle}", { modelle: models.map((m) => m.name).join(", ") })}</p>}
        {change.length > 0 && (
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer text-muted-foreground">{t("Recent model switches ({anzahl})", { anzahl: String(change.length) })}</summary>
            <ul className="mt-2 space-y-1">
              {change.map((w) => (
                <li key={w.zeit + w.nach} className="tabular-nums [overflow-wrap:anywhere]">
                  <span className="text-muted-foreground">{new Date(w.zeit).toLocaleString(locale)}</span>{" "}
                  {w.von} <ArrowRight className="inline-block align-middle" size={14} aria-hidden="true" /> {w.nach}{w.anbieterGewechselt ? ` (${t("other provider")})` : ""} · {w.grund}
                </li>
              ))}
            </ul>
          </details>
        )}
        {error && <ErrorValue text={error} />}
      </div>
    </div>
  );
}

function timeText(iso: string | null | undefined, locale: string): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  return d.toLocaleString(locale, today ? { hour: "2-digit", minute: "2-digit" } : { weekday: "short", hour: "2-digit", minute: "2-digit" });
}

/** Heartbeat card in the settings. */
export function HeartbeatSetting() {
  const { t, locale } = useLanguage();
  const { daten: data, fehler: error, speichert: saving, gespeichert: saved, setze: set } = useRuntime();
  if (!data && !error) return <p className="text-sm text-muted-foreground"><Loader2 size={14} className="mr-2 inline animate-spin" />{t("Loading …")}</p>;
  const heart = data?.herzschlag?.minuten ?? 270;
  const heartVariable = data?.herzschlag?.quelle === "variable";
  const idleVariable = data?.ruhetakt?.quelle === "variable";
  const idleRaw = data?.ruhetakt?.minuten ?? heart;
  const idleValue: number | "herz" = idleRaw === 0 ? 0 : idleRaw <= heart ? "herz" : (IDLE.find((r) => r.min === idleRaw)?.min ?? "herz");
  const next = timeText(data?.naechsterHerzschlag, locale);
  const funding = data?.autonomousSpending;
  // Without an AI there is no work that a budget could pay for.
  const paused = data?.kiVerbunden !== false && (funding === "missing" || funding === "exhausted" || funding === "unavailable");
  const heartOptions = HEART.some((h) => h.min === heart) ? HEART : [...HEART, { min: heart, de: `${heart} min` }].sort((a, b) => a.min - b.min);

  return (
    <div>
      <p className="font-semibold flex items-center gap-2">
        <motion.span animate={heart ? { scale: [1, 1.18, 1] } : {}} transition={{ duration: 0.9, repeat: Infinity, repeatDelay: 1.6, ease: "easeInOut" }} className="inline-flex">
          <HeartPulse size={16} />
        </motion.span>
        {t("Heartbeat")}
      </p>
      <p className="mb-4 text-sm text-muted-foreground">
        {t("How often Lukas checks on his own whether there is something to do.")}
      </p>
      {paused && (
        <div className="mb-4 rounded-xl border border-border bg-muted/50 p-3 text-sm" role="status">
          <p>{funding === "missing"
            ? t("No monthly budget is set. Paid background work is paused.")
            : funding === "exhausted"
            ? t("The budget for autonomous work does not cover another run right now.")
            : t("No funded model route is available. Check the account, balance, expiry and route limits.")}</p>
          {funding === "unavailable" ? (
            <a className="mt-2 inline-flex font-medium underline underline-offset-4" href="https://github.com/issahareb/Lukas_autonom/blob/main/docs/engineering/BUDGET.md" target="_blank" rel="noopener noreferrer">
              {t("About the spending account")}
            </a>
          ) : (
            <a className="mt-2 inline-flex font-medium underline underline-offset-4" href="#work-budget">{t("Set the budget")}</a>
          )}
        </div>
      )}
      {funding === "local" && <p className="mb-3 text-sm text-muted-foreground">{t("Background work can use only the approved free local model.")}</p>}

      <div className="flex flex-wrap items-center gap-3">
        <Segments name={t("Heartbeat")} wert={heart} gesperrt={heartVariable || saving === "herz"}
          optionen={heartOptions.map((h) => ({ wert: h.min, label: t(h.de) }))}
          onWahl={(min) => void set("herz", { herzschlagMin: min })} />
        <Saved sichtbar={saved === "herz"} />
      </div>
      {heartVariable && <p className="mt-2 text-xs text-muted-foreground">{t("Set by your host (LUKAS_AUTONOMY_INTERVAL_MIN). Remove the variable to choose here.")}</p>}
      <p className="mt-2 text-sm" aria-live="polite">
        {paused ? null : heart === 0 ? t("Heartbeat off — Lukas only works on scheduled tasks and when you write to him.")
          : next ? t("Next heartbeat: {zeit}", { zeit: next }) : null}
      </p>

      <div className="mt-5">
        <p className="text-sm font-medium">{t("Keep working even when nothing happens")}</p>
        <p className="mb-2 text-sm text-muted-foreground">{t("If nothing has changed, Lukas waits at most this long before working on his goals anyway.")}</p>
        <div className="flex flex-wrap items-center gap-3">
          <Segments name={t("Idle cadence")} wert={idleValue} gesperrt={idleVariable || heart === 0 || saving === "ruhe"}
            optionen={IDLE.map((r) => ({ wert: r.min, label: t(r.de) }))}
            onWahl={(w) => void set("ruhe", { ruhetaktMin: w === "herz" ? heart : w })} />
          <Saved sichtbar={saved === "ruhe"} />
        </div>
        {idleVariable && <p className="mt-2 text-xs text-muted-foreground">{t("Set by your host (LUKAS_AUTONOMY_MIN_PAUSE_MIN).")}</p>}
      </div>

      <div className="betrieb-automatisch mt-5">
        <p className="flex items-center gap-2 text-sm font-medium"><Zap size={14} /> {t("Automatic wake-ups")}</p>
        <p className="text-sm text-muted-foreground">{t("Regardless of the heartbeat, Lukas wakes up earlier when:")}</p>
        <ul className="mt-1 list-disc pl-5 text-sm text-muted-foreground">
          <li>{t("a goal is created or changes — within seconds")}</li>
          <li>{t("you answer a question or grant an approval — within seconds")}</li>
          <li>{t("a scheduled task is due (e.g. “check the inbox on weekdays at 8:30”)")}</li>
        </ul>
        <p className="mt-2 text-xs text-muted-foreground">{t("There are at least 5 minutes between two such starts. If different errors pile up, he works at the next heartbeat even if the rest interval isn't over yet.")}</p>
      </div>
      {error && <ErrorValue text={error} />}
    </div>
  );
}

// Preserve the existing module API for consumers.
export type { RuntimeAnswer as BetriebAntwort };
export { HeartbeatSetting as HerzschlagEinstellung };

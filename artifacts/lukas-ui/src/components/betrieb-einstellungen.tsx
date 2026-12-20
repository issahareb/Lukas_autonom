// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "@/lib/api-message";
import { useEffect, useState } from "react";
import { AnimatePresence, LayoutGroup, motion } from "framer-motion";
import { Check, HeartPulse, Loader2, Rocket, Zap } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { Fehler } from "@/components/seite";
import { api } from "@/lib/lukas-api";
import { useSprache, useT } from "@/lib/i18n";

/*
 * Operation: heartbeat, resting rate and optional premium escalation. Heartbeat = how often Lukas
 * looks on his own. He also automatically wakes up early when something happens and at the times of
 * his continuous performance. Rest time = how long he waits without any reason, until he continues
 * to work anyway.
 */
export type BetriebAntwort = {
  betrieb: { herzschlagMin: number; ruhetaktMin: number; premiumErlaubt: boolean; anbieterWechselErlaubt?: boolean };
  herzschlag: { minuten: number; quelle: "variable" | "dashboard" };
  ruhetakt: { minuten: number; quelle: "variable" | "dashboard" };
  premiumKandidaten: Record<string, string>;
  /** Last model change due to the escalation, latest first. */
  modellWechsel?: Array<{ zeit: string; von: string; nach: string; grund: string; anbieterGewechselt: boolean }>;
  naechsterHerzschlag?: string | null;
  letzterLauf?: string | null;
};

const HERZ: Array<{ min: number; de: string }> = [
  { min: 0, de: "Aus" }, { min: 15, de: "15 min" }, { min: 30, de: "30 min" }, { min: 60, de: "1 h" },
  { min: 120, de: "2 h" }, { min: 270, de: "4½ h" }, { min: 480, de: "8 h" }, { min: 1440, de: "24 h" },
];
const RUHE: Array<{ min: number | "herz"; de: string }> = [
  { min: "herz", de: "Bei jedem Herzschlag" }, { min: 720, de: "Alle 12 h" }, { min: 1440, de: "Täglich" }, { min: 0, de: "Nur bei Anlass" },
];

function useBetrieb() {
  const t = useT();
  const [daten, setDaten] = useState<BetriebAntwort | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [speichert, setSpeichert] = useState<string | null>(null);
  const [gespeichert, setGespeichert] = useState<string | null>(null);
  useEffect(() => {
    api<BetriebAntwort>("/lukas/betrieb").then(setDaten).catch((e) => setFehler(e instanceof Error ? apiMessage(e.message, t) : t("Error")));
  }, []);
  const setze = async (feld: string, werte: Partial<BetriebAntwort["betrieb"]>) => {
    setSpeichert(feld); setFehler(null); setGespeichert(null);
    try {
      setDaten(await api<BetriebAntwort>("/lukas/betrieb", { method: "PUT", body: werte }));
      setGespeichert(feld);
      setTimeout(() => setGespeichert((g) => (g === feld ? null : g)), 1800);
    } catch (e) { setFehler(e instanceof Error ? apiMessage(e.message, t) : t("Saving failed")); }
    finally { setSpeichert(null); }
  };
  return { daten, fehler, speichert, gespeichert, setze };
}

/** Small, moving selection — the active background moves with (layoutId). */
function Segmente<T extends string | number>({ name, optionen, wert, onWahl, gesperrt }: {
  name: string; optionen: Array<{ wert: T; label: string }>; wert: T; onWahl: (w: T) => void; gesperrt?: boolean;
}) {
  return (
    <LayoutGroup id={name}>
      <div role="radiogroup" aria-label={name} className="betrieb-segmente">
        {optionen.map((o) => {
          const aktiv = o.wert === wert;
          return (
            <button key={String(o.wert)} type="button" role="radio" aria-checked={aktiv} disabled={gesperrt}
              className={`betrieb-segment ${aktiv ? "is-aktiv" : ""}`} onClick={() => onWahl(o.wert)}>
              {aktiv && <motion.span layoutId="aktiv" className="betrieb-segment-hg" transition={{ type: "spring", stiffness: 420, damping: 34 }} />}
              <span className="relative">{o.label}</span>
            </button>
          );
        })}
      </div>
    </LayoutGroup>
  );
}

function Gespeichert({ sichtbar }: { sichtbar: boolean }) {
  const { t } = useSprache();
  return (
    <AnimatePresence>
      {sichtbar && (
        <motion.span className="inline-flex items-center gap-1 text-xs text-[color:var(--ok)]"
          initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
          <Check size={13} /> {t("Saved")}
        </motion.span>
      )}
    </AnimatePresence>
  );
}

/** Switch under the model selection: switch to expensive models for heavy tasks. */
export function PremiumSchalter() {
  const { t } = useSprache();
  const { daten, fehler, speichert, gespeichert, setze } = useBetrieb();
  const an = daten?.betrieb?.premiumErlaubt ?? false;
  const fremdErlaubt = daten?.betrieb?.anbieterWechselErlaubt ?? false;
  const kandidaten = Object.values(daten?.premiumKandidaten ?? {});
  const wechsel = daten?.modellWechsel ?? [];
  return (
    <div className="mt-5 border-t border-border/60 pt-4">
      <div className="flex items-start gap-3">
        <Rocket size={18} className="mt-0.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <label htmlFor="premium-schalter" className="font-medium">{t("Switch to premium models for hard tasks")}</label>
          <p className="text-sm text-muted-foreground">
            {t("If the regular model fails repeatedly, leaves an answer unfinished or a task drags on, Lukas switches to the strongest model for the rest of that task. Premium models cost several times as much.")}
          </p>
          <AnimatePresence initial={false}>
            {an && (
              <motion.p className="mt-2 text-sm" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>
                {kandidaten.length
                  ? t("Would switch to: {modelle}", { modelle: kandidaten.join(", ") })
                  : t("No premium model found yet — the model list is checked on the next refresh.")}
              </motion.p>
            )}
          </AnimatePresence>
          {an && (
            <div className="mt-3 flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <label htmlFor="anbieter-schalter" className="text-sm font-medium">{t("Also switch to another provider")}</label>
                <p className="text-sm text-muted-foreground">
                  {t("Off: Lukas stays with the provider of the regular model, so your data goes to no one new. If that provider has no stronger model, nothing is switched.")}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Gespeichert sichtbar={gespeichert === "anbieter"} />
                {speichert === "anbieter" && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
                <Switch id="anbieter-schalter" checked={fremdErlaubt} disabled={!daten || speichert === "anbieter"}
                  onCheckedChange={(v) => void setze("anbieter", { anbieterWechselErlaubt: v })} />
              </div>
            </div>
          )}
          {wechsel.length > 0 && (
            <details className="mt-3 text-sm">
              <summary className="cursor-pointer text-muted-foreground">{t("Recent model switches ({anzahl})", { anzahl: String(wechsel.length) })}</summary>
              <ul className="mt-2 space-y-1">
                {wechsel.map((w) => (
                  <li key={w.zeit + w.nach} className="tabular-nums">
                    <span className="text-muted-foreground">{new Date(w.zeit).toLocaleString()}</span>{" "}
                    {w.von} → {w.nach}{w.anbieterGewechselt ? ` (${t("other provider")})` : ""} · {w.grund}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Gespeichert sichtbar={gespeichert === "premium"} />
          {speichert === "premium" && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
          <Switch id="premium-schalter" checked={an} disabled={!daten || speichert === "premium"}
            onCheckedChange={(v) => void setze("premium", { premiumErlaubt: v })} />
        </div>
      </div>
      {fehler && <Fehler text={fehler} />}
    </div>
  );
}

function zeitText(iso: string | null | undefined, locale: string): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  const heute = new Date().toDateString() === d.toDateString();
  return d.toLocaleString(locale, heute ? { hour: "2-digit", minute: "2-digit" } : { weekday: "short", hour: "2-digit", minute: "2-digit" });
}

/** Heartbeat card in the settings. */
export function HerzschlagEinstellung() {
  const { t, locale } = useSprache();
  const { daten, fehler, speichert, gespeichert, setze } = useBetrieb();
  if (!daten && !fehler) return <p className="text-sm text-muted-foreground"><Loader2 size={14} className="mr-2 inline animate-spin" />{t("Loading …")}</p>;
  const herz = daten?.herzschlag?.minuten ?? 270;
  const herzVariable = daten?.herzschlag?.quelle === "variable";
  const ruheVariable = daten?.ruhetakt?.quelle === "variable";
  const ruheRoh = daten?.ruhetakt?.minuten ?? herz;
  const ruheWert: number | "herz" = ruheRoh === 0 ? 0 : ruheRoh <= herz ? "herz" : (RUHE.find((r) => r.min === ruheRoh)?.min ?? "herz");
  const naechster = zeitText(daten?.naechsterHerzschlag, locale);
  const herzOptionen = HERZ.some((h) => h.min === herz) ? HERZ : [...HERZ, { min: herz, de: `${herz} min` }].sort((a, b) => a.min - b.min);

  return (
    <div>
      <p className="font-semibold flex items-center gap-2">
        <motion.span animate={herz ? { scale: [1, 1.18, 1] } : {}} transition={{ duration: 0.9, repeat: Infinity, repeatDelay: 1.6, ease: "easeInOut" }} className="inline-flex">
          <HeartPulse size={16} />
        </motion.span>
        {t("Heartbeat")}
      </p>
      <p className="mb-4 text-sm text-muted-foreground">
        {t("How often Lukas checks on his own whether there is something to do.")}
      </p>

      <div className="flex flex-wrap items-center gap-3">
        <Segmente name={t("Heartbeat")} wert={herz} gesperrt={herzVariable || speichert === "herz"}
          optionen={herzOptionen.map((h) => ({ wert: h.min, label: t(h.de) }))}
          onWahl={(min) => void setze("herz", { herzschlagMin: min })} />
        <Gespeichert sichtbar={gespeichert === "herz"} />
      </div>
      {herzVariable && <p className="mt-2 text-xs text-muted-foreground">{t("Set by your host (LUKAS_AUTONOMY_INTERVAL_MIN). Remove the variable to choose here.")}</p>}
      <p className="mt-2 text-sm" aria-live="polite">
        {herz === 0 ? t("Heartbeat off — Lukas only works on scheduled tasks and when you write to him.")
          : naechster ? t("Next heartbeat: {zeit}", { zeit: naechster }) : null}
      </p>

      <div className="mt-5">
        <p className="text-sm font-medium">{t("Keep working even when nothing happens")}</p>
        <p className="mb-2 text-sm text-muted-foreground">{t("If nothing has changed, Lukas waits at most this long before working on his goals anyway.")}</p>
        <div className="flex flex-wrap items-center gap-3">
          <Segmente name={t("Idle cadence")} wert={ruheWert} gesperrt={ruheVariable || herz === 0 || speichert === "ruhe"}
            optionen={RUHE.map((r) => ({ wert: r.min, label: t(r.de) }))}
            onWahl={(w) => void setze("ruhe", { ruhetaktMin: w === "herz" ? herz : w })} />
          <Gespeichert sichtbar={gespeichert === "ruhe"} />
        </div>
        {ruheVariable && <p className="mt-2 text-xs text-muted-foreground">{t("Set by your host (LUKAS_AUTONOMY_MIN_PAUSE_MIN).")}</p>}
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
      {fehler && <Fehler text={fehler} />}
    </div>
  );
}

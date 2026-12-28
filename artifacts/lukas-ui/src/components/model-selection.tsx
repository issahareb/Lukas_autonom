// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "@/lib/api-message";
import { useT } from "@/lib/i18n";
import { useEffect, useMemo, useState } from "react";
import { Check, ChevronDown, Cpu, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Error as ErrorValue } from "@/components/page";
import { api } from "@/lib/lukas-api";
import { AiLogo } from "@/components/ai-logo";

/*
 * Model choice: which AI Lukas uses for which task. The API keys are located at the hoster (e.g.
 * railway). Here you only see which providers are connected, choose a main model and on request own
 * models for individual tasks. The model lists come live from the provider; each model ID can also
 * be entered freely.
 */
export type Provider = {
  id: string; name: string; verbunden: boolean; schluessel: string;
  modelle: Array<{ id: string; name: string; denken?: Array<"low" | "medium" | "high" | "xhigh" | "max">; ohneWerkzeuge?: true }>; fehler?: string;
};
export type Slot = { platz: string; gewaehlt?: string; gilt?: string; quelle?: string; aktiv?: string };
type Answer = { inferenceMode?: "global" | "europe" | "local" | "restricted" | "invalid"; anbieter?: Provider[]; wahl?: Record<string, string>; plaetze?: Slot[] };

const TASKS: Array<{ platz: string; name: string; hilfe: string }> = [
  { platz: "fast", name: "Schnelle Antworten", hilfe: "Kurze Fragen, Danke, Definitionen" },
  { platz: "general", name: "Allgemein", hilfe: "Normale Gespräche, Mails, Anrufe" },
  { platz: "reasoning", name: "Denken & Planen", hilfe: "Analysen, Strategien, Begründungen" },
  { platz: "code", name: "Code", hilfe: "Programmieren, Fehler beheben, Repos" },
  { platz: "vision", name: "Bilder & PDFs", hilfe: "Anhänge ansehen" },
  { platz: "long_context", name: "Lange Texte", hilfe: "Sehr lange Eingaben" },
  { platz: "voice", name: "Stimme", hilfe: "Optionale Ausgabepolitur" },
];
const MUSTER = /^(openai|anthropic|google|local):\S+$/;

export function ModelSelection() {
  const t = useT();
  const [data, setData] = useState<Answer | null>(null);
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const [loading, setLoading] = useState<"liste" | "speichern" | null>("liste");
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async (newValue = false) => {
    setLoading("liste"); setError(null);
    try {
      const d = await api<Answer>(`/lukas/modelle${newValue ? "?neu=1" : ""}`);
      setData(d); setChoice(d.wahl ?? {});
      if (Object.keys(d.wahl ?? {}).some((k) => k !== "haupt")) setPending(true);
    } catch (e) { setError(e instanceof Error ? apiMessage(e.message, t) : t("Models unavailable")); }
    finally { setLoading(null); }
  };
  useEffect(() => { void load(); }, []);

  const provider = data?.anbieter ?? [];
  const slots = useMemo(() => new Map((data?.plaetze ?? []).map((p) => [p.platz, p])), [data?.plaetze]);
  const autoGeneral = slots.get("general")?.quelle === "automatisch" ? slots.get("general")?.gilt : undefined;
  const options = useMemo(
    () => provider.filter((a) => a.verbunden).flatMap((a) => a.modelle.map((m) => ({ wert: `${a.id}:${m.id}`, label: `${m.name} · ${a.name}` }))),
    [provider],
  );
  const invalid = Object.entries(choice).filter(([, w]) => w.trim() && !MUSTER.test(w.trim())).map(([p]) => p);

  const set = (slot: string, fieldValue: string) => { setChoice((s) => ({ ...s, [slot]: fieldValue })); setSaved(false); };

  const save = async () => {
    setLoading("speichern"); setError(null);
    try {
      const clean = Object.fromEntries(Object.entries(choice).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v));
      const d = await api<Answer>("/lukas/modellwahl", { method: "PUT", body: { wahl: clean } });
      setChoice(d.wahl ?? {}); setData((s) => ({ ...s, wahl: d.wahl, plaetze: d.plaetze })); setSaved(true);
    } catch (e) { setError(e instanceof Error ? apiMessage(e.message, t) : t("Saving failed")); }
    finally { setLoading(null); }
  };

  const field = (slot: string, placeholderValue: string, blocked = false) => (
    <Input
      list="lukas-modelle" value={choice[slot] ?? ""} placeholder={placeholderValue} disabled={blocked}
      aria-label={slot === "haupt" ? t("Primary model") : t("Model for {v1}", { v1: t(TASKS.find((a) => a.platz === slot)?.name ?? slot) })}
      aria-invalid={invalid.includes(slot) || undefined}
      onChange={(e) => set(slot, e.target.value)}
    />
  );

  return (
    <div className="grid gap-4">
      <div>
        <p className="font-semibold flex items-center gap-2"><Cpu size={16} /> {t("Models")}</p>
        <p className="text-sm text-muted-foreground">
          {t("Choose which AI Lukas uses. Set the API key with your host, such as Railway, and select the model here.")}
        </p>
      </div>
      {data?.inferenceMode && (
        <p className="text-sm font-medium" role="status">
          {data.inferenceMode === "europe" ? t("Model routing · Europe (including UK and Switzerland)") :
            data.inferenceMode === "local" ? t("Model routing · Local server only") :
            data.inferenceMode === "global" ? t("Model routing · Global") :
            data.inferenceMode === "restricted" ? t("Model routing · Custom rules") :
            t("Model routing blocked · Invalid configuration")}
        </p>
      )}
      {error && <ErrorValue text={error} />}

      <ul className="flex flex-wrap gap-2" aria-label={t("Provider")}>
        {provider.map((a) => (
          <li key={a.id} className={`rounded-full border px-3 py-1 text-xs ${a.verbunden ? "border-[color:var(--ok)]/40 text-[color:var(--ok)]" : "text-muted-foreground"}`}
            title={a.verbunden ? a.fehler ?? t("{v1} models", { v1: a.modelle.length }) : t("Disconnected. Set {v1} with your host", { v1: a.schluessel })}>
            <AiLogo id={a.id === "local" && a.name.startsWith("OpenRouter") ? "openrouter" : a.id} groesse={13} className="mr-1 inline align-[-2px]" />{a.name}{a.verbunden ? <Check size={12} className="ml-1 inline" /> : null}
            {!a.verbunden && <span> · {a.schluessel} {t("missing")}</span>}
            {a.verbunden && a.fehler && <span> {t("· Could not retrieve list")}</span>}
          </li>
        ))}
        {loading === "liste" && !data && <li className="text-xs text-muted-foreground"><Loader2 size={12} className="mr-1 inline animate-spin" />{t("Checking providers …")}</li>}
      </ul>

      <datalist id="lukas-modelle">
        {options.map((o) => <option key={o.wert} value={o.wert}>{o.label}</option>)}
      </datalist>

      <label className="grid gap-1 text-sm">
        <span className="font-medium">{t("Primary model")}</span>
        {field("haupt", autoGeneral ? t("Automatic ({v1})", { v1: autoGeneral }) : t("Automatic (when you connect a provider)"))}
        <span className="text-xs text-muted-foreground">{t("Applies to tasks without an override. Leave blank for Lukas to choose the latest suitable model from your provider for each task. Use provider:model, for example anthropic:claude-opus-5.")}</span>
      </label>

      <button type="button" className="flex items-center gap-1 text-sm font-medium" aria-expanded={pending} onClick={() => setPending((o) => !o)}>
        <ChevronDown size={16} className={`transition-transform ${pending ? "rotate-180" : ""}`} /> {t("Override for specific tasks")}
      </button>
      {pending && (
        <div className="grid gap-3 sm:grid-cols-2">
          {TASKS.map((a) => {
            const p = slots.get(a.platz);
            const perVariable = p?.quelle === "variable";
            const replaced = p?.aktiv && p.gilt && p.aktiv !== p.gilt;
            return (
              <label key={a.platz} className="grid gap-1 text-sm">
                <span className="font-medium">{t(a.name)} <span className="font-normal text-muted-foreground">· {t(a.hilfe)}</span></span>
                {field(a.platz, choice.haupt?.trim() ? t("same as primary model") : p?.gilt ? `${p.quelle === "automatisch" ? t("Automatic") : t("Default")}: ${p.gilt}` : t("Automatic"), perVariable)}
                {perVariable && <span className="text-xs text-muted-foreground">{t("Configured by your host")} {p?.gilt}</span>}
                {replaced && <span className="text-xs text-[color:var(--warn)]">{t("Currently running on")} {p?.aktiv}{t(", because the provider for")} {p?.gilt} {t("is disconnected.")}</span>}
              </label>
            );
          })}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={save} disabled={loading !== null || invalid.length > 0}>
          {loading === "speichern" ? <Loader2 className="animate-spin" size={16} /> : <Check size={16} />} {t("Save models")}
        </Button>
        <Button variant="outline" onClick={() => void load(true)} disabled={loading !== null}>
          {loading === "liste" ? <Loader2 className="animate-spin" size={16} /> : <RefreshCw size={16} />} {t("Reload model lists")}
        </Button>
        {saved && <span className="text-sm text-[color:var(--ok)]">{t("Saved. Changes apply from the next message.")}</span>}
        {invalid.length > 0 && <span className="text-sm text-[color:var(--bad)]">{t("Use provider:model")}</span>}
      </div>
    </div>
  );
}

// Preserve the existing module API for consumers.
export type { Provider as Anbieter };
export type { Slot as Platz };
export { ModelSelection as Modellwahl };

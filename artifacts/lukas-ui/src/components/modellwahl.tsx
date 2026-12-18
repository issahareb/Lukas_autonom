// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "@/lib/api-message";
import { useT } from "@/lib/i18n";
import { useEffect, useMemo, useState } from "react";
import { Check, ChevronDown, Cpu, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Fehler } from "@/components/seite";
import { api } from "@/lib/lukas-api";
import { KiLogo } from "@/components/ki-logo";

/*
 * Modellwahl: welche KI Lukas fuer welche Aufgabe nutzt.
 *
 * Die API-Schluessel liegen beim Hoster (z. B. Railway). Hier sieht man nur,
 * welche Anbieter verbunden sind, waehlt ein Hauptmodell und auf Wunsch
 * eigene Modelle fuer einzelne Aufgaben. Die Modelllisten kommen live vom
 * Anbieter; jede Modell-ID kann auch frei eingetragen werden.
 */
export type Anbieter = {
  id: string; name: string; verbunden: boolean; schluessel: string;
  modelle: Array<{ id: string; name: string }>; fehler?: string;
};
export type Platz = { platz: string; gewaehlt?: string; gilt?: string; quelle?: string; aktiv?: string };
type Antwort = { anbieter?: Anbieter[]; wahl?: Record<string, string>; plaetze?: Platz[] };

const AUFGABEN: Array<{ platz: string; name: string; hilfe: string }> = [
  { platz: "fast", name: "Schnelle Antworten", hilfe: "Kurze Fragen, Danke, Definitionen" },
  { platz: "general", name: "Allgemein", hilfe: "Normale Gespräche, Mails, Anrufe" },
  { platz: "reasoning", name: "Denken & Planen", hilfe: "Analysen, Strategien, Begründungen" },
  { platz: "code", name: "Code", hilfe: "Programmieren, Fehler beheben, Repos" },
  { platz: "vision", name: "Bilder & PDFs", hilfe: "Anhänge ansehen" },
  { platz: "long_context", name: "Lange Texte", hilfe: "Sehr lange Eingaben" },
  { platz: "voice", name: "Stimme", hilfe: "Optionale Ausgabepolitur" },
];
const MUSTER = /^(openai|anthropic|google|local):\S+$/;

export function Modellwahl() {
  const t = useT();
  const [daten, setDaten] = useState<Antwort | null>(null);
  const [wahl, setWahl] = useState<Record<string, string>>({});
  const [offen, setOffen] = useState(false);
  const [laedt, setLaedt] = useState<"liste" | "speichern" | null>("liste");
  const [gespeichert, setGespeichert] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  const laden = async (neu = false) => {
    setLaedt("liste"); setFehler(null);
    try {
      const d = await api<Antwort>(`/lukas/modelle${neu ? "?neu=1" : ""}`);
      setDaten(d); setWahl(d.wahl ?? {});
      if (Object.keys(d.wahl ?? {}).some((k) => k !== "haupt")) setOffen(true);
    } catch (e) { setFehler(e instanceof Error ? apiMessage(e.message, t) : t("Modelle nicht geladen")); }
    finally { setLaedt(null); }
  };
  useEffect(() => { void laden(); }, []);

  const anbieter = daten?.anbieter ?? [];
  const plaetze = useMemo(() => new Map((daten?.plaetze ?? []).map((p) => [p.platz, p])), [daten?.plaetze]);
  const autoAllgemein = plaetze.get("general")?.quelle === "automatisch" ? plaetze.get("general")?.gilt : undefined;
  const optionen = useMemo(
    () => anbieter.filter((a) => a.verbunden).flatMap((a) => a.modelle.map((m) => ({ wert: `${a.id}:${m.id}`, label: `${m.name} · ${a.name}` }))),
    [anbieter],
  );
  const ungueltig = Object.entries(wahl).filter(([, w]) => w.trim() && !MUSTER.test(w.trim())).map(([p]) => p);

  const setze = (platz: string, wert: string) => { setWahl((s) => ({ ...s, [platz]: wert })); setGespeichert(false); };

  const speichern = async () => {
    setLaedt("speichern"); setFehler(null);
    try {
      const sauber = Object.fromEntries(Object.entries(wahl).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v));
      const d = await api<Antwort>("/lukas/modellwahl", { method: "PUT", body: { wahl: sauber } });
      setWahl(d.wahl ?? {}); setDaten((s) => ({ ...s, wahl: d.wahl, plaetze: d.plaetze })); setGespeichert(true);
    } catch (e) { setFehler(e instanceof Error ? apiMessage(e.message, t) : t("Speichern fehlgeschlagen")); }
    finally { setLaedt(null); }
  };

  const feld = (platz: string, platzhalter: string, gesperrt = false) => (
    <Input
      list="lukas-modelle" value={wahl[platz] ?? ""} placeholder={platzhalter} disabled={gesperrt}
      aria-label={platz === "haupt" ? t("Hauptmodell") : t("Modell für {v1}", { v1: t(AUFGABEN.find((a) => a.platz === platz)?.name ?? platz) })}
      aria-invalid={ungueltig.includes(platz) || undefined}
      onChange={(e) => setze(platz, e.target.value)}
    />
  );

  return (
    <div className="grid gap-4">
      <div>
        <p className="font-semibold flex items-center gap-2"><Cpu size={16} /> {t("Modelle")}</p>
        <p className="text-sm text-muted-foreground">
          {t("Du entscheidest, welche KI Lukas nutzt. Den API-Schlüssel hinterlegst du beim Hoster (z. B. in Railway), hier wählst du das Modell.")}
        </p>
      </div>
      {fehler && <Fehler text={fehler} />}

      <ul className="flex flex-wrap gap-2" aria-label={t("Anbieter")}>
        {anbieter.map((a) => (
          <li key={a.id} className={`rounded-full border px-3 py-1 text-xs ${a.verbunden ? "border-[color:var(--ok)]/40 text-[color:var(--ok)]" : "text-muted-foreground"}`}
            title={a.verbunden ? a.fehler ?? t("{v1} Modelle", { v1: a.modelle.length }) : t("Nicht verbunden: Variable {v1} beim Hoster setzen", { v1: a.schluessel })}>
            <KiLogo id={a.id === "local" ? "openrouter" : a.id} groesse={13} className="mr-1 inline align-[-2px]" />{a.name}{a.verbunden ? <Check size={12} className="ml-1 inline" /> : null}
            {!a.verbunden && <span> · {a.schluessel} {t("fehlt")}</span>}
            {a.verbunden && a.fehler && <span> {t("· Liste nicht abrufbar")}</span>}
          </li>
        ))}
        {laedt === "liste" && !daten && <li className="text-xs text-muted-foreground"><Loader2 size={12} className="mr-1 inline animate-spin" />{t("Anbieter werden geprüft …")}</li>}
      </ul>

      <datalist id="lukas-modelle">
        {optionen.map((o) => <option key={o.wert} value={o.wert}>{o.label}</option>)}
      </datalist>

      <label className="grid gap-1 text-sm">
        <span className="font-medium">{t("Hauptmodell")}</span>
        {feld("haupt", autoAllgemein ? t("Automatisch: {v1}", { v1: autoAllgemein }) : t("Automatisch (sobald ein Anbieter verbunden ist)"))}
        <span className="text-xs text-muted-foreground">{t("Gilt für alle Aufgaben ohne eigene Wahl. Leer lassen: Lukas nimmt je Aufgabe automatisch das neueste passende Modell deines Anbieters. Format: anbieter:modell, z. B. anthropic:claude-opus-5")}</span>
      </label>

      <button type="button" className="flex items-center gap-1 text-sm font-medium" aria-expanded={offen} onClick={() => setOffen((o) => !o)}>
        <ChevronDown size={16} className={`transition-transform ${offen ? "rotate-180" : ""}`} /> {t("Für einzelne Aufgaben anders")}
      </button>
      {offen && (
        <div className="grid gap-3 sm:grid-cols-2">
          {AUFGABEN.map((a) => {
            const p = plaetze.get(a.platz);
            const perVariable = p?.quelle === "variable";
            const ersetzt = p?.aktiv && p.gilt && p.aktiv !== p.gilt;
            return (
              <label key={a.platz} className="grid gap-1 text-sm">
                <span className="font-medium">{t(a.name)} <span className="font-normal text-muted-foreground">· {t(a.hilfe)}</span></span>
                {feld(a.platz, wahl.haupt?.trim() ? t("wie Hauptmodell") : p?.gilt ? `${p.quelle === "automatisch" ? t("Automatisch") : t("Standard")}: ${p.gilt}` : t("Automatisch"), perVariable)}
                {perVariable && <span className="text-xs text-muted-foreground">{t("Per Variable beim Hoster festgelegt:")} {p?.gilt}</span>}
                {ersetzt && <span className="text-xs text-[color:var(--warn)]">{t("Läuft gerade auf")} {p?.aktiv}{t(", weil der Anbieter von")} {p?.gilt} {t("nicht verbunden ist.")}</span>}
              </label>
            );
          })}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={speichern} disabled={laedt !== null || ungueltig.length > 0}>
          {laedt === "speichern" ? <Loader2 className="animate-spin" size={16} /> : <Check size={16} />} {t("Modelle speichern")}
        </Button>
        <Button variant="outline" onClick={() => void laden(true)} disabled={laedt !== null}>
          {laedt === "liste" ? <Loader2 className="animate-spin" size={16} /> : <RefreshCw size={16} />} {t("Modelllisten neu laden")}
        </Button>
        {gespeichert && <span className="text-sm text-[color:var(--ok)]">{t("Gespeichert, gilt ab der nächsten Nachricht")}</span>}
        {ungueltig.length > 0 && <span className="text-sm text-[color:var(--bad)]">{t("Format: anbieter:modell")}</span>}
      </div>
    </div>
  );
}

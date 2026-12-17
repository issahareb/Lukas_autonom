// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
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
    } catch (e) { setFehler(e instanceof Error ? e.message : "Modelle nicht geladen"); }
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
    } catch (e) { setFehler(e instanceof Error ? e.message : "Speichern fehlgeschlagen"); }
    finally { setLaedt(null); }
  };

  const feld = (platz: string, platzhalter: string, gesperrt = false) => (
    <Input
      list="lukas-modelle" value={wahl[platz] ?? ""} placeholder={platzhalter} disabled={gesperrt}
      aria-label={platz === "haupt" ? "Hauptmodell" : `Modell für ${AUFGABEN.find((a) => a.platz === platz)?.name ?? platz}`}
      aria-invalid={ungueltig.includes(platz) || undefined}
      onChange={(e) => setze(platz, e.target.value)}
    />
  );

  return (
    <div className="grid gap-4">
      <div>
        <p className="font-semibold flex items-center gap-2"><Cpu size={16} /> Modelle</p>
        <p className="text-sm text-muted-foreground">
          Du entscheidest, welche KI Lukas nutzt. Den API-Schlüssel hinterlegst du beim Hoster (z. B. in Railway), hier wählst du das Modell.
        </p>
      </div>
      {fehler && <Fehler text={fehler} />}

      <ul className="flex flex-wrap gap-2" aria-label="Anbieter">
        {anbieter.map((a) => (
          <li key={a.id} className={`rounded-full border px-3 py-1 text-xs ${a.verbunden ? "border-[color:var(--ok)]/40 text-[color:var(--ok)]" : "text-muted-foreground"}`}
            title={a.verbunden ? a.fehler ?? `${a.modelle.length} Modelle` : `Nicht verbunden: Variable ${a.schluessel} beim Hoster setzen`}>
            <KiLogo id={a.id === "local" ? "openrouter" : a.id} groesse={13} className="mr-1 inline align-[-2px]" />{a.name}{a.verbunden ? <Check size={12} className="ml-1 inline" /> : null}
            {!a.verbunden && <span> · {a.schluessel} fehlt</span>}
            {a.verbunden && a.fehler && <span> · Liste nicht abrufbar</span>}
          </li>
        ))}
        {laedt === "liste" && !daten && <li className="text-xs text-muted-foreground"><Loader2 size={12} className="mr-1 inline animate-spin" />Anbieter werden geprüft …</li>}
      </ul>

      <datalist id="lukas-modelle">
        {optionen.map((o) => <option key={o.wert} value={o.wert}>{o.label}</option>)}
      </datalist>

      <label className="grid gap-1 text-sm">
        <span className="font-medium">Hauptmodell</span>
        {feld("haupt", autoAllgemein ? `Automatisch: ${autoAllgemein}` : "Automatisch (sobald ein Anbieter verbunden ist)")}
        <span className="text-xs text-muted-foreground">Gilt für alle Aufgaben ohne eigene Wahl. Leer lassen: Lukas nimmt je Aufgabe automatisch das neueste passende Modell deines Anbieters. Format: anbieter:modell, z. B. anthropic:claude-opus-5</span>
      </label>

      <button type="button" className="flex items-center gap-1 text-sm font-medium" aria-expanded={offen} onClick={() => setOffen((o) => !o)}>
        <ChevronDown size={16} className={`transition-transform ${offen ? "rotate-180" : ""}`} /> Für einzelne Aufgaben anders
      </button>
      {offen && (
        <div className="grid gap-3 sm:grid-cols-2">
          {AUFGABEN.map((a) => {
            const p = plaetze.get(a.platz);
            const perVariable = p?.quelle === "variable";
            const ersetzt = p?.aktiv && p.gilt && p.aktiv !== p.gilt;
            return (
              <label key={a.platz} className="grid gap-1 text-sm">
                <span className="font-medium">{a.name} <span className="font-normal text-muted-foreground">· {a.hilfe}</span></span>
                {feld(a.platz, wahl.haupt?.trim() ? "wie Hauptmodell" : p?.gilt ? `${p.quelle === "automatisch" ? "Automatisch" : "Standard"}: ${p.gilt}` : "Automatisch", perVariable)}
                {perVariable && <span className="text-xs text-muted-foreground">Per Variable beim Hoster festgelegt: {p?.gilt}</span>}
                {ersetzt && <span className="text-xs text-[color:var(--warn)]">Läuft gerade auf {p?.aktiv}, weil der Anbieter von {p?.gilt} nicht verbunden ist.</span>}
              </label>
            );
          })}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={speichern} disabled={laedt !== null || ungueltig.length > 0}>
          {laedt === "speichern" ? <Loader2 className="animate-spin" size={16} /> : <Check size={16} />} Modelle speichern
        </Button>
        <Button variant="outline" onClick={() => void laden(true)} disabled={laedt !== null}>
          {laedt === "liste" ? <Loader2 className="animate-spin" size={16} /> : <RefreshCw size={16} />} Modelllisten neu laden
        </Button>
        {gespeichert && <span className="text-sm text-[color:var(--ok)]">Gespeichert, gilt ab der nächsten Nachricht</span>}
        {ungueltig.length > 0 && <span className="text-sm text-[color:var(--bad)]">Format: anbieter:modell</span>}
      </div>
    </div>
  );
}

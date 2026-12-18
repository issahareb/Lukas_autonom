// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useT } from "@/lib/i18n";
import { useEffect, useRef, useState } from "react";
import { ChevronRight, AlertTriangle } from "lucide-react";
import { beschrifte, dauer, kernAus, SchrittDetails, type ToolStep } from "@/components/tool-steps";

/*
 * Arbeitsverlauf einer Antwort — eine Zeile statt einer Wand aus Chips.
 *
 * Eingeklappt steht nur, was gerade passiert ("Durchsucht Code …") bzw. nach
 * getaner Arbeit "Gearbeitet für 1 min 12 s". Aufgeklappt folgt die Zeitleiste:
 * Gedanken (Denk-Zusammenfassung, Zwischenschritte) und Werkzeugschritte in
 * der Reihenfolge, in der sie passiert sind; ein Schritt oeffnet seine Details.
 */
export type VerlaufEintrag = { art: "gedanke"; text: string } | { art: "schritt"; schritt: ToolStep };

/** Gespeicherte Schritte einer Antwort in Eintraege uebersetzen. */
export function verlaufAusSchritten(steps: ToolStep[]): VerlaufEintrag[] {
  return steps.map((s) => (s.tool === "gedanke" || s.tool === "gedankengang"
    ? { art: "gedanke" as const, text: s.result }
    : { art: "schritt" as const, schritt: s }));
}

function zeitText(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return s % 60 ? `${m} min ${s % 60} s` : `${m} min`;
}

function letzteZeile(text: string): string {
  const zeilen = text.trim().split(/\n+/).map((z) => z.trim()).filter(Boolean);
  return (zeilen[zeilen.length - 1] ?? "").replace(/^[*_#>\-\s]+|[*_]+$/g, "");
}

export function Arbeitsverlauf({ eintraege, live = false, dauerMs, aktuellesWerkzeug }: {
  eintraege: VerlaufEintrag[];
  live?: boolean;
  dauerMs?: number;
  /** Werkzeug, das gerade laeuft (noch ohne Ergebnis). */
  aktuellesWerkzeug?: string | null;
}) {
  const t = useT();
  const [offen, setOffen] = useState(false);
  const [details, setDetails] = useState<ToolStep | null>(null);
  const liste = useRef<HTMLOListElement>(null);
  const anzahlSchritte = eintraege.filter((e) => e.art === "schritt").length;
  const fehler = eintraege.filter((e) => e.art === "schritt" && !e.schritt.ok).length;

  useEffect(() => {
    if (live && offen && liste.current) liste.current.scrollTop = liste.current.scrollHeight;
  }, [eintraege.length, live, offen]);

  if (!live && eintraege.length === 0) return null;

  const letzter = eintraege[eintraege.length - 1];
  const titel = live
    ? aktuellesWerkzeug ? `${beschrifte(aktuellesWerkzeug, t).label} …`
      : letzter?.art === "gedanke" ? letzteZeile(letzter.text) || t("Denkt nach …")
      : letzter?.art === "schritt" ? t("Denkt nach …")
      : t("Denkt nach …")
    : `${anzahlSchritte ? t("Gearbeitet") : t("Nachgedacht")}${dauerMs ? t(" für {v1}", { v1: zeitText(dauerMs) }) : ""}`;

  return (
    <div className="arbeitsverlauf mb-2 min-w-0">
      <button
        type="button"
        className="arbeitsverlauf-kopf"
        aria-expanded={offen}
        onClick={() => setOffen((o) => !o)}
      >
        <span className={`truncate ${live ? "text-schimmer" : ""}`}>{titel}</span>
        {!live && anzahlSchritte > 0 && <span className="arbeitsverlauf-zahl">· {anzahlSchritte} {anzahlSchritte === 1 ? t("Schritt") : t("Schritte")}</span>}
        {!live && fehler > 0 && <span className="arbeitsverlauf-fehler"><AlertTriangle size={12} aria-hidden="true" /> {fehler}</span>}
        <ChevronRight size={14} className={`shrink-0 transition-transform duration-200 ${offen ? "rotate-90" : ""}`} aria-hidden="true" />
      </button>

      {offen && (
        <ol ref={liste} className="arbeitsverlauf-liste" aria-label={t("Arbeitsschritte")}>
          {eintraege.map((e, i) => e.art === "gedanke" ? (
            <li key={i} className="arbeitsverlauf-gedanke">{e.text.trim()}</li>
          ) : (
            <li key={i}>
              <button type="button" className={`arbeitsverlauf-schritt ${e.schritt.ok ? "" : "is-fehler"}`} onClick={() => setDetails(e.schritt)}>
                <SchrittZeile schritt={e.schritt} />
              </button>
            </li>
          ))}
          {live && aktuellesWerkzeug && (
            <li className="arbeitsverlauf-schritt is-laeuft"><span className="text-schimmer">{beschrifte(aktuellesWerkzeug, t).label} …</span></li>
          )}
          {!live && <li className="arbeitsverlauf-ende">{t("Fertig")}</li>}
        </ol>
      )}
      <SchrittDetails schritt={details} onClose={() => setDetails(null)} />
    </div>
  );
}

function SchrittZeile({ schritt }: { schritt: ToolStep }) {
  const t = useT();
  const { label, icon: Icon } = beschrifte(schritt.tool, t);
  const kern = kernAus(schritt.input);
  return (
    <>
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="shrink-0 font-medium">{label}</span>
      {kern && <span className="min-w-0 truncate text-muted-foreground">{kern}</span>}
      <span className="ml-auto shrink-0 tabular-nums text-muted-foreground/70">{dauer(schritt.ms)}</span>
    </>
  );
}

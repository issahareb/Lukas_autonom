// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "@/lib/api-message";
import { useSprache, useT } from "@/lib/i18n";
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, ClipboardCopy, FileUp, Loader2, Sparkles, ArrowLeft, FileJson, MoreHorizontal, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { KI_ANBIETER, importPrompt, type KiAnbieter } from "@/lib/ai-providers";
import { KiLogo } from "@/components/ai-logo";
import { api, leseDatei, type ErinnerungsVorschlag } from "@/lib/lukas-api";

/*
 * Retrieve reminders from another AI app (or Lukas export) used in the setup wizard and settings.
 * Process: Select providers → Copy promptly → Insert answer → Lukas divides the text into individual
 * memories (with progress; long texts in parts) → Select what is wrong → Take over → "Another AI?".
 * Only what is hooked is stored. Already accepted providers are checked off in the selection and
 * blocked. In the setup assistant, its next button controls the sequence (control + onmode); the
 * component has its own button, e.g. in the settings.
 */
export type ImportZustand = { aktion: { text: string; aus?: boolean } | null; laedt: boolean };
export type ImportSteuerung = { weiter: () => void };

// Cutting long answers (hundreds of memories) into parts: each request remains fast, the output of
// the model is not cut off, and the progress is real instead of being done.
const TEIL_ZEICHEN = 5000;
const SPEICHER_BLOCK = 200;
export function teileText(text: string, max = TEIL_ZEICHEN): string[] {
  const teile: string[] = [];
  let aktuell = "";
  for (const zeile of text.split(/\r?\n/)) {
    if (aktuell && aktuell.length + zeile.length + 1 > max) { teile.push(aktuell); aktuell = ""; }
    aktuell = aktuell ? aktuell + "\n" + zeile : zeile;
    while (aktuell.length > max) { teile.push(aktuell.slice(0, max)); aktuell = aktuell.slice(max); }
  }
  if (aktuell.trim()) teile.push(aktuell);
  return teile.filter((t) => t.trim());
}

type Fortschritt = { was: "lesen" | "speichern"; fertig: number; gesamt: number; gefunden: number; seit: number };
type ExportVorschau = { daten: unknown; uebersicht: Record<string, number>; erstelltAm: string | null };

const IMPORT_TEILE = [
  { key: "erinnerungen", label: "Erinnerungen", tabelle: "lukas_memories" },
  { key: "ziele", label: "Ziele", tabelle: "lukas_goals" },
  { key: "tagebuch", label: "Tagebuch", tabelle: "lukas_diary" },
  { key: "skills", label: "Skills (als Entwurf)", tabelle: "lukas_skills" },
  { key: "firmenwissen", label: "Firmenwissen", tabelle: "lukas_firmenwissen" },
  { key: "profil", label: "Profil", tabelle: "lukas_profil" },
] as const;

export function ErinnerungsImport({ onFertig, onAbschluss, onZustand, steuerung }: {
  onFertig?: (anzahl: number) => void;
  /** "No, that's it" after an import (assistant: next step). */
  onAbschluss?: () => void;
  onZustand?: (z: ImportZustand) => void;
  steuerung?: Ref<ImportSteuerung>;
}) {
  const { t, locale } = useSprache();
  const [anbieter, setAnbieter] = useState<KiAnbieter | null>(null);
  const [text, setText] = useState("");
  const [kopiert, setKopiert] = useState(false);
  const [fortschritt, setFortschritt] = useState<Fortschritt | null>(null);
  const [laedtDatei, setLaedtDatei] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [vorschlaege, setVorschlaege] = useState<ErinnerungsVorschlag[] | null>(null);
  const [gewaehlt, setGewaehlt] = useState<Set<number>>(new Set());
  const [exportVorschau, setExportVorschau] = useState<ExportVorschau | null>(null);
  const [teile, setTeile] = useState<Record<string, boolean>>({ erinnerungen: true, ziele: true, tagebuch: true, skills: true, firmenwissen: true, profil: false });
  const [ergebnis, setErgebnis] = useState<{ anbieter: KiAnbieter; text: string } | null>(null);
  const [erledigt, setErledigt] = useState<Record<string, number>>({});
  const [, setTakt] = useState(0);
  const dateiFeld = useRef<HTMLInputElement>(null);
  const oben = useRef<HTMLDivElement>(null);
  const gesteuert = Boolean(steuerung);
  const laedt = Boolean(fortschritt) || laedtDatei;

  // Seconds display during reading.
  useEffect(() => {
    if (!fortschritt) return;
    const t = setInterval(() => setTakt((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [fortschritt]);

  // When switching to Preview, Progress or Result, show the beginning of the range instead of
  // jumping to the prompt.
  const phase = ergebnis ? "fertig" : fortschritt ? "laeuft" : vorschlaege ? "vorschau" : exportVorschau ? "export" : anbieter ? "eingabe" : "auswahl";
  useEffect(() => {
    if (phase === "eingabe" || phase === "auswahl") return;
    oben.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, [phase]);

  const zurueck = () => { setAnbieter(null); setText(""); setVorschlaege(null); setExportVorschau(null); setFehler(null); setErgebnis(null); };

  const kopieren = async () => {
    if (!anbieter) return;
    try { await navigator.clipboard.writeText(importPrompt(anbieter, t)); setKopiert(true); setTimeout(() => setKopiert(false), 2000); }
    catch { setFehler(t("Could not copy. Select the text and copy it manually.")); }
  };

  const aufteilen = async () => {
    if (!anbieter || !text.trim() || laedt) return;
    const stuecke = teileText(text);
    const gefunden: ErinnerungsVorschlag[] = [];
    const gesehen = new Set<string>();
    setFehler(null);
    setFortschritt({ was: "lesen", fertig: 0, gesamt: stuecke.length, gefunden: 0, seit: Date.now() });
    try {
      for (let i = 0; i < stuecke.length; i++) {
        const r = await api<{ vorschlaege: ErinnerungsVorschlag[] }>("/lukas/erinnerungen/vorschau", { body: { text: stuecke[i], anbieter: anbieter.id } });
        for (const v of r.vorschlaege) {
          const schluessel = v.inhalt.toLowerCase().replace(/\s+/g, " ").trim();
          if (gesehen.has(schluessel)) continue;
          gesehen.add(schluessel); gefunden.push(v);
        }
        setFortschritt((f) => f && { ...f, fertig: i + 1, gefunden: gefunden.length });
      }
      setVorschlaege(gefunden);
      setGewaehlt(new Set(gefunden.map((_, i) => i)));
      if (!gefunden.length) setFehler(t("I could not find any memories in that text."));
    } catch (e) {
      if (gefunden.length) { setVorschlaege(gefunden); setGewaehlt(new Set(gefunden.map((_, i) => i))); }
      setFehler((e instanceof Error ? apiMessage(e.message, t) : t("Could not split the text into memories")) + (gefunden.length ? t(" — {v1} memories found so far are listed below.", { v1: gefunden.length }) : ""));
    } finally { setFortschritt(null); }
  };

  const abgeschlossen = (a: KiAnbieter, anzahl: number, meldung: string) => {
    setErledigt((e) => ({ ...e, [a.id]: (e[a.id] ?? 0) + anzahl }));
    setErgebnis({ anbieter: a, text: meldung });
    onFertig?.(anzahl);
  };

  const uebernehmen = async () => {
    if (!anbieter || !vorschlaege || laedt) return;
    const eintraege = vorschlaege.filter((_, i) => gewaehlt.has(i));
    if (!eintraege.length) return;
    setFehler(null);
    setFortschritt({ was: "speichern", fertig: 0, gesamt: eintraege.length, gefunden: 0, seit: Date.now() });
    let gespeichert = 0;
    try {
      for (let i = 0; i < eintraege.length; i += SPEICHER_BLOCK) {
        const r = await api<{ gespeichert: number }>("/lukas/erinnerungen/import", { body: { eintraege: eintraege.slice(i, i + SPEICHER_BLOCK), anbieter: anbieter.id } });
        gespeichert += r.gespeichert;
        setFortschritt((f) => f && { ...f, fertig: Math.min(i + SPEICHER_BLOCK, eintraege.length) });
      }
      setVorschlaege(null); setText("");
      abgeschlossen(anbieter, gespeichert, t("Imported {v1} memories from {v2}.", { v1: gespeichert, v2: t(anbieter.name) }));
    } catch (e) {
      if (gespeichert) onFertig?.(gespeichert);
      setFehler((e instanceof Error ? apiMessage(e.message, t) : t("Saving failed")) + (gespeichert ? t(" ({v1} were already saved.)", { v1: gespeichert }) : ""));
    } finally { setFortschritt(null); }
  };

  const exportWaehlen = async (datei: File | undefined) => {
    if (!datei) return;
    setLaedtDatei(true); setFehler(null);
    try {
      const daten = JSON.parse(await leseDatei(datei, 30 * 1024 * 1024));
      const r = await api<{ uebersicht: Record<string, number>; erstelltAm: string | null }>("/lukas/sicherung/import/vorschau", { body: { daten } });
      setExportVorschau({ daten, ...r });
    } catch (e) { setFehler(e instanceof SyntaxError ? t("This file contains invalid JSON.") : e instanceof Error ? apiMessage(e.message, t) : t("Could not read file")); }
    finally { setLaedtDatei(false); if (dateiFeld.current) dateiFeld.current.value = ""; }
  };

  const exportEinlesen = async () => {
    if (!exportVorschau || !anbieter || laedt) return;
    setLaedtDatei(true); setFehler(null);
    try {
      const r = await api<{ eingelesen: Record<string, number> }>("/lukas/sicherung/import", { body: { daten: exportVorschau.daten, auswahl: teile } });
      const summe = Object.values(r.eingelesen).reduce((a, b) => a + b, 0);
      setExportVorschau(null);
      abgeschlossen(anbieter, summe, t("Imported {v1}.", { v1: Object.entries(r.eingelesen).map(([k, v]) => `${v} ${k}`).join(", ") || "nichts" }));
    } catch (e) { setFehler(e instanceof Error ? apiMessage(e.message, t) : t("Import failed")); }
    finally { setLaedtDatei(false); }
  };

  // What the next button of the assistant should do right now.
  const aktion: ImportZustand["aktion"] =
    phase === "vorschau" ? { text: t("Import {v1}", { v1: gewaehlt.size }), aus: !gewaehlt.size }
    : phase === "export" ? { text: t("Import") }
    : phase === "eingabe" && !anbieter?.datei && text.trim() ? { text: t("Continue") }
    : phase === "laeuft" ? { text: fortschritt?.was === "speichern" ? t("Saving …") : t("Reading …"), aus: true }
    : null;
  const weiterRef = useRef<() => void>(() => {});
  weiterRef.current = () => {
    if (phase === "vorschau") void uebernehmen();
    else if (phase === "export") void exportEinlesen();
    else if (phase === "eingabe") void aufteilen();
  };
  useImperativeHandle(steuerung, () => ({ weiter: () => weiterRef.current() }), []);
  const aktionText = aktion?.text, aktionAus = aktion?.aus;
  useEffect(() => {
    onZustand?.({ aktion: aktionText ? { text: aktionText, aus: aktionAus } : null, laedt });
  }, [aktionText, aktionAus, laedt, onZustand]);

  if (ergebnis) {
    const offen = KI_ANBIETER.filter((a) => !(a.id in erledigt));
    return (
      <motion.div ref={oben} className="ki-ablauf" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
        <p role="status" className="ki-ok"><Check size={15} /> {ergebnis.text}</p>
        {offen.length > 0 && (
          <div className="ki-nochmal">
            <p className="ki-titel">{t("Do you want to bring over memories from another AI?")}</p>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => { setErgebnis(null); setAnbieter(null); }}><Plus size={16} /> {t("Yes, choose another AI")}</Button>
              {onAbschluss && <Button variant="outline" onClick={onAbschluss}>{t("No, continue")}</Button>}
            </div>
          </div>
        )}
      </motion.div>
    );
  }

  if (!anbieter) {
    return (
      <div className="ki-raster" role="group" aria-label={t("Choose an app")}>
        {KI_ANBIETER.map((a, i) => {
          const fertig = a.id in erledigt;
          return (
            <motion.button
              key={a.id} type="button" className={`ki-karte${fertig ? " ki-karte--fertig" : ""}`}
              disabled={fertig} aria-disabled={fertig}
              aria-label={fertig ? t("{v1} already imported ({v2})", { v1: t(a.name), v2: erledigt[a.id] }) : t(a.name)}
              initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.04, type: "spring", stiffness: 260, damping: 24 }}
              whileHover={fertig ? undefined : { y: -3 }} whileTap={fertig ? undefined : { scale: 0.97 }}
              onClick={() => { if (!fertig) { setAnbieter(a); setErgebnis(null); } }}
            >
              {fertig && <span className="ki-karte-haken" aria-hidden="true"><Check size={12} strokeWidth={3} /></span>}
              <AnbieterLogo a={a} />
              <span className="ki-name">{t(a.name)}</span>
            </motion.button>
          );
        })}
      </div>
    );
  }

  return (
    <motion.div ref={oben} className="ki-ablauf" initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }}>
      <button type="button" className="ki-zurueck" onClick={zurueck} disabled={laedt}><ArrowLeft size={15} aria-hidden="true" /> {t("Choose another app")}</button>
      <div className="ki-kopf">
        <AnbieterLogo a={anbieter} />
        <div>
          <p className="ki-titel">{t(anbieter.name)}</p>
          <p className="ki-hinweis">{t(anbieter.hinweis)}</p>
        </div>
      </div>

      {fortschritt ? (
        <FortschrittsAnzeige f={fortschritt} />
      ) : anbieter.datei ? (
        exportVorschau ? (
          <div className="ki-auswahl">
            <p className="text-sm text-muted-foreground">Export{exportVorschau.erstelltAm ? t(" from {date}", { date: new Date(exportVorschau.erstelltAm).toLocaleString(locale) }) : ""}{t(". What do you want to import?")}</p>
            {IMPORT_TEILE.map((part) => (
              <label key={part.key} className="ki-haken">
                <input type="checkbox" checked={teile[part.key]} onChange={(e) => setTeile((s) => ({ ...s, [part.key]: e.target.checked }))} />
                <span>{t(part.label)}</span>
                <span className="ki-anzahl">{exportVorschau.uebersicht[part.tabelle] ?? 0}</span>
              </label>
            ))}
            {!gesteuert && <Button onClick={exportEinlesen} disabled={laedt}>{laedt ? <Loader2 className="animate-spin" size={16} /> : <Check size={16} />} {t("Import")}</Button>}
          </div>
        ) : (
          <>
            <input ref={dateiFeld} type="file" accept="application/json,.json" className="sr-only" onChange={(e) => exportWaehlen(e.target.files?.[0])} />
            <Button variant="outline" onClick={() => dateiFeld.current?.click()} disabled={laedt}>
              {laedt ? <Loader2 className="animate-spin" size={16} /> : <FileUp size={16} />} {t("Select export file")}
            </Button>
          </>
        )
      ) : vorschlaege ? (
        <div className="ki-vorschau">
          <p className="ki-hinweis">{t("Lukas split your text into separate memories. Uncheck any that are wrong. Only checked memories will be saved.")}</p>
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm text-muted-foreground">{gewaehlt.size} {t("of")} {vorschlaege.length} {t("selected")}</p>
            <button type="button" className="text-sm underline" onClick={() => setGewaehlt(gewaehlt.size === vorschlaege.length ? new Set() : new Set(vorschlaege.map((_, i) => i)))}>
              {gewaehlt.size === vorschlaege.length ? t("None") : t("All")}
            </button>
          </div>
          <ul className="ki-liste">
            {vorschlaege.map((v, i) => (
              <li key={i}>
                <label className="ki-haken">
                  <input type="checkbox" checked={gewaehlt.has(i)} onChange={(e) => setGewaehlt((s) => { const n = new Set(s); if (e.target.checked) n.add(i); else n.delete(i); return n; })} />
                  <span>{v.inhalt}</span>
                  <span className="ki-anzahl">{v.kategorie}</span>
                </label>
              </li>
            ))}
          </ul>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setVorschlaege(null)}>{t("Edit text")}</Button>
            {!gesteuert && <Button onClick={uebernehmen} disabled={laedt || !gewaehlt.size}><Check size={16} /> {t("Import {v1}", { v1: gewaehlt.size })}</Button>}
          </div>
        </div>
      ) : (
        <>
          <div className="ki-prompt">
            <div className="ki-prompt-kopf">
              <span>{t("1. Send this prompt to {app}", { app: t(anbieter.name) })}</span>
              <button type="button" onClick={kopieren}>{kopiert ? <><Check size={14} /> {t("Copied")}</> : <><ClipboardCopy size={14} /> {t("Copy")}</>}</button>
            </div>
            <pre>{importPrompt(anbieter, t)}</pre>
          </div>
          <label className="ki-label" htmlFor="ki-antwort">{t("2. Paste the reply here")}</label>
          <Textarea id="ki-antwort" rows={7} value={text} onChange={(e) => setText(e.target.value)} placeholder={t("- My name is …\n- I work as …")} />
          <p className="ki-hinweis">3. {gesteuert ? t("Continue") : t("Split into memories")}{t(". Lukas will split the text into separate memories. You can review the list and decide what to save.")}</p>
          {!gesteuert && (
            <Button onClick={aufteilen} disabled={laedt || !text.trim()}>
              <Sparkles size={16} /> {t("Split into memories")}
            </Button>
          )}
        </>
      )}

      <AnimatePresence>
        {fehler && <motion.p key="f" role="alert" className="ki-fehler" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>{fehler}</motion.p>}
      </AnimatePresence>
    </motion.div>
  );
}

function FortschrittsAnzeige({ f }: { f: Fortschritt }) {
  const t = useT();
  const sekunden = Math.max(0, Math.round((Date.now() - f.seit) / 1000));
  const lesen = f.was === "lesen";
  // A part is running straight: Show half step so that the bar is not standing.
  const anteil = f.gesamt ? Math.min(1, (f.fertig + (f.fertig < f.gesamt ? 0.5 : 0)) / f.gesamt) : 0;
  const titel = lesen
    ? f.gesamt > 1 ? t("Reading part {v1} of {v2} …", { v1: Math.min(f.fertig + 1, f.gesamt), v2: f.gesamt }) : t("Lukas is reading your text …")
    : t("Saving {v1} memories …", { v1: f.gesamt });
  return (
    <div className="ki-fortschritt" role="status" aria-live="polite">
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="font-medium"><Loader2 size={14} className="mr-1 inline animate-spin" aria-hidden="true" />{titel}</span>
        <span className="text-muted-foreground tabular-nums">{sekunden} s</span>
      </div>
      <div className="ki-balken" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(anteil * 100)} aria-label={t("Progress")}>
        <span style={{ width: `${Math.max(6, anteil * 100)}%` }} />
      </div>
      <p className="ki-hinweis">
        {lesen
          ? t("Found {v1} memories{v2}. Each item is identified and categorized individually{v3}.", { v1: f.gefunden, v2: f.gesamt > 1 ? t(" · reading long texts in {v1} parts", { v1: f.gesamt }) : "", v3: f.gesamt > 1 ? "" : t(" — this can take up to a minute for many items") })
          : t("Saved {v1} of {v2}.", { v1: f.fertig, v2: f.gesamt })}
      </p>
    </div>
  );
}

function AnbieterLogo({ a }: { a: KiAnbieter }) {
  return (
    <span className="ki-logo" style={{ background: a.farbe }} aria-hidden="true">
      {a.logo ? <KiLogo id={a.logo} groesse={22} />
        : a.datei ? <FileJson size={20} />
        : a.id === "sonstige" ? <MoreHorizontal size={20} />
        : a.kuerzel}
    </span>
  );
}

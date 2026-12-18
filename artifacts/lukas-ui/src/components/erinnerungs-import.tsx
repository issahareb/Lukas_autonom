// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "@/lib/api-message";
import { useSprache, useT } from "@/lib/i18n";
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, ClipboardCopy, FileUp, Loader2, Sparkles, ArrowLeft, FileJson, MoreHorizontal, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { KI_ANBIETER, importPrompt, type KiAnbieter } from "@/lib/ki-anbieter";
import { KiLogo } from "@/components/ki-logo";
import { api, leseDatei, type ErinnerungsVorschlag } from "@/lib/lukas-api";

/*
 * Erinnerungen aus einer anderen KI-App (oder einem Lukas-Export) holen.
 * Wird im Einrichtungsassistenten und in den Einstellungen benutzt.
 *
 * Ablauf: Anbieter waehlen → Prompt kopieren → Antwort einfuegen → Lukas
 * teilt den Text in einzelne Erinnerungen auf (mit Fortschritt; lange Texte
 * in Teilen) → abwaehlen, was nicht stimmt → uebernehmen → "Noch eine KI?".
 * Gespeichert wird nur, was angehakt ist. Bereits uebernommene Anbieter sind
 * in der Auswahl abgehakt und gesperrt.
 *
 * Im Einrichtungsassistenten steuert dessen Weiter-Knopf den Ablauf
 * (steuerung + onZustand); eigenstaendig, z. B. in den Einstellungen, hat die
 * Komponente eigene Knoepfe.
 */
export type ImportZustand = { aktion: { text: string; aus?: boolean } | null; laedt: boolean };
export type ImportSteuerung = { weiter: () => void };

// Lange Antworten (Hunderte Erinnerungen) in Teile schneiden: jede Anfrage
// bleibt schnell, die Ausgabe des Modells wird nicht abgeschnitten, und der
// Fortschritt ist echt statt geschaetzt.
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
  /** "Nein, das war's" nach einem Import (Assistent: naechster Schritt). */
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

  // Sekundenanzeige waehrend des Lesens.
  useEffect(() => {
    if (!fortschritt) return;
    const t = setInterval(() => setTakt((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [fortschritt]);

  // Beim Wechsel zu Vorschau, Fortschritt oder Ergebnis den Anfang des
  // Bereichs zeigen, statt die Seite zum Prompt springen zu lassen.
  const phase = ergebnis ? "fertig" : fortschritt ? "laeuft" : vorschlaege ? "vorschau" : exportVorschau ? "export" : anbieter ? "eingabe" : "auswahl";
  useEffect(() => {
    if (phase === "eingabe" || phase === "auswahl") return;
    oben.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, [phase]);

  const zurueck = () => { setAnbieter(null); setText(""); setVorschlaege(null); setExportVorschau(null); setFehler(null); setErgebnis(null); };

  const kopieren = async () => {
    if (!anbieter) return;
    try { await navigator.clipboard.writeText(importPrompt(anbieter, t)); setKopiert(true); setTimeout(() => setKopiert(false), 2000); }
    catch { setFehler(t("Kopieren ging nicht — markiere den Text und kopiere ihn selbst.")); }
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
      if (!gefunden.length) setFehler(t("Darin habe ich keine Erinnerungen gefunden."));
    } catch (e) {
      if (gefunden.length) { setVorschlaege(gefunden); setGewaehlt(new Set(gefunden.map((_, i) => i))); }
      setFehler((e instanceof Error ? apiMessage(e.message, t) : t("Aufteilen fehlgeschlagen")) + (gefunden.length ? t(" — {v1} bis dahin gefundene Erinnerungen stehen unten.", { v1: gefunden.length }) : ""));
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
      abgeschlossen(anbieter, gespeichert, t("{v1} Erinnerungen aus {v2} übernommen.", { v1: gespeichert, v2: t(anbieter.name) }));
    } catch (e) {
      if (gespeichert) onFertig?.(gespeichert);
      setFehler((e instanceof Error ? apiMessage(e.message, t) : t("Speichern fehlgeschlagen")) + (gespeichert ? t(" ({v1} wurden schon gespeichert.)", { v1: gespeichert }) : ""));
    } finally { setFortschritt(null); }
  };

  const exportWaehlen = async (datei: File | undefined) => {
    if (!datei) return;
    setLaedtDatei(true); setFehler(null);
    try {
      const daten = JSON.parse(await leseDatei(datei, 30 * 1024 * 1024));
      const r = await api<{ uebersicht: Record<string, number>; erstelltAm: string | null }>("/lukas/sicherung/import/vorschau", { body: { daten } });
      setExportVorschau({ daten, ...r });
    } catch (e) { setFehler(e instanceof SyntaxError ? t("Die Datei ist kein gültiges JSON.") : e instanceof Error ? apiMessage(e.message, t) : t("Datei konnte nicht gelesen werden")); }
    finally { setLaedtDatei(false); if (dateiFeld.current) dateiFeld.current.value = ""; }
  };

  const exportEinlesen = async () => {
    if (!exportVorschau || !anbieter || laedt) return;
    setLaedtDatei(true); setFehler(null);
    try {
      const r = await api<{ eingelesen: Record<string, number> }>("/lukas/sicherung/import", { body: { daten: exportVorschau.daten, auswahl: teile } });
      const summe = Object.values(r.eingelesen).reduce((a, b) => a + b, 0);
      setExportVorschau(null);
      abgeschlossen(anbieter, summe, t("Übernommen: {v1}.", { v1: Object.entries(r.eingelesen).map(([k, v]) => `${v} ${k}`).join(", ") || "nichts" }));
    } catch (e) { setFehler(e instanceof Error ? apiMessage(e.message, t) : t("Einlesen fehlgeschlagen")); }
    finally { setLaedtDatei(false); }
  };

  // Was der Weiter-Knopf des Assistenten gerade tun soll.
  const aktion: ImportZustand["aktion"] =
    phase === "vorschau" ? { text: t("{v1} übernehmen", { v1: gewaehlt.size }), aus: !gewaehlt.size }
    : phase === "export" ? { text: t("Übernehmen") }
    : phase === "eingabe" && !anbieter?.datei && text.trim() ? { text: t("Weiter") }
    : phase === "laeuft" ? { text: fortschritt?.was === "speichern" ? t("Speichert …") : t("Liest …"), aus: true }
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
            <p className="ki-titel">{t("Nutzt du noch eine andere KI, deren Erinnerungen du mitbringen willst?")}</p>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => { setErgebnis(null); setAnbieter(null); }}><Plus size={16} /> {t("Ja, weitere KI wählen")}</Button>
              {onAbschluss && <Button variant="outline" onClick={onAbschluss}>{t("Nein, weiter")}</Button>}
            </div>
          </div>
        )}
      </motion.div>
    );
  }

  if (!anbieter) {
    return (
      <div className="ki-raster" role="group" aria-label={t("App auswählen")}>
        {KI_ANBIETER.map((a, i) => {
          const fertig = a.id in erledigt;
          return (
            <motion.button
              key={a.id} type="button" className={`ki-karte${fertig ? " ki-karte--fertig" : ""}`}
              disabled={fertig} aria-disabled={fertig}
              aria-label={fertig ? t("{v1}: bereits übernommen ({v2})", { v1: t(a.name), v2: erledigt[a.id] }) : t(a.name)}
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
      <button type="button" className="ki-zurueck" onClick={zurueck} disabled={laedt}><ArrowLeft size={15} aria-hidden="true" /> {t("Andere App wählen")}</button>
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
            <p className="text-sm text-muted-foreground">Export{exportVorschau.erstelltAm ? t(" vom {date}", { date: new Date(exportVorschau.erstelltAm).toLocaleString(locale) }) : ""}{t(". Was soll übernommen werden?")}</p>
            {IMPORT_TEILE.map((part) => (
              <label key={part.key} className="ki-haken">
                <input type="checkbox" checked={teile[part.key]} onChange={(e) => setTeile((s) => ({ ...s, [part.key]: e.target.checked }))} />
                <span>{t(part.label)}</span>
                <span className="ki-anzahl">{exportVorschau.uebersicht[part.tabelle] ?? 0}</span>
              </label>
            ))}
            {!gesteuert && <Button onClick={exportEinlesen} disabled={laedt}>{laedt ? <Loader2 className="animate-spin" size={16} /> : <Check size={16} />} {t("Übernehmen")}</Button>}
          </div>
        ) : (
          <>
            <input ref={dateiFeld} type="file" accept="application/json,.json" className="sr-only" onChange={(e) => exportWaehlen(e.target.files?.[0])} />
            <Button variant="outline" onClick={() => dateiFeld.current?.click()} disabled={laedt}>
              {laedt ? <Loader2 className="animate-spin" size={16} /> : <FileUp size={16} />} {t("Export-Datei wählen")}
            </Button>
          </>
        )
      ) : vorschlaege ? (
        <div className="ki-vorschau">
          <p className="ki-hinweis">{t("So hat Lukas deinen Text aufgeteilt. Nimm den Haken weg bei allem, was nicht stimmt — nur Angehaktes wird gespeichert.")}</p>
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm text-muted-foreground">{gewaehlt.size} {t("von")} {vorschlaege.length} {t("ausgewählt")}</p>
            <button type="button" className="text-sm underline" onClick={() => setGewaehlt(gewaehlt.size === vorschlaege.length ? new Set() : new Set(vorschlaege.map((_, i) => i)))}>
              {gewaehlt.size === vorschlaege.length ? t("Keine") : t("Alle")}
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
            <Button variant="outline" onClick={() => setVorschlaege(null)}>{t("Text ändern")}</Button>
            {!gesteuert && <Button onClick={uebernehmen} disabled={laedt || !gewaehlt.size}><Check size={16} /> {t("{v1} übernehmen", { v1: gewaehlt.size })}</Button>}
          </div>
        </div>
      ) : (
        <>
          <div className="ki-prompt">
            <div className="ki-prompt-kopf">
              <span>{t("1. Diesen Prompt in {app} abschicken", { app: t(anbieter.name) })}</span>
              <button type="button" onClick={kopieren}>{kopiert ? <><Check size={14} /> {t("Kopiert")}</> : <><ClipboardCopy size={14} /> {t("Kopieren")}</>}</button>
            </div>
            <pre>{importPrompt(anbieter, t)}</pre>
          </div>
          <label className="ki-label" htmlFor="ki-antwort">{t("2. Die Antwort hier einfügen")}</label>
          <Textarea id="ki-antwort" rows={7} value={text} onChange={(e) => setText(e.target.value)} placeholder={t("- Ich heiße …\n- Ich arbeite als …")} />
          <p className="ki-hinweis">3. {gesteuert ? t("Weiter") : t("In Erinnerungen aufteilen")}{t(": Lukas zerlegt den Text in einzelne Erinnerungen. Du siehst sie danach als Liste und entscheidest, was gespeichert wird.")}</p>
          {!gesteuert && (
            <Button onClick={aufteilen} disabled={laedt || !text.trim()}>
              <Sparkles size={16} /> {t("In Erinnerungen aufteilen")}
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
  // Ein Teil laeuft gerade: halben Schritt anzeigen, damit der Balken nicht steht.
  const anteil = f.gesamt ? Math.min(1, (f.fertig + (f.fertig < f.gesamt ? 0.5 : 0)) / f.gesamt) : 0;
  const titel = lesen
    ? f.gesamt > 1 ? t("Lese Teil {v1} von {v2} …", { v1: Math.min(f.fertig + 1, f.gesamt), v2: f.gesamt }) : t("Lukas liest deinen Text …")
    : t("Speichere {v1} Erinnerungen …", { v1: f.gesamt });
  return (
    <div className="ki-fortschritt" role="status" aria-live="polite">
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="font-medium"><Loader2 size={14} className="mr-1 inline animate-spin" aria-hidden="true" />{titel}</span>
        <span className="text-muted-foreground tabular-nums">{sekunden} s</span>
      </div>
      <div className="ki-balken" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(anteil * 100)} aria-label={t("Fortschritt")}>
        <span style={{ width: `${Math.max(6, anteil * 100)}%` }} />
      </div>
      <p className="ki-hinweis">
        {lesen
          ? t("{v1} Erinnerungen gefunden{v2}. Jede Angabe wird einzeln erkannt und einer Kategorie zugeordnet{v3}.", { v1: f.gefunden, v2: f.gesamt > 1 ? t(" · lange Texte lese ich in {v1} Teilen", { v1: f.gesamt }) : "", v3: f.gesamt > 1 ? "" : t(" — bei vielen Einträgen dauert das bis zu einer Minute") })
          : t("{v1} von {v2} gespeichert.", { v1: f.fertig, v2: f.gesamt })}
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

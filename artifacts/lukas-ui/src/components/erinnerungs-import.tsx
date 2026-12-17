import { useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, ClipboardCopy, FileUp, Loader2, Sparkles, ArrowLeft, FileJson, MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { KI_ANBIETER, type KiAnbieter } from "@/lib/ki-anbieter";
import { KiLogo } from "@/components/ki-logo";
import { api, leseDatei, type ErinnerungsVorschlag } from "@/lib/lukas-api";

/*
 * Erinnerungen aus einer anderen KI-App (oder einem Lukas-Export) holen.
 * Wird im Einrichtungsassistenten und in den Einstellungen benutzt.
 *
 * Ablauf: Anbieter waehlen → Prompt kopieren → Antwort einfuegen → Vorschau
 * pruefen (abwaehlen, was nicht stimmt) → uebernehmen. Gespeichert wird nur,
 * was in der Vorschau angehakt ist.
 */
type ExportVorschau = { daten: unknown; uebersicht: Record<string, number>; erstelltAm: string | null };

const IMPORT_TEILE = [
  { key: "erinnerungen", label: "Erinnerungen", tabelle: "lukas_memories" },
  { key: "ziele", label: "Ziele", tabelle: "lukas_goals" },
  { key: "tagebuch", label: "Tagebuch", tabelle: "lukas_diary" },
  { key: "skills", label: "Skills (als Entwurf)", tabelle: "lukas_skills" },
  { key: "firmenwissen", label: "Firmenwissen", tabelle: "lukas_firmenwissen" },
  { key: "profil", label: "Profil", tabelle: "lukas_profil" },
] as const;

export function ErinnerungsImport({ onFertig }: { onFertig?: (anzahl: number) => void }) {
  const [anbieter, setAnbieter] = useState<KiAnbieter | null>(null);
  const [text, setText] = useState("");
  const [kopiert, setKopiert] = useState(false);
  const [laedt, setLaedt] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [vorschlaege, setVorschlaege] = useState<ErinnerungsVorschlag[] | null>(null);
  const [gewaehlt, setGewaehlt] = useState<Set<number>>(new Set());
  const [exportVorschau, setExportVorschau] = useState<ExportVorschau | null>(null);
  const [teile, setTeile] = useState<Record<string, boolean>>({ erinnerungen: true, ziele: true, tagebuch: true, skills: true, firmenwissen: true, profil: false });
  const [ergebnis, setErgebnis] = useState<string | null>(null);
  const dateiFeld = useRef<HTMLInputElement>(null);

  const zurueck = () => { setAnbieter(null); setText(""); setVorschlaege(null); setExportVorschau(null); setFehler(null); setErgebnis(null); };

  const kopieren = async () => {
    if (!anbieter) return;
    try { await navigator.clipboard.writeText(anbieter.prompt); setKopiert(true); setTimeout(() => setKopiert(false), 2000); }
    catch { setFehler("Kopieren ging nicht — markiere den Text und kopiere ihn selbst."); }
  };

  const vorschau = async () => {
    if (!anbieter || !text.trim()) return;
    setLaedt(true); setFehler(null);
    try {
      const r = await api<{ vorschlaege: ErinnerungsVorschlag[] }>("/lukas/erinnerungen/vorschau", { body: { text, anbieter: anbieter.id } });
      setVorschlaege(r.vorschlaege);
      setGewaehlt(new Set(r.vorschlaege.map((_, i) => i)));
      if (!r.vorschlaege.length) setFehler("Darin habe ich keine Erinnerungen gefunden.");
    } catch (e) { setFehler(e instanceof Error ? e.message : "Vorschau fehlgeschlagen"); }
    finally { setLaedt(false); }
  };

  const uebernehmen = async () => {
    if (!anbieter || !vorschlaege) return;
    setLaedt(true); setFehler(null);
    try {
      const eintraege = vorschlaege.filter((_, i) => gewaehlt.has(i));
      const r = await api<{ gespeichert: number }>("/lukas/erinnerungen/import", { body: { eintraege, anbieter: anbieter.id } });
      setErgebnis(`${r.gespeichert} Erinnerungen übernommen.`);
      setVorschlaege(null); setText("");
      onFertig?.(r.gespeichert);
    } catch (e) { setFehler(e instanceof Error ? e.message : "Speichern fehlgeschlagen"); }
    finally { setLaedt(false); }
  };

  const exportWaehlen = async (datei: File | undefined) => {
    if (!datei) return;
    setLaedt(true); setFehler(null);
    try {
      const daten = JSON.parse(await leseDatei(datei, 30 * 1024 * 1024));
      const r = await api<{ uebersicht: Record<string, number>; erstelltAm: string | null }>("/lukas/sicherung/import/vorschau", { body: { daten } });
      setExportVorschau({ daten, ...r });
    } catch (e) { setFehler(e instanceof SyntaxError ? "Die Datei ist kein gültiges JSON." : e instanceof Error ? e.message : "Datei konnte nicht gelesen werden"); }
    finally { setLaedt(false); if (dateiFeld.current) dateiFeld.current.value = ""; }
  };

  const exportEinlesen = async () => {
    if (!exportVorschau) return;
    setLaedt(true); setFehler(null);
    try {
      const r = await api<{ eingelesen: Record<string, number> }>("/lukas/sicherung/import", { body: { daten: exportVorschau.daten, auswahl: teile } });
      const summe = Object.values(r.eingelesen).reduce((a, b) => a + b, 0);
      setErgebnis(`Übernommen: ${Object.entries(r.eingelesen).map(([k, v]) => `${v} ${k}`).join(", ") || "nichts"}.`);
      setExportVorschau(null);
      onFertig?.(summe);
    } catch (e) { setFehler(e instanceof Error ? e.message : "Einlesen fehlgeschlagen"); }
    finally { setLaedt(false); }
  };

  if (!anbieter) {
    return (
      <div className="ki-raster" role="list">
        {KI_ANBIETER.map((a, i) => (
          <motion.button
            key={a.id} type="button" role="listitem" className="ki-karte"
            initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.04, type: "spring", stiffness: 260, damping: 24 }}
            whileHover={{ y: -3 }} whileTap={{ scale: 0.97 }}
            onClick={() => { setAnbieter(a); setErgebnis(null); }}
          >
            <AnbieterLogo a={a} />
            <span className="ki-name">{a.name}</span>
          </motion.button>
        ))}
      </div>
    );
  }

  return (
    <motion.div className="ki-ablauf" initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }}>
      <button type="button" className="ki-zurueck" onClick={zurueck}><ArrowLeft size={15} aria-hidden="true" /> Andere App wählen</button>
      <div className="ki-kopf">
        <AnbieterLogo a={anbieter} />
        <div>
          <p className="ki-titel">{anbieter.name}</p>
          <p className="ki-hinweis">{anbieter.hinweis}</p>
        </div>
      </div>

      {anbieter.datei ? (
        exportVorschau ? (
          <div className="ki-auswahl">
            <p className="text-sm text-muted-foreground">Export{exportVorschau.erstelltAm ? ` vom ${new Date(exportVorschau.erstelltAm).toLocaleString("de-DE")}` : ""}. Was soll übernommen werden?</p>
            {IMPORT_TEILE.map((t) => (
              <label key={t.key} className="ki-haken">
                <input type="checkbox" checked={teile[t.key]} onChange={(e) => setTeile((s) => ({ ...s, [t.key]: e.target.checked }))} />
                <span>{t.label}</span>
                <span className="ki-anzahl">{exportVorschau.uebersicht[t.tabelle] ?? 0}</span>
              </label>
            ))}
            <Button onClick={exportEinlesen} disabled={laedt}>{laedt ? <Loader2 className="animate-spin" size={16} /> : <Check size={16} />} Übernehmen</Button>
          </div>
        ) : (
          <>
            <input ref={dateiFeld} type="file" accept="application/json,.json" className="sr-only" onChange={(e) => exportWaehlen(e.target.files?.[0])} />
            <Button variant="outline" onClick={() => dateiFeld.current?.click()} disabled={laedt}>
              {laedt ? <Loader2 className="animate-spin" size={16} /> : <FileUp size={16} />} Export-Datei wählen
            </Button>
          </>
        )
      ) : vorschlaege ? (
        <div className="ki-vorschau">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm text-muted-foreground">{gewaehlt.size} von {vorschlaege.length} ausgewählt</p>
            <button type="button" className="text-sm underline" onClick={() => setGewaehlt(gewaehlt.size === vorschlaege.length ? new Set() : new Set(vorschlaege.map((_, i) => i)))}>
              {gewaehlt.size === vorschlaege.length ? "Keine" : "Alle"}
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
            <Button variant="outline" onClick={() => setVorschlaege(null)}>Zurück</Button>
            <Button onClick={uebernehmen} disabled={laedt || !gewaehlt.size}>{laedt ? <Loader2 className="animate-spin" size={16} /> : <Check size={16} />} {gewaehlt.size} übernehmen</Button>
          </div>
        </div>
      ) : (
        <>
          <div className="ki-prompt">
            <div className="ki-prompt-kopf">
              <span>1. Diesen Prompt in {anbieter.name} abschicken</span>
              <button type="button" onClick={kopieren}>{kopiert ? <><Check size={14} /> Kopiert</> : <><ClipboardCopy size={14} /> Kopieren</>}</button>
            </div>
            <pre>{anbieter.prompt}</pre>
          </div>
          <label className="ki-label" htmlFor="ki-antwort">2. Die Antwort hier einfügen</label>
          <Textarea id="ki-antwort" rows={7} value={text} onChange={(e) => setText(e.target.value)} placeholder="- Ich heiße …&#10;- Ich arbeite als …" />
          <Button onClick={vorschau} disabled={laedt || !text.trim()}>
            {laedt ? <Loader2 className="animate-spin" size={16} /> : <Sparkles size={16} />} Vorschau erstellen
          </Button>
        </>
      )}

      <AnimatePresence>
        {fehler && <motion.p key="f" role="alert" className="ki-fehler" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>{fehler}</motion.p>}
        {ergebnis && <motion.p key="e" role="status" className="ki-ok" initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }}><Check size={15} /> {ergebnis}</motion.p>}
      </AnimatePresence>
    </motion.div>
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

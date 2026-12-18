// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "@/lib/api-message";
import { useT } from "@/lib/i18n";
import { useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, FileUp, Globe, Loader2, Sparkles, Type } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api, leseDatei, BEREICH_NAMEN, type WissensVorschlag } from "@/lib/lukas-api";

/*
 * Firmenwissen einlesen: Webseite, Datei oder eingefuegter Text. Lukas
 * gliedert es in Eintraege, du pruefst die Vorschau und speicherst.
 */
type Art = "url" | "datei" | "text";

export function FirmenwissenImport({ startUrl = "", onFertig }: { startUrl?: string; onFertig?: (anzahl: number) => void }) {
  const t = useT();
  const [art, setArt] = useState<Art>(startUrl ? "url" : "text");
  const [url, setUrl] = useState(startUrl);
  const [text, setText] = useState("");
  const [datei, setDatei] = useState<{ name: string; inhalt: string } | null>(null);
  const [laedt, setLaedt] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [vorschlaege, setVorschlaege] = useState<WissensVorschlag[] | null>(null);
  const [gewaehlt, setGewaehlt] = useState<Set<number>>(new Set());
  const [ergebnis, setErgebnis] = useState<string | null>(null);
  const dateiFeld = useRef<HTMLInputElement>(null);

  const quelleDetail = art === "url" ? url : art === "datei" ? datei?.name : undefined;

  const vorschau = async () => {
    setLaedt(true); setFehler(null); setErgebnis(null);
    try {
      const body = art === "url" ? { art, url } : art === "datei" ? { art, text: datei?.inhalt ?? "", dateiname: datei?.name } : { art, text };
      const r = await api<{ vorschlaege: WissensVorschlag[] }>("/lukas/firmenwissen/import/vorschau", { body });
      setVorschlaege(r.vorschlaege);
      setGewaehlt(new Set(r.vorschlaege.map((_, i) => i)));
    } catch (e) { setFehler(e instanceof Error ? apiMessage(e.message, t) : t("Vorschau fehlgeschlagen")); }
    finally { setLaedt(false); }
  };

  const speichern = async () => {
    if (!vorschlaege) return;
    setLaedt(true); setFehler(null);
    try {
      const eintraege = vorschlaege.filter((_, i) => gewaehlt.has(i));
      const r = await api<{ gespeichert: number; fehler: string[] }>("/lukas/firmenwissen/import", { body: { eintraege, quelle: art, quelleDetail } });
      setErgebnis(t("{v1} Einträge gespeichert.{v2}", { v1: r.gespeichert, v2: r.fehler.length ? t(" Übersprungen: {v1}", { v1: r.fehler.join("; ") }) : "" }));
      setVorschlaege(null); setText(""); setDatei(null);
      onFertig?.(r.gespeichert);
    } catch (e) { setFehler(e instanceof Error ? apiMessage(e.message, t) : t("Speichern fehlgeschlagen")); }
    finally { setLaedt(false); }
  };

  const bereit = art === "url" ? !!url.trim() : art === "datei" ? !!datei : !!text.trim();

  return (
    <div className="ki-ablauf">
      {vorschlaege ? (
        <div className="ki-vorschau">
          <p className="text-sm text-muted-foreground">{vorschlaege.length} {t("Einträge erkannt. Abwählen, was nicht hinein soll — bearbeiten kannst du sie danach im Menü Firmenwissen.")}</p>
          <ul className="ki-liste">
            {vorschlaege.map((v, i) => (
              <li key={i}>
                <label className="ki-haken ki-haken--block">
                  <input type="checkbox" checked={gewaehlt.has(i)} onChange={(e) => setGewaehlt((s) => { const n = new Set(s); if (e.target.checked) n.add(i); else n.delete(i); return n; })} />
                  <span>
                    <b>{v.titel}</b> <span className="ki-anzahl">{BEREICH_NAMEN[v.bereich] ?? v.bereich}</span>
                    <span className="ki-auszug">{v.inhalt.slice(0, 220)}{v.inhalt.length > 220 ? " …" : ""}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setVorschlaege(null)}>{t("Zurück")}</Button>
            <Button onClick={speichern} disabled={laedt || !gewaehlt.size}>{laedt ? <Loader2 className="animate-spin" size={16} /> : <Check size={16} />} {gewaehlt.size} {t("speichern")}</Button>
          </div>
        </div>
      ) : (
        <>
          <div className="segmente" role="tablist" aria-label={t("Quelle")}>
            {([["url", Globe, t("Webseite")], ["datei", FileUp, t("Datei")], ["text", Type, "Text"]] as const).map(([id, Icon, label]) => (
              <button key={id} type="button" role="tab" aria-selected={art === id} className="segment" data-aktiv={art === id || undefined} onClick={() => setArt(id)}>
                <Icon size={15} aria-hidden="true" /> {label}
              </button>
            ))}
          </div>
          {art === "url" && <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder={t("https://deine-firma.de")} inputMode="url" aria-label={t("Adresse der Webseite")} />}
          {art === "datei" && (
            <>
              <input ref={dateiFeld} type="file" accept=".txt,.md,.markdown,.json,.csv,.html,text/*" className="sr-only"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  try { setDatei({ name: f.name, inhalt: await leseDatei(f, 5 * 1024 * 1024) }); setFehler(null); }
                  catch (err) { setFehler(err instanceof Error ? apiMessage(err.message, t) : t("Datei konnte nicht gelesen werden")); }
                }} />
              <Button variant="outline" onClick={() => dateiFeld.current?.click()}><FileUp size={16} /> {datei ? datei.name : t("Datei wählen (Text, Markdown, JSON, CSV)")}</Button>
            </>
          )}
          {art === "text" && <Textarea rows={7} value={text} onChange={(e) => setText(e.target.value)} placeholder={t("Leistungen, Preise, Referenzen, Öffnungszeiten, wie du am Telefon genannt werden willst …")} aria-label={t("Firmenwissen als Text")} />}
          <Button onClick={vorschau} disabled={laedt || !bereit}>{laedt ? <Loader2 className="animate-spin" size={16} /> : <Sparkles size={16} />} {t("Einlesen & gliedern")}</Button>
        </>
      )}
      <AnimatePresence>
        {fehler && <motion.p key="f" role="alert" className="ki-fehler" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>{fehler}</motion.p>}
        {ergebnis && <motion.p key="e" role="status" className="ki-ok" initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }}><Check size={15} /> {ergebnis}</motion.p>}
      </AnimatePresence>
    </div>
  );
}

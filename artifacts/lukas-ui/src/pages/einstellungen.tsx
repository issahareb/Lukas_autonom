// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "@/lib/api-message";
import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, Download, Loader2, RotateCcw, SlidersHorizontal, Sparkles, TriangleAlert, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Seite, Karte, Fehler } from "@/components/seite";
import { ErinnerungsImport } from "@/components/erinnerungs-import";
import { Modellwahl } from "@/components/modellwahl";
import { KiVerbinden } from "@/components/ki-verbinden";
import { LanguageSelect } from "@/components/language-select";
import { useSprache, useT } from "@/lib/i18n";
import { HerzschlagEinstellung, PremiumSchalter } from "@/components/betrieb-einstellungen";
import { useEinrichtung } from "@/components/einrichtungs-gate";
import { api, ladeExportHerunter, type Profil } from "@/lib/lukas-api";
import "./einrichtung.css";
import { URHEBER, URHEBER_ZEILE } from "@/lib/urheber";

/*
 * Einstellungen: Profil, Modelle, Erinnerungen mitbringen, Export, Zuruecksetzen.
 *
 * Zuruecksetzen loescht nur Persoenliches (Gespraeche, Erinnerungen, Ziele,
 * Tagebuch, Gelerntes, Skills). Telefonkontakte, Anfragen, Belege,
 * Einstellungen und Zugaenge bleiben. Es geht erst, nachdem der Export
 * heruntergeladen wurde — oder ausdruecklich ohne.
 */
const TABELLEN_NAMEN: Record<string, string> = {
  conversations: "Gespräche", messages: "Nachrichten", memories: "Erinnerungen", goals: "Ziele", diary: "Tagebuch",
  skills: "Skills", erfahrungen: "Erfahrungen", strategies: "Strategien", episodes: "Episoden", claims: "Fakten",
  meldungen: "Meldungen", telefon_gedaechtnis: "Telefon-Gedächtnis",
};

export default function Einstellungen() {
  const t = useT();
  const { stand, neuLaden, oeffnen } = useEinrichtung();
  const [profil, setProfil] = useState<Partial<Profil>>(stand?.profil ?? {});
  const [gespeichert, setGespeichert] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laedt, setLaedt] = useState<string | null>(null);
  const [exportiert, setExportiert] = useState(false);
  const [zaehler, setZaehler] = useState<Record<string, number> | null>(null);
  const [resetOffen, setResetOffen] = useState(false);
  const [wort, setWort] = useState("");
  const [resetErgebnis, setResetErgebnis] = useState<string | null>(null);

  useEffect(() => { if (stand?.profil) setProfil(stand.profil); }, [stand?.profil]);
  useEffect(() => {
    if (!resetOffen) return;
    api<{ persoenlich: Record<string, number> }>("/lukas/sicherung/uebersicht").then((d) => setZaehler(d.persoenlich)).catch(() => setZaehler(null));
  }, [resetOffen]);

  const feld = (key: keyof Profil) => ({
    value: (profil[key] as string | null) ?? "",
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => { setProfil((s) => ({ ...s, [key]: e.target.value })); setGespeichert(false); },
  });

  const speichern = async () => {
    setLaedt("profil"); setFehler(null);
    try { await api("/lukas/profil", { method: "PUT", body: profil }); setGespeichert(true); await neuLaden(); }
    catch (e) { setFehler(e instanceof Error ? apiMessage(e.message, t) : t("Speichern fehlgeschlagen")); }
    finally { setLaedt(null); }
  };

  const exportieren = async () => {
    setLaedt("export"); setFehler(null);
    try { await ladeExportHerunter(); setExportiert(true); }
    catch (e) { setFehler(e instanceof Error ? apiMessage(e.message, t) : t("Export fehlgeschlagen")); }
    finally { setLaedt(null); }
  };

  const zuruecksetzen = async () => {
    setLaedt("reset"); setFehler(null);
    try {
      const r = await api<{ geloescht: Record<string, number> }>("/lukas/sicherung/zuruecksetzen", { body: { bestaetigung: "ZURUECKSETZEN" } });
      const summe = Object.values(r.geloescht).reduce((a, b) => a + b, 0);
      setResetErgebnis(t("{v1} Einträge gelöscht. Lukas startet frisch.", { v1: summe }));
      setResetOffen(false); setWort("");
      setTimeout(() => { void neuLaden(); }, 1200);
    } catch (e) { setFehler(e instanceof Error ? apiMessage(e.message, t) : t("Zurücksetzen fehlgeschlagen")); }
    finally { setLaedt(null); }
  };

  const persoenlichSumme = zaehler ? Object.values(zaehler).reduce((a, b) => a + b, 0) : null;

  return (
    <Seite icon={SlidersHorizontal} titel={t("Einstellungen")} unterzeile={t("Dein Profil, die KI-Modelle, Erinnerungen mitbringen, Sicherung und Neustart.")}>
      <div className="grid gap-5">
        {fehler && <Fehler text={fehler} />}
        <Karte><LanguageSelect /></Karte>

        <Karte>
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-semibold">{t("Profil")}</p>
              <p className="text-sm text-muted-foreground">{t("So kennt dich Lukas. Firma, Website und Kontakt nutzt er auch im Website-Chat und am Telefon.")}</p>
            </div>
            <Button variant="outline" onClick={oeffnen}><Wand2 size={16} /> {t("Assistent erneut")}</Button>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <Input placeholder="Name" maxLength={80} {...feld("name")} aria-label="Name" />
            <select className="h-10 rounded-xl border border-input bg-background px-3 text-sm" aria-label={t("Art")}
              value={profil.art ?? ""} onChange={(e) => { setProfil((s) => ({ ...s, art: (e.target.value || null) as Profil["art"] })); setGespeichert(false); }}>
              <option value="">{t("— bitte wählen —")}</option>
              <option value="selbststaendig">{t("Selbstständig")}</option>
              <option value="privat">{t("Privatperson")}</option>
            </select>
            <Input placeholder={t("Firma")} maxLength={120} {...feld("firma")} aria-label={t("Firma")} />
            <Input placeholder={t("Branche")} maxLength={120} {...feld("branche")} aria-label={t("Branche")} />
            <Input placeholder="Website" maxLength={200} {...feld("website")} aria-label="Website" />
            <Input placeholder={t("Ort")} maxLength={120} {...feld("ort")} aria-label={t("Ort")} />
            <Input placeholder={t("Kontakt-E-Mail für Anfragen")} type="email" maxLength={200} {...feld("kontaktEmail")} aria-label={t("Kontakt-E-Mail")} />
            <Input placeholder={t("Öffentliche Telefonnummer (für den Website-Chat)")} maxLength={40} {...feld("telefonOeffentlich")} aria-label={t("Öffentliche Telefonnummer")} />
            <Textarea className="sm:col-span-2" rows={3} placeholder={t("Über dich (optional): was Lukas sonst wissen sollte")} maxLength={4000} {...feld("ueber")} aria-label={t("Über dich")} />
          </div>
          <div className="mt-3 flex items-center gap-3">
            <Button onClick={speichern} disabled={laedt === "profil" || !(profil.name ?? "").trim()}>{laedt === "profil" ? <Loader2 className="animate-spin" size={16} /> : <Check size={16} />} {t("Speichern")}</Button>
            <AnimatePresence>{gespeichert && <motion.span className="text-sm text-[color:var(--ok)]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>{t("Gespeichert")}</motion.span>}</AnimatePresence>
          </div>
        </Karte>

        <KiVerbindungenKarte />

        <Karte>
          <Modellwahl />
          <PremiumSchalter />
        </Karte>

        <Karte>
          <HerzschlagEinstellung />
        </Karte>

        <Karte>
          <p className="font-semibold flex items-center gap-2"><Sparkles size={16} /> {t("Erinnerungen mitbringen")}</p>
          <p className="mb-4 text-sm text-muted-foreground">{t("Aus ChatGPT, Claude, Gemini & Co. — oder aus einem früheren Lukas-Export.")}</p>
          <ErinnerungsImport />
        </Karte>

        <Karte>
          <p className="font-semibold flex items-center gap-2"><Download size={16} /> Export</p>
          <p className="mb-4 text-sm text-muted-foreground">{t("Alles, was Lukas über dich weiß, als JSON-Datei: Gespräche, Erinnerungen, Ziele, Tagebuch, Skills, Firmenwissen, Profil und mehr. Zugangsdaten und Token sind nicht enthalten.")}</p>
          <Button variant="outline" onClick={exportieren} disabled={laedt === "export"}>
            {laedt === "export" ? <Loader2 className="animate-spin" size={16} /> : exportiert ? <Check size={16} /> : <Download size={16} />} {exportiert ? t("Heruntergeladen") : t("Export herunterladen")}
          </Button>
        </Karte>

        <Karte className="border-[color:var(--bad)]/30">
          <p className="font-semibold flex items-center gap-2 text-[color:var(--bad)]"><RotateCcw size={16} /> {t("Neu anfangen")}</p>
          <p className="text-sm text-muted-foreground">{t("Löscht Gespräche, Erinnerungen, Ziele, Tagebuch, Gelerntes und Skills, und der Einrichtungsassistent erscheint wieder.")} <b>{t("Bleibt erhalten:")}</b> {t("Telefonkontakte und -anfragen, Belege, Firmenwissen, Einstellungen, Zugänge und Verbindungen.")}</p>
          {resetErgebnis && <p role="status" className="ki-ok mt-3"><Check size={15} /> {resetErgebnis}</p>}
          {!resetOffen ? (
            <Button variant="outline" className="mt-4" onClick={() => setResetOffen(true)}>{t("Zurücksetzen …")}</Button>
          ) : (
            <motion.div className="mt-4 flex flex-col gap-3" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }}>
              <div className="rounded-2xl bg-[var(--warn-soft)] p-4 text-sm">
                <p className="flex items-center gap-2 font-semibold text-[color:var(--warn)]"><TriangleAlert size={16} /> {t("Das lässt sich nicht rückgängig machen.")}</p>
                {zaehler && (
                  <p className="mt-2 text-muted-foreground">
                    {t("Betroffen:")} {persoenlichSumme} {t("Einträge")}
                    {" — "}{Object.entries(zaehler).filter(([, n]) => n > 0).slice(0, 8).map(([table, n]) => `${n} ${t(TABELLEN_NAMEN[table.replace(/^lukas_/, "")] ?? table.replace(/^lukas_/, ""))}`).join(", ")}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-sm font-semibold">1.</span>
                <Button variant="outline" onClick={exportieren} disabled={laedt === "export"}>
                  {laedt === "export" ? <Loader2 className="animate-spin" size={16} /> : exportiert ? <Check size={16} /> : <Download size={16} />} {exportiert ? t("Export gesichert") : t("Erst Export herunterladen")}
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-sm font-semibold">2.</span>
                <Input className="max-w-[260px]" placeholder={t("ZURUECKSETZEN eintippen")} value={wort} onChange={(e) => setWort(e.target.value)} aria-label={t("Bestätigungswort")} />
                <Button variant="destructive" onClick={zuruecksetzen} disabled={wort !== "ZURUECKSETZEN" || laedt === "reset"}>
                  {laedt === "reset" ? <Loader2 className="animate-spin" size={16} /> : <RotateCcw size={16} />} {t("Endgültig zurücksetzen")}
                </Button>
                <Button variant="ghost" onClick={() => { setResetOffen(false); setWort(""); }}>{t("Abbrechen")}</Button>
              </div>
              {!exportiert && <p className="text-xs text-muted-foreground">{t("Ohne Export gehen die Daten verloren. Du kannst trotzdem fortfahren.")}</p>}
            </motion.div>
          )}
        </Karte>

        <p className="text-center text-xs text-muted-foreground">
          <a href={URHEBER.portfolio} target="_blank" rel="noopener noreferrer" className="hover:underline">{URHEBER_ZEILE.replace("Entwickelt von", t("Entwickelt von"))}</a>
        </p>
      </div>
    </Seite>
  );
}

/** Anbieter verbinden/trennen — derselbe Baustein wie im Einrichtungsassistenten. */
function KiVerbindungenKarte() {
  const { t } = useSprache();
  return (
    <Karte>
      <p className="font-semibold flex items-center gap-2"><Wand2 size={16} /> {t("KI-Verbindungen")}</p>
      <p className="mb-4 text-sm text-muted-foreground">{t("Per Anmeldung, mit eigenem Schlüssel oder lokal. Schlüssel werden geprüft und nur verschlüsselt gespeichert.")}</p>
      <KiVerbinden kompakt />
    </Karte>
  );
}

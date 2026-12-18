// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "@/lib/api-message";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from "framer-motion";
import { ArrowLeft, ArrowRight, Briefcase, Check, Globe, Sparkles, User } from "lucide-react";
import { Input } from "@/components/ui/input";
import { LukasAvatar } from "@/components/lukas-avatar";
import { ErinnerungsImport, type ImportSteuerung, type ImportZustand } from "@/components/erinnerungs-import";
import { FirmenwissenImport } from "@/components/firmenwissen-import";
import { KiLogo } from "@/components/ki-logo";
import { KiVerbinden } from "@/components/ki-verbinden";
import { MorphKnopf, type KnopfZustand } from "@/components/morph-knopf";
import { api, type EinrichtungsStand, type Profil } from "@/lib/lukas-api";
import { useSprache, type SprachWahl } from "@/lib/i18n";
import "./einrichtung.css";
import { URHEBER, URHEBER_ZEILE } from "@/lib/urheber";

/*
 * Der Einrichtungsassistent. Erscheint beim ersten Start (solange das Profil
 * nicht als eingerichtet markiert ist) und laesst sich in den Einstellungen
 * erneut oeffnen.
 *
 * Bewegung ist hier Teil der Bedienung, nicht Dekoration:
 *  - Die Karte aendert ihre Hoehe fliessend (layout), der neue Schritt gleitet
 *    herein, waehrend der alte hinausgleitet — nie ein leerer Moment.
 *  - Lukas wandert vom grossen Begruessungsbild in die Kopfzeile und bleibt
 *    dort (gemeinsame layoutId) — man sieht, dass es derselbe ist.
 *  - Der Hauptknopf ist EIN Knopf ueber alle Schritte: er wechselt Ort,
 *    Breite und Text (Morph), statt zu verschwinden und neu aufzutauchen.
 *  - Der Fortschritt ist ein Balken, der federnd nachzieht.
 * Wer reduzierte Bewegung eingestellt hat, bekommt Ueberblendungen ohne Weg.
 */
type Schritt = "willkommen" | "name" | "art" | "ki" | "erinnerungen" | "firmenwissen" | "fertig";

const FEDER = { type: "spring", stiffness: 260, damping: 30, mass: 0.9 } as const;

export default function Einrichtung({ stand, onFertig }: { stand: EinrichtungsStand; onFertig: (info?: { vorname: string }) => void }) {
  const { t, wahl, setzeWahl, sprache } = useSprache();
  const p = stand.profil;
  const [schritt, setSchritt] = useState<Schritt>(() => (sessionStorage.getItem("lukas_einrichtung_weiter") === "ki" ? "ki" : "willkommen"));
  const [richtung, setRichtung] = useState(1);
  const [profil, setProfil] = useState<Partial<Profil>>({
    name: p?.name ?? "", art: p?.art ?? null, firma: p?.firma ?? "", branche: p?.branche ?? "",
    website: p?.website ?? "", ort: p?.ort ?? "", kontaktEmail: p?.kontaktEmail ?? "",
  });
  const [mitgebracht, setMitgebracht] = useState(0);
  const [wissen, setWissen] = useState(stand.firmenwissen);
  const [kiVerbunden, setKiVerbunden] = useState(0);
  const [knopf, setKnopf] = useState<KnopfZustand>("bereit");
  const [fehler, setFehler] = useState<string | null>(null);
  const ruhig = useReducedMotion();
  // Der Erinnerungs-Import meldet, was der Hauptknopf gerade tun soll
  // (aufteilen, uebernehmen) — sonst heisst er "Ueberspringen" bzw. "Weiter".
  const importSteuerung = useRef<ImportSteuerung>(null);
  const [importZustand, setImportZustand] = useState<ImportZustand>({ aktion: null, laedt: false });

  useEffect(() => { sessionStorage.removeItem("lukas_einrichtung_weiter"); }, []);

  const schritte: Schritt[] = useMemo(
    () => ["willkommen", "name", "art", "ki", "erinnerungen", ...(profil.art === "selbststaendig" ? (["firmenwissen"] as const) : []), "fertig"],
    [profil.art],
  );
  const index = Math.max(0, schritte.indexOf(schritt));
  const vorname = (profil.name ?? "").trim().split(/\s+/)[0] ?? "";

  const geh = useCallback((ziel: Schritt) => {
    setRichtung(schritte.indexOf(ziel) >= schritte.indexOf(schritt) ? 1 : -1);
    setFehler(null); setKnopf("bereit"); setSchritt(ziel);
  }, [schritte, schritt]);
  const weiter = useCallback(() => geh(schritte[Math.min(index + 1, schritte.length - 1)]), [geh, schritte, index]);
  const zurueck = () => geh(schritte[Math.max(index - 1, 0)]);

  // Profil zwischenspeichern, sobald Name und Art feststehen — so geht beim
  // Neuladen nichts verloren und der Import kennt schon den Namen.
  const zwischenspeichern = async () => {
    setKnopf("laedt"); setFehler(null);
    try { await api("/lukas/profil", { method: "PUT", body: profil }); weiter(); }
    catch (e) { setFehler(e instanceof Error ? apiMessage(e.message, t) : t("Speichern fehlgeschlagen")); setKnopf("bereit"); }
  };

  const abschliessen = async () => {
    setKnopf("laedt"); setFehler(null);
    try {
      await api("/lukas/einrichtung/abschliessen", { body: profil });
      setKnopf("ok");
      onFertig({ vorname });
    } catch (e) { setFehler(e instanceof Error ? apiMessage(e.message, t) : t("Abschließen fehlgeschlagen")); setKnopf("bereit"); }
  };

  useEffect(() => {
    const taste = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || e.shiftKey || (e.target as HTMLElement)?.tagName === "TEXTAREA") return;
      if (schritt === "willkommen") weiter();
    };
    window.addEventListener("keydown", taste);
    return () => window.removeEventListener("keydown", taste);
  }, [schritt, weiter]);

  const feld = (key: keyof Profil) => ({
    value: (profil[key] as string | null) ?? "",
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setProfil((s) => ({ ...s, [key]: e.target.value })),
  });

  /* Was der eine Hauptknopf in diesem Schritt tut. */
  const haupt = ((): { text: string; tun: () => void; aus?: boolean; laedt?: boolean } => {
    switch (schritt) {
      case "willkommen": return { text: t("Los geht's"), tun: weiter };
      case "name": return { text: t("Weiter"), tun: weiter, aus: !(profil.name ?? "").trim() };
      case "art": return { text: t("Weiter"), tun: () => void zwischenspeichern(), aus: !profil.art };
      case "ki": return { text: kiVerbunden ? t("Weiter") : t("Später verbinden"), tun: weiter };
      case "erinnerungen": return importZustand.aktion
        ? { text: importZustand.aktion.text, tun: () => importSteuerung.current?.weiter(), aus: importZustand.aktion.aus, laedt: importZustand.laedt }
        : { text: mitgebracht ? t("Weiter") : t("Überspringen"), tun: weiter };
      case "firmenwissen": return { text: wissen ? t("Weiter") : t("Überspringen"), tun: weiter };
      case "fertig": return { text: t("Zu Lukas"), tun: () => void abschliessen() };
    }
  })();

  const varianten = {
    rein: (r: number) => ({ opacity: 0, x: ruhig ? 0 : r * 56, scale: ruhig ? 1 : 0.985, filter: ruhig ? "none" : "blur(8px)" }),
    da: { opacity: 1, x: 0, scale: 1, filter: "blur(0px)" },
    raus: (r: number) => ({ opacity: 0, x: ruhig ? 0 : r * -56, scale: ruhig ? 1 : 0.985, filter: ruhig ? "none" : "blur(8px)" }),
  };
  const nummer = (n: number, optional = false) => optional ? t("Schritt {n} · optional", { n }) : t("Schritt {n}", { n });
  const willkommen = schritt === "willkommen";

  return (
    <div className="einrichtung">
      <div className="einrichtung-licht" aria-hidden="true"><span /><span /><span /></div>

      <SprachWahlChip wahl={wahl} sprache={sprache} onWahl={setzeWahl} />

      <LayoutGroup id="einrichtung">
        <div className="einrichtung-rahmen">
          <div className="einrichtung-fortschritt" role="progressbar" aria-valuemin={1} aria-valuemax={schritte.length} aria-valuenow={index + 1} aria-label={t("Fortschritt der Einrichtung")}>
            <motion.span className="einrichtung-fortschritt-balken" initial={false} animate={{ scaleX: (index + 1) / schritte.length }} transition={FEDER} />
          </div>

          <motion.section layout className="einrichtung-karte" transition={FEDER} aria-live="polite">
            {!willkommen && (
              <motion.div className="einrichtung-kopf" layout="position">
                <motion.span layoutId="einrichtung-lukas" className="einrichtung-lukas-klein" transition={FEDER}>
                  <LukasAvatar mood={knopf === "laedt" ? "thinking" : "idle"} expression="happy" />
                </motion.span>
                <AnimatePresence mode="popLayout" initial={false}>
                  <motion.p key={schritt} className="einrichtung-schritt" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}>
                    {schritt === "name" && nummer(1)}
                    {schritt === "art" && nummer(2)}
                    {schritt === "ki" && nummer(3)}
                    {schritt === "erinnerungen" && nummer(4, true)}
                    {schritt === "firmenwissen" && nummer(5, true)}
                    {schritt === "fertig" && t("Fertig")}
                  </motion.p>
                </AnimatePresence>
              </motion.div>
            )}

            <div className="einrichtung-buehne">
              <AnimatePresence mode="popLayout" custom={richtung} initial={false}>
                <motion.div key={schritt} className="einrichtung-inhalt" custom={richtung} variants={varianten}
                  initial="rein" animate="da" exit="raus" transition={FEDER}>
                  {schritt === "willkommen" && (
                    <div className="einrichtung-mitte">
                      <motion.span layoutId="einrichtung-lukas" className="einrichtung-lukas-gross" transition={FEDER}
                        initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}>
                        <LukasAvatar expression="happy" />
                      </motion.span>
                      <motion.h1 initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.3 }}>{t("Hallo. Ich bin Lukas.")}</motion.h1>
                      <motion.p className="einrichtung-text" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.45 }}>
                        {t("Dein persönlicher Assistent. Ein paar kurze Fragen, damit ich mich auf dich einstellen kann — dauert keine zwei Minuten.")}
                      </motion.p>
                    </div>
                  )}

                  {schritt === "name" && (
                    <div className="einrichtung-form">
                      <h2>{t("Wie heißt du?")}</h2>
                      <p className="einrichtung-text">{t("So spreche ich dich an. Vor- und Nachname, wenn du magst.")}</p>
                      <Input autoFocus className="einrichtung-gross" placeholder={t("Dein Name")} autoComplete="name" maxLength={80} {...feld("name")}
                        onKeyDown={(e) => { if (e.key === "Enter" && (profil.name ?? "").trim()) { e.preventDefault(); weiter(); } }} />
                      <AnimatePresence>
                        {vorname && (
                          <motion.p className="einrichtung-gruss" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                            {t("Freut mich, {name}.", { name: vorname })} <Sparkles size={15} aria-hidden="true" />
                          </motion.p>
                        )}
                      </AnimatePresence>
                    </div>
                  )}

                  {schritt === "art" && (
                    <div className="einrichtung-form">
                      <h2>{t("Wie bist du unterwegs?")}</h2>
                      <p className="einrichtung-text">{t("Damit ich weiß, wobei ich dir vor allem helfe.")}</p>
                      <div className="einrichtung-wahl">
                        {([
                          ["selbststaendig", Briefcase, t("Selbstständig"), t("Kunden, Angebote, Akquise, Telefon, Website — ich arbeite für dein Geschäft mit.")],
                          ["privat", User, t("Privatperson"), t("Alltag, Planung, Recherche, Lernen und eigene Projekte.")],
                        ] as const).map(([id, Icon, titel, text]) => (
                          <motion.button key={id} type="button" className="einrichtung-option" aria-pressed={profil.art === id}
                            whileHover={{ y: -3 }} whileTap={{ scale: 0.98 }} onClick={() => setProfil((s) => ({ ...s, art: id }))}>
                            <span className="einrichtung-option-symbol"><Icon size={22} aria-hidden="true" /></span>
                            <span className="einrichtung-option-titel">{titel}</span>
                            <span className="einrichtung-option-text">{text}</span>
                            {profil.art === id && <motion.span layoutId="wahl-haken" className="einrichtung-haken" transition={FEDER}><Check size={14} /></motion.span>}
                          </motion.button>
                        ))}
                      </div>
                      <AnimatePresence initial={false}>
                        {profil.art === "selbststaendig" && (
                          <motion.div className="einrichtung-felder" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={FEDER}>
                            <Input placeholder={t("Firma (optional)")} maxLength={120} {...feld("firma")} />
                            <Input placeholder={t("Branche (z. B. Webdesign, Handwerk)")} maxLength={120} {...feld("branche")} />
                            <Input placeholder={t("Website (optional)")} inputMode="url" maxLength={200} {...feld("website")} />
                            <Input placeholder={t("Ort (optional)")} maxLength={120} {...feld("ort")} />
                            <Input placeholder={t("Kontakt-E-Mail für Anfragen (optional)")} type="email" maxLength={200} {...feld("kontaktEmail")} />
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  )}

                  {schritt === "ki" && (
                    <div className="einrichtung-form">
                      <h2>{t("Womit soll ich denken?")}</h2>
                      <p className="einrichtung-text">{t("Verbinde eine KI — per Anmeldung, mit eigenem Schlüssel oder lokal auf deinem Rechner. Welches Modell welche Aufgabe übernimmt, wähle ich automatisch; ändern kannst du das jederzeit in den Einstellungen.")}</p>
                      <KiVerbinden onVerbunden={setKiVerbunden} />
                      {!kiVerbunden && <p className="einrichtung-hinweis">{t("Ohne verbundene KI kann ich noch nicht antworten.")}</p>}
                    </div>
                  )}

                  {schritt === "erinnerungen" && (
                    <div className="einrichtung-form">
                      <h2>{t("Erinnerungen mitbringen?")}</h2>
                      <p className="einrichtung-text">{t("Nutzt du schon eine andere KI? Hol dir, was sie über dich weiß — dann muss ich nicht bei null anfangen. Du siehst vorher genau, was übernommen wird.")}</p>
                      <ErinnerungsImport steuerung={importSteuerung} onZustand={setImportZustand} onAbschluss={weiter}
                        onFertig={(n) => setMitgebracht((m) => m + n)} />
                    </div>
                  )}

                  {schritt === "firmenwissen" && (
                    <div className="einrichtung-form">
                      <h2>{profil.firma ? t("Was soll ich über {firma} wissen?", { firma: profil.firma }) : t("Was soll ich über dein Geschäft wissen?")}</h2>
                      <p className="einrichtung-text">{t("Leistungen, Preise, Referenzen — damit beantworte ich Anfragen im Website-Chat und am Telefon. Du kannst das jederzeit im Menü Firmenwissen ergänzen oder mir im Chat sagen „Merk dir fürs Firmenwissen: …“.")}</p>
                      <FirmenwissenImport startUrl={profil.website ?? ""} onFertig={(n) => setWissen((w) => w + n)} />
                    </div>
                  )}

                  {schritt === "fertig" && (
                    <div className="einrichtung-mitte">
                      <motion.div className="einrichtung-erfolg" initial={{ scale: 0, rotate: -30 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: "spring", stiffness: 220, damping: 12, delay: 0.1 }}>
                        <Check size={34} strokeWidth={3} />
                      </motion.div>
                      <h2>{vorname ? t("Alles bereit, {name}.", { name: vorname }) : t("Alles bereit.")}</h2>
                      <ul className="einrichtung-zusammenfassung">
                        {[
                          profil.art === "selbststaendig" ? `${t("Selbstständig")}${profil.firma ? ` · ${profil.firma}` : ""}` : t("Privat"),
                          ...(mitgebracht > 0 ? [t("{n} Erinnerungen mitgebracht", { n: mitgebracht })] : []),
                          ...(wissen > 0 ? [t("{n} Einträge Firmenwissen", { n: wissen })] : []),
                        ].map((text, i) => (
                          <motion.li key={text} initial={{ opacity: 0, y: 8, scale: 0.95 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ delay: 0.25 + i * 0.08 }}>{text}</motion.li>
                        ))}
                        <KiZeile />
                      </ul>
                      <p className="einrichtung-text">{t("Frag mich einfach etwas. Telefon, Website-Chat und weitere Verbindungen richten wir zusammen ein, wenn du so weit bist.")}</p>
                    </div>
                  )}
                </motion.div>
              </AnimatePresence>
            </div>

            <AnimatePresence>
              {fehler && <motion.p role="alert" className="ki-fehler" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>{fehler}</motion.p>}
            </AnimatePresence>

            <motion.div layout className={`einrichtung-nav ${willkommen ? "einrichtung-nav--mitte" : ""}`} transition={FEDER}>
              <AnimatePresence initial={false}>
                {!willkommen && (
                  <motion.button key="zurueck" type="button" className="morph-knopf morph-knopf--leise" onClick={zurueck}
                    initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -8 }} layout="position">
                    <ArrowLeft size={16} /> {t("Zurück")}
                  </motion.button>
                )}
              </AnimatePresence>
              <MorphKnopf layoutId="einrichtung-haupt" gross={willkommen || schritt === "fertig"} inhaltKey={haupt.text} label={haupt.text}
                zustand={haupt.laedt ? "laedt" : knopf} disabled={haupt.aus} onClick={haupt.tun} okText={t("Los!")}>
                {haupt.text} <ArrowRight size={17} aria-hidden="true" />
              </MorphKnopf>
            </motion.div>
          </motion.section>

          <footer className="einrichtung-fuss">
            <a href={URHEBER.portfolio} target="_blank" rel="noopener noreferrer">{sprache === "en" ? URHEBER_ZEILE.replace("Entwickelt von", "Developed by") : URHEBER_ZEILE}</a>
          </footer>
        </div>
      </LayoutGroup>
    </div>
  );
}

/** Sprache oben rechts: erkannt aus dem System, umschaltbar. */
function SprachWahlChip({ wahl, sprache, onWahl }: { wahl: SprachWahl; sprache: "de" | "en"; onWahl: (w: SprachWahl) => void }) {
  return (
    <div className="einrichtung-sprache" role="group" aria-label="Sprache / Language">
      <Globe size={14} aria-hidden="true" />
      {(["de", "en"] as const).map((s) => (
        <button key={s} type="button" aria-pressed={sprache === s} onClick={() => onWahl(wahl === "auto" && sprache === s ? "auto" : s)}>
          {sprache === s && <motion.span layoutId="sprache-hg" className="einrichtung-sprache-hg" transition={FEDER} />}
          <span className="relative">{s === "de" ? "Deutsch" : "English"}</span>
        </button>
      ))}
    </div>
  );
}

/* Welche KI Lukas nutzt: verbundener Anbieter und das automatisch gewaehlte
   Modell. Aenderbar in den Einstellungen unter "Modellwahl". */
type ModellStand = {
  anbieter: Array<{ id: string; name: string; verbunden: boolean }>;
  plaetze: Array<{ platz: string; gilt?: string; quelle?: string; aktiv?: string }>;
};
function KiZeile() {
  const { t } = useSprache();
  const [stand, setStand] = useState<ModellStand | null>(null);
  useEffect(() => {
    let aktiv = true;
    api<ModellStand>("/lukas/modelle").then((d) => { if (aktiv) setStand(d); }).catch(() => {});
    return () => { aktiv = false; };
  }, []);
  const allgemein = stand?.plaetze?.find((p) => p.platz === "general");
  const spec = allgemein?.aktiv ?? allgemein?.gilt;
  if (!spec) return null;
  const [id, ...rest] = spec.split(":");
  const name = stand?.anbieter?.find((a) => a.id === id)?.name ?? id;
  return (
    <motion.li initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.5 }}>
      <KiLogo id={id === "local" ? "openrouter" : id} groesse={14} className="mr-1 inline align-[-2px]" />
      {t("KI")}: {name} · {rest.join(":")}
      {allgemein?.quelle === "automatisch" ? ` ${t("(automatisch gewählt, in den Einstellungen änderbar)")}` : ""}
    </motion.li>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ArrowLeft, ArrowRight, Briefcase, Check, Loader2, Sparkles, User } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LukasAvatar } from "@/components/lukas-avatar";
import { ErinnerungsImport, type ImportSteuerung, type ImportZustand } from "@/components/erinnerungs-import";
import { FirmenwissenImport } from "@/components/firmenwissen-import";
import { KiLogo } from "@/components/ki-logo";
import { api, type EinrichtungsStand, type Profil } from "@/lib/lukas-api";
import "./einrichtung.css";
import { URHEBER, URHEBER_ZEILE } from "@/lib/urheber";

/*
 * Der Einrichtungsassistent. Erscheint beim ersten Start (solange das Profil
 * nicht als eingerichtet markiert ist) und laesst sich in den Einstellungen
 * erneut oeffnen.
 *
 * Er fragt nur, was Lukas wirklich braucht: wie du heisst, ob du
 * selbststaendig oder privat unterwegs bist, und ob du Erinnerungen aus einer
 * anderen KI mitbringen willst. Alles andere kommt spaeter im Gespraech.
 */
type Schritt = "willkommen" | "name" | "art" | "erinnerungen" | "firmenwissen" | "fertig";

export default function Einrichtung({ stand, onFertig }: { stand: EinrichtungsStand; onFertig: () => void }) {
  const p = stand.profil;
  const [schritt, setSchritt] = useState<Schritt>("willkommen");
  const [richtung, setRichtung] = useState(1);
  const [profil, setProfil] = useState<Partial<Profil>>({
    name: p?.name ?? "", art: p?.art ?? null, firma: p?.firma ?? "", branche: p?.branche ?? "",
    website: p?.website ?? "", ort: p?.ort ?? "", kontaktEmail: p?.kontaktEmail ?? "",
  });
  const [mitgebracht, setMitgebracht] = useState(0);
  const [wissen, setWissen] = useState(stand.firmenwissen);
  const [speichert, setSpeichert] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const ruhig = useReducedMotion();
  // Der Erinnerungs-Import meldet, was der Weiter-Knopf gerade tun soll
  // (aufteilen, uebernehmen) — sonst heisst er "Ueberspringen" bzw. "Weiter".
  const importSteuerung = useRef<ImportSteuerung>(null);
  const [importZustand, setImportZustand] = useState<ImportZustand>({ aktion: null, laedt: false });

  const schritte: Schritt[] = useMemo(
    () => ["willkommen", "name", "art", "erinnerungen", ...(profil.art === "selbststaendig" ? (["firmenwissen"] as const) : []), "fertig"],
    [profil.art],
  );
  const index = schritte.indexOf(schritt);
  const vorname = (profil.name ?? "").trim().split(/\s+/)[0] ?? "";

  const geh = (ziel: Schritt) => { setRichtung(schritte.indexOf(ziel) >= index ? 1 : -1); setFehler(null); setSchritt(ziel); };
  const weiter = () => geh(schritte[Math.min(index + 1, schritte.length - 1)]);
  const zurueck = () => geh(schritte[Math.max(index - 1, 0)]);

  // Profil zwischenspeichern, sobald Name und Art feststehen — so geht beim
  // Neuladen nichts verloren und der Import kennt schon den Namen.
  const zwischenspeichern = async () => {
    setSpeichert(true); setFehler(null);
    try { await api("/lukas/profil", { method: "PUT", body: profil }); weiter(); }
    catch (e) { setFehler(e instanceof Error ? e.message : "Speichern fehlgeschlagen"); }
    finally { setSpeichert(false); }
  };

  const abschliessen = async () => {
    setSpeichert(true); setFehler(null);
    try { await api("/lukas/einrichtung/abschliessen", { body: profil }); onFertig(); }
    catch (e) { setFehler(e instanceof Error ? e.message : "Abschließen fehlgeschlagen"); setSpeichert(false); }
  };

  useEffect(() => {
    const taste = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || e.shiftKey || (e.target as HTMLElement)?.tagName === "TEXTAREA") return;
      if (schritt === "willkommen") weiter();
    };
    window.addEventListener("keydown", taste);
    return () => window.removeEventListener("keydown", taste);
  });

  const feld = (key: keyof Profil) => ({
    value: (profil[key] as string | null) ?? "",
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setProfil((s) => ({ ...s, [key]: e.target.value })),
  });

  const varianten = {
    rein: (r: number) => ({ opacity: 0, x: ruhig ? 0 : r * 48, filter: ruhig ? "none" : "blur(6px)" }),
    da: { opacity: 1, x: 0, filter: "blur(0px)" },
    raus: (r: number) => ({ opacity: 0, x: ruhig ? 0 : r * -48, filter: ruhig ? "none" : "blur(6px)" }),
  };

  return (
    <div className="einrichtung">
      <div className="einrichtung-licht" aria-hidden="true">
        <span /><span /><span />
      </div>

      <div className="einrichtung-rahmen">
        <div className="einrichtung-fortschritt" role="progressbar" aria-valuemin={1} aria-valuemax={schritte.length} aria-valuenow={index + 1} aria-label="Fortschritt der Einrichtung">
          {schritte.map((s, i) => <span key={s} data-erreicht={i <= index || undefined} />)}
        </div>

        <AnimatePresence mode="wait" custom={richtung} initial={false}>
          <motion.section
            key={schritt}
            className="einrichtung-karte"
            custom={richtung}
            variants={varianten}
            initial="rein"
            animate="da"
            exit="raus"
            transition={{ type: "spring", stiffness: 300, damping: 32 }}
            aria-live="polite"
          >
            {schritt === "willkommen" && (
              <div className="einrichtung-mitte">
                <motion.div initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: "spring", stiffness: 180, damping: 14, delay: 0.1 }}>
                  <LukasAvatar className="einrichtung-avatar" mood="speaking" />
                </motion.div>
                <motion.h1 initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.35 }}>Hallo. Ich bin Lukas.</motion.h1>
                <motion.p className="einrichtung-text" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.5 }}>
                  Dein persönlicher Assistent. Ein paar kurze Fragen, damit ich mich auf dich einstellen kann — dauert keine zwei Minuten.
                </motion.p>
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.7 }}>
                  <Button size="lg" className="einrichtung-los" onClick={weiter}>Los geht's <ArrowRight size={18} /></Button>
                </motion.div>
              </div>
            )}

            {schritt === "name" && (
              <form className="einrichtung-form" onSubmit={(e) => { e.preventDefault(); if ((profil.name ?? "").trim()) weiter(); }}>
                <p className="einrichtung-schritt">Schritt 1</p>
                <h2>Wie heißt du?</h2>
                <p className="einrichtung-text">So spreche ich dich an. Vor- und Nachname, wenn du magst.</p>
                <Input autoFocus className="einrichtung-gross" placeholder="Dein Name" autoComplete="name" maxLength={80} {...feld("name")} />
                <AnimatePresence>
                  {vorname && (
                    <motion.p className="einrichtung-gruss" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                      Freut mich, {vorname}. <Sparkles size={15} aria-hidden="true" />
                    </motion.p>
                  )}
                </AnimatePresence>
                <Navigation zurueck={zurueck} weiterText="Weiter" weiterAus={!(profil.name ?? "").trim()} absenden />
              </form>
            )}

            {schritt === "art" && (
              <div className="einrichtung-form">
                <p className="einrichtung-schritt">Schritt 2</p>
                <h2>Wie bist du unterwegs?</h2>
                <p className="einrichtung-text">Damit ich weiß, wobei ich dir vor allem helfe.</p>
                <div className="einrichtung-wahl">
                  {([
                    ["selbststaendig", Briefcase, "Selbstständig", "Kunden, Angebote, Akquise, Telefon, Website — ich arbeite für dein Geschäft mit."],
                    ["privat", User, "Privatperson", "Alltag, Planung, Recherche, Lernen und eigene Projekte."],
                  ] as const).map(([id, Icon, titel, text]) => (
                    <motion.button
                      key={id} type="button" className="einrichtung-option" aria-pressed={profil.art === id}
                      whileHover={{ y: -3 }} whileTap={{ scale: 0.98 }}
                      onClick={() => setProfil((s) => ({ ...s, art: id }))}
                    >
                      <span className="einrichtung-option-symbol"><Icon size={22} aria-hidden="true" /></span>
                      <span className="einrichtung-option-titel">{titel}</span>
                      <span className="einrichtung-option-text">{text}</span>
                      {profil.art === id && <motion.span layoutId="wahl-haken" className="einrichtung-haken"><Check size={14} /></motion.span>}
                    </motion.button>
                  ))}
                </div>
                <AnimatePresence initial={false}>
                  {profil.art === "selbststaendig" && (
                    <motion.div className="einrichtung-felder" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>
                      <Input placeholder="Firma (optional)" maxLength={120} {...feld("firma")} />
                      <Input placeholder="Branche (z. B. Webdesign, Handwerk)" maxLength={120} {...feld("branche")} />
                      <Input placeholder="Website (optional)" inputMode="url" maxLength={200} {...feld("website")} />
                      <Input placeholder="Ort (optional)" maxLength={120} {...feld("ort")} />
                      <Input placeholder="Kontakt-E-Mail für Anfragen (optional)" type="email" maxLength={200} {...feld("kontaktEmail")} />
                    </motion.div>
                  )}
                </AnimatePresence>
                <Navigation zurueck={zurueck} weiter={zwischenspeichern} weiterAus={!profil.art} laedt={speichert} />
              </div>
            )}

            {schritt === "erinnerungen" && (
              <div className="einrichtung-form">
                <p className="einrichtung-schritt">Schritt 3 · optional</p>
                <h2>Erinnerungen mitbringen?</h2>
                <p className="einrichtung-text">Nutzt du schon eine andere KI? Hol dir, was sie über dich weiß — dann muss ich nicht bei null anfangen. Du siehst vorher genau, was übernommen wird.</p>
                <ErinnerungsImport
                  steuerung={importSteuerung} onZustand={setImportZustand} onAbschluss={weiter}
                  onFertig={(n) => setMitgebracht((m) => m + n)}
                />
                <Navigation
                  zurueck={zurueck}
                  weiter={importZustand.aktion ? () => importSteuerung.current?.weiter() : weiter}
                  weiterText={importZustand.aktion?.text ?? (mitgebracht ? "Weiter" : "Überspringen")}
                  weiterAus={importZustand.aktion?.aus}
                  laedt={importZustand.laedt}
                />
              </div>
            )}

            {schritt === "firmenwissen" && (
              <div className="einrichtung-form">
                <p className="einrichtung-schritt">Schritt 4 · optional</p>
                <h2>Was soll ich über {profil.firma || "dein Geschäft"} wissen?</h2>
                <p className="einrichtung-text">Leistungen, Preise, Referenzen — damit beantworte ich Anfragen im Website-Chat und am Telefon. Du kannst das jederzeit im Menü <b>Firmenwissen</b> ergänzen oder mir im Chat sagen „Merk dir fürs Firmenwissen: …“.</p>
                <FirmenwissenImport startUrl={profil.website ?? ""} onFertig={(n) => setWissen((w) => w + n)} />
                <Navigation zurueck={zurueck} weiter={weiter} weiterText={wissen ? "Weiter" : "Überspringen"} />
              </div>
            )}

            {schritt === "fertig" && (
              <div className="einrichtung-mitte">
                <motion.div className="einrichtung-erfolg" initial={{ scale: 0, rotate: -30 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: "spring", stiffness: 220, damping: 12 }}>
                  <Check size={34} strokeWidth={3} />
                </motion.div>
                <h2>Alles bereit{vorname ? `, ${vorname}` : ""}.</h2>
                <ul className="einrichtung-zusammenfassung">
                  <li>{profil.art === "selbststaendig" ? `Selbstständig${profil.firma ? ` · ${profil.firma}` : ""}` : "Privat"}</li>
                  {mitgebracht > 0 && <li>{mitgebracht} Erinnerungen mitgebracht</li>}
                  {wissen > 0 && <li>{wissen} Einträge Firmenwissen</li>}
                  <KiZeile />
                </ul>
                <p className="einrichtung-text">Frag mich einfach etwas. Telefon, Website-Chat und weitere Verbindungen richten wir zusammen ein, wenn du so weit bist.</p>
                {fehler && <p role="alert" className="ki-fehler">{fehler}</p>}
                <div className="einrichtung-nav einrichtung-nav--mitte">
                  <Button variant="ghost" onClick={zurueck}><ArrowLeft size={16} /> Zurück</Button>
                  <Button size="lg" className="einrichtung-los" onClick={abschliessen} disabled={speichert}>
                    {speichert ? <Loader2 className="animate-spin" size={18} /> : null} Zu Lukas <ArrowRight size={18} />
                  </Button>
                </div>
              </div>
            )}

            {fehler && schritt !== "fertig" && <p role="alert" className="ki-fehler">{fehler}</p>}
          </motion.section>
        </AnimatePresence>

        <footer className="einrichtung-fuss">
          <a href={URHEBER.portfolio} target="_blank" rel="noopener noreferrer">{URHEBER_ZEILE}</a>
        </footer>
      </div>
    </div>
  );
}

function Navigation({ zurueck, weiter, weiterText = "Weiter", weiterAus, laedt, absenden }: {
  zurueck: () => void; weiter?: () => void; weiterText?: string; weiterAus?: boolean; laedt?: boolean; absenden?: boolean;
}) {
  return (
    <div className="einrichtung-nav">
      <Button type="button" variant="ghost" onClick={zurueck}><ArrowLeft size={16} /> Zurück</Button>
      <Button type={absenden ? "submit" : "button"} onClick={absenden ? undefined : weiter} disabled={weiterAus || laedt}>
        {laedt ? <Loader2 className="animate-spin" size={16} /> : null} {weiterText} <ArrowRight size={16} />
      </Button>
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
    <li>
      <KiLogo id={id === "local" ? "openrouter" : id} groesse={14} className="mr-1 inline align-[-2px]" />
      KI: {name} · {rest.join(":")}
      {allgemein?.quelle === "automatisch" ? " (automatisch gewählt, in den Einstellungen änderbar)" : ""}
    </li>
  );
}

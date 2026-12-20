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
 * The setup assistant. Appears on the first start (as long as the profile is not marked as set up)
 * and can be opened again in the settings. Movement is part of the operation here, not decoration: -
 * The map changes its height fluently (layout), the new step slides in, while the old one slides out
 * - never an empty moment. - Lukas wanders from the big welcome picture into the header and stays
 * there (common layoutId) - you can see that it is the same. - The main button is ONE button above
 * all Steps: it changes location, breadth and text (morph), instead of disappearing and reappearing.
 * - Progress is a bar that pulls in a springy manner.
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
  // The reminder import reports what the main button should do (split, take over) – otherwise it is
  // called "Skippe" or "Next".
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

  // Caching profile as soon as name and type are fixed – so nothing is lost when reloading and the
  // import already knows the name.
  const zwischenspeichern = async () => {
    setKnopf("laedt"); setFehler(null);
    try { await api("/lukas/profil", { method: "PUT", body: profil }); weiter(); }
    catch (e) { setFehler(e instanceof Error ? apiMessage(e.message, t) : t("Saving failed")); setKnopf("bereit"); }
  };

  const abschliessen = async () => {
    setKnopf("laedt"); setFehler(null);
    try {
      await api("/lukas/einrichtung/abschliessen", { body: profil });
      setKnopf("ok");
      onFertig({ vorname });
    } catch (e) { setFehler(e instanceof Error ? apiMessage(e.message, t) : t("Finishing failed")); setKnopf("bereit"); }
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

  /* What the one main button does in this step. */
  const haupt = ((): { text: string; tun: () => void; aus?: boolean; laedt?: boolean } => {
    switch (schritt) {
      case "willkommen": return { text: t("Let's go"), tun: weiter };
      case "name": return { text: t("Continue"), tun: weiter, aus: !(profil.name ?? "").trim() };
      case "art": return { text: t("Continue"), tun: () => void zwischenspeichern(), aus: !profil.art };
      case "ki": return { text: kiVerbunden ? t("Continue") : t("Connect later"), tun: weiter };
      case "erinnerungen": return importZustand.aktion
        ? { text: importZustand.aktion.text, tun: () => importSteuerung.current?.weiter(), aus: importZustand.aktion.aus, laedt: importZustand.laedt }
        : { text: mitgebracht ? t("Continue") : t("Skip"), tun: weiter };
      case "firmenwissen": return { text: wissen ? t("Continue") : t("Skip"), tun: weiter };
      case "fertig": return { text: t("Meet Lukas"), tun: () => void abschliessen() };
    }
  })();

  const varianten = {
    rein: (r: number) => ({ opacity: 0, x: ruhig ? 0 : r * 56, scale: ruhig ? 1 : 0.985, filter: ruhig ? "none" : "blur(8px)" }),
    da: { opacity: 1, x: 0, scale: 1, filter: "blur(0px)" },
    raus: (r: number) => ({ opacity: 0, x: ruhig ? 0 : r * -56, scale: ruhig ? 1 : 0.985, filter: ruhig ? "none" : "blur(8px)" }),
  };
  const nummer = (n: number, optional = false) => optional ? t("Step {n} · optional", { n }) : t("Step {n}", { n });
  const willkommen = schritt === "willkommen";

  return (
    <div className="einrichtung">
      <div className="einrichtung-licht" aria-hidden="true"><span /><span /><span /></div>

      <SprachWahlChip wahl={wahl} sprache={sprache} onWahl={setzeWahl} />

      <LayoutGroup id="einrichtung">
        <div className="einrichtung-rahmen">
          <div className="einrichtung-fortschritt" role="progressbar" aria-valuemin={1} aria-valuemax={schritte.length} aria-valuenow={index + 1} aria-label={t("Setup progress")}>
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
                    {schritt === "fertig" && t("Done")}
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
                      <motion.h1 initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.3 }}>{t("Hi. I'm Lukas.")}</motion.h1>
                      <motion.p className="einrichtung-text" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.45 }}>
                        {t("Your personal assistant. A few quick questions so I can get to know you — takes less than two minutes.")}
                      </motion.p>
                    </div>
                  )}

                  {schritt === "name" && (
                    <div className="einrichtung-form">
                      <h2>{t("What's your name?")}</h2>
                      <p className="einrichtung-text">{t("That's what I'll call you. First and last name, if you like.")}</p>
                      <Input autoFocus className="einrichtung-gross" placeholder={t("Your name")} autoComplete="name" maxLength={80} {...feld("name")}
                        onKeyDown={(e) => { if (e.key === "Enter" && (profil.name ?? "").trim()) { e.preventDefault(); weiter(); } }} />
                      <AnimatePresence>
                        {vorname && (
                          <motion.p className="einrichtung-gruss" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                            {t("Nice to meet you, {name}.", { name: vorname })} <Sparkles size={15} aria-hidden="true" />
                          </motion.p>
                        )}
                      </AnimatePresence>
                    </div>
                  )}

                  {schritt === "art" && (
                    <div className="einrichtung-form">
                      <h2>{t("How do you work?")}</h2>
                      <p className="einrichtung-text">{t("So I know what I'll mostly help you with.")}</p>
                      <div className="einrichtung-wahl">
                        {([
                          ["selbststaendig", Briefcase, t("Self-employed"), t("Clients, quotes, sales, phone, website — I work for your business.")],
                          ["privat", User, t("Personal"), t("Everyday life, planning, research, learning and your own projects.")],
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
                            <Input placeholder={t("Company (optional)")} maxLength={120} {...feld("firma")} />
                            <Input placeholder={t("Industry (e.g. web design, trades)")} maxLength={120} {...feld("branche")} />
                            <Input placeholder={t("Website (optional)")} inputMode="url" maxLength={200} {...feld("website")} />
                            <Input placeholder={t("City (optional)")} maxLength={120} {...feld("ort")} />
                            <Input placeholder={t("Contact email for enquiries (optional)")} type="email" maxLength={200} {...feld("kontaktEmail")} />
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  )}

                  {schritt === "ki" && (
                    <div className="einrichtung-form">
                      <h2>{t("What should I think with?")}</h2>
                      <p className="einrichtung-text">{t("Connect an AI — by signing in, with your own key or locally on your computer. I pick which model handles which task automatically; you can change that any time in Settings.")}</p>
                      <KiVerbinden onVerbunden={setKiVerbunden} />
                      {!kiVerbunden && <p className="einrichtung-hinweis">{t("Without a connected AI I can't answer yet.")}</p>}
                    </div>
                  )}

                  {schritt === "erinnerungen" && (
                    <div className="einrichtung-form">
                      <h2>{t("Bring your memories?")}</h2>
                      <p className="einrichtung-text">{t("Already using another AI? Bring over what it knows about you — then I don't start from zero. You'll see exactly what gets imported first.")}</p>
                      <ErinnerungsImport steuerung={importSteuerung} onZustand={setImportZustand} onAbschluss={weiter}
                        onFertig={(n) => setMitgebracht((m) => m + n)} />
                    </div>
                  )}

                  {schritt === "firmenwissen" && (
                    <div className="einrichtung-form">
                      <h2>{profil.firma ? t("What should I know about {firma}?", { firma: profil.firma }) : t("What should I know about your business?")}</h2>
                      <p className="einrichtung-text">{t("Services, prices, references — I use this to answer enquiries in the website chat and on the phone. You can add more any time under Company knowledge, or tell me in chat “Remember for company knowledge: …”.")}</p>
                      <FirmenwissenImport startUrl={profil.website ?? ""} onFertig={(n) => setWissen((w) => w + n)} />
                    </div>
                  )}

                  {schritt === "fertig" && (
                    <div className="einrichtung-mitte">
                      <motion.div className="einrichtung-erfolg" initial={{ scale: 0, rotate: -30 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: "spring", stiffness: 220, damping: 12, delay: 0.1 }}>
                        <Check size={34} strokeWidth={3} />
                      </motion.div>
                      <h2>{vorname ? t("All set, {name}.", { name: vorname }) : t("All set.")}</h2>
                      <ul className="einrichtung-zusammenfassung">
                        {[
                          profil.art === "selbststaendig" ? `${t("Self-employed")}${profil.firma ? ` · ${profil.firma}` : ""}` : t("Personal #2"),
                          ...(mitgebracht > 0 ? [t("{n} memories imported", { n: mitgebracht })] : []),
                          ...(wissen > 0 ? [t("{n} company knowledge entries", { n: wissen })] : []),
                        ].map((text, i) => (
                          <motion.li key={text} initial={{ opacity: 0, y: 8, scale: 0.95 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ delay: 0.25 + i * 0.08 }}>{text}</motion.li>
                        ))}
                        <KiZeile />
                      </ul>
                      <p className="einrichtung-text">{t("Just ask me anything. We'll set up phone, website chat and other connections together when you're ready.")}</p>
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
                    <ArrowLeft size={16} /> {t("Back")}
                  </motion.button>
                )}
              </AnimatePresence>
              <MorphKnopf layoutId="einrichtung-haupt" gross={willkommen || schritt === "fertig"} inhaltKey={haupt.text} label={haupt.text}
                zustand={haupt.laedt ? "laedt" : knopf} disabled={haupt.aus} onClick={haupt.tun} okText={t("Here we go!")}>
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

/** Language at the top right: detected from the system, switchable. */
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

/*
 * Which AI Lukas uses: connected provider and the automatically selected model.
 */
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
      {t("AI")}: {name} · {rest.join(":")}
      {allgemein?.quelle === "automatisch" ? ` ${t("(chosen automatically, change it in Settings)")}` : ""}
    </motion.li>
  );
}

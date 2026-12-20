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
 * Settings: Profile, models, bringing memories, export, resetting. Resetting only deletes personal
 * (conversations, memories, goals, diary, learned, skills). It only works after the export has been
 * downloaded – or expressly without.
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
    catch (e) { setFehler(e instanceof Error ? apiMessage(e.message, t) : t("Saving failed")); }
    finally { setLaedt(null); }
  };

  const exportieren = async () => {
    setLaedt("export"); setFehler(null);
    try { await ladeExportHerunter(); setExportiert(true); }
    catch (e) { setFehler(e instanceof Error ? apiMessage(e.message, t) : t("Export failed")); }
    finally { setLaedt(null); }
  };

  const zuruecksetzen = async () => {
    setLaedt("reset"); setFehler(null);
    try {
      const r = await api<{ geloescht: Record<string, number> }>("/lukas/sicherung/zuruecksetzen", { body: { bestaetigung: "ZURUECKSETZEN" } });
      const summe = Object.values(r.geloescht).reduce((a, b) => a + b, 0);
      setResetErgebnis(t("Deleted {v1} entries. Lukas is starting fresh.", { v1: summe }));
      setResetOffen(false); setWort("");
      setTimeout(() => { void neuLaden(); }, 1200);
    } catch (e) { setFehler(e instanceof Error ? apiMessage(e.message, t) : t("Reset failed")); }
    finally { setLaedt(null); }
  };

  const persoenlichSumme = zaehler ? Object.values(zaehler).reduce((a, b) => a + b, 0) : null;

  return (
    <Seite icon={SlidersHorizontal} titel={t("Settings")} unterzeile={t("Manage your profile, AI models, memory imports, backups and reset options.")}>
      <div className="grid gap-5">
        {fehler && <Fehler text={fehler} />}
        <Karte><LanguageSelect /></Karte>

        <Karte>
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-semibold">{t("Profile")}</p>
              <p className="text-sm text-muted-foreground">{t("This is what Lukas knows about you. Your company, website and contact details are also used in website chat and phone calls.")}</p>
            </div>
            <Button variant="outline" onClick={oeffnen}><Wand2 size={16} /> {t("Restart setup")}</Button>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <Input placeholder="Name" maxLength={80} {...feld("name")} aria-label="Name" />
            <select className="h-10 rounded-xl border border-input bg-background px-3 text-sm" aria-label={t("Type")}
              value={profil.art ?? ""} onChange={(e) => { setProfil((s) => ({ ...s, art: (e.target.value || null) as Profil["art"] })); setGespeichert(false); }}>
              <option value="">{t("— choose one —")}</option>
              <option value="selbststaendig">{t("Self-employed")}</option>
              <option value="privat">{t("Personal")}</option>
            </select>
            <Input placeholder={t("Company")} maxLength={120} {...feld("firma")} aria-label={t("Company")} />
            <Input placeholder={t("Industry")} maxLength={120} {...feld("branche")} aria-label={t("Industry")} />
            <Input placeholder="Website" maxLength={200} {...feld("website")} aria-label="Website" />
            <Input placeholder={t("Location")} maxLength={120} {...feld("ort")} aria-label={t("Location")} />
            <Input placeholder={t("Contact email for inquiries")} type="email" maxLength={200} {...feld("kontaktEmail")} aria-label={t("Contact email")} />
            <Input placeholder={t("Public phone number (for website chat)")} maxLength={40} {...feld("telefonOeffentlich")} aria-label={t("Public phone number")} />
            <Textarea className="sm:col-span-2" rows={3} placeholder={t("About you (optional). What else should Lukas know?")} maxLength={4000} {...feld("ueber")} aria-label={t("About you")} />
          </div>
          <div className="mt-3 flex items-center gap-3">
            <Button onClick={speichern} disabled={laedt === "profil" || !(profil.name ?? "").trim()}>{laedt === "profil" ? <Loader2 className="animate-spin" size={16} /> : <Check size={16} />} {t("Save")}</Button>
            <AnimatePresence>{gespeichert && <motion.span className="text-sm text-[color:var(--ok)]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>{t("Saved")}</motion.span>}</AnimatePresence>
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
          <p className="font-semibold flex items-center gap-2"><Sparkles size={16} /> {t("Import memories")}</p>
          <p className="mb-4 text-sm text-muted-foreground">{t("From ChatGPT, Claude, Gemini and other apps or a previous Lukas export.")}</p>
          <ErinnerungsImport />
        </Karte>

        <Karte>
          <p className="font-semibold flex items-center gap-2"><Download size={16} /> Export</p>
          <p className="mb-4 text-sm text-muted-foreground">{t("Download everything Lukas knows about you as JSON, including conversations, memories, goals, journal, skills, company knowledge and your profile. Credentials and tokens are excluded.")}</p>
          <Button variant="outline" onClick={exportieren} disabled={laedt === "export"}>
            {laedt === "export" ? <Loader2 className="animate-spin" size={16} /> : exportiert ? <Check size={16} /> : <Download size={16} />} {exportiert ? t("Downloaded") : t("Download export")}
          </Button>
        </Karte>

        <Karte className="border-[color:var(--bad)]/30">
          <p className="font-semibold flex items-center gap-2 text-[color:var(--bad)]"><RotateCcw size={16} /> {t("Start over")}</p>
          <p className="text-sm text-muted-foreground">{t("Deletes conversations, memories, goals, journal entries, learned information and skills. The setup wizard will open again.")} <b>{t("What stays")}</b> {t("Phone contacts and inquiries, receipts, company knowledge, settings, credentials and connections.")}</p>
          {resetErgebnis && <p role="status" className="ki-ok mt-3"><Check size={15} /> {resetErgebnis}</p>}
          {!resetOffen ? (
            <Button variant="outline" className="mt-4" onClick={() => setResetOffen(true)}>{t("Reset …")}</Button>
          ) : (
            <motion.div className="mt-4 flex flex-col gap-3" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }}>
              <div className="rounded-2xl bg-[var(--warn-soft)] p-4 text-sm">
                <p className="flex items-center gap-2 font-semibold text-[color:var(--warn)]"><TriangleAlert size={16} /> {t("This cannot be undone.")}</p>
                {zaehler && (
                  <p className="mt-2 text-muted-foreground">
                    {t("Affected")} {persoenlichSumme} {t("entries")}
                    {" — "}{Object.entries(zaehler).filter(([, n]) => n > 0).slice(0, 8).map(([table, n]) => `${n} ${t(TABELLEN_NAMEN[table.replace(/^lukas_/, "")] ?? table.replace(/^lukas_/, ""))}`).join(", ")}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-sm font-semibold">1.</span>
                <Button variant="outline" onClick={exportieren} disabled={laedt === "export"}>
                  {laedt === "export" ? <Loader2 className="animate-spin" size={16} /> : exportiert ? <Check size={16} /> : <Download size={16} />} {exportiert ? t("Export saved") : t("Download export first")}
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-sm font-semibold">2.</span>
                <Input className="max-w-[260px]" placeholder={t("Type ZURUECKSETZEN")} value={wort} onChange={(e) => setWort(e.target.value)} aria-label={t("Confirmation word")} />
                <Button variant="destructive" onClick={zuruecksetzen} disabled={wort !== "ZURUECKSETZEN" || laedt === "reset"}>
                  {laedt === "reset" ? <Loader2 className="animate-spin" size={16} /> : <RotateCcw size={16} />} {t("Reset permanently")}
                </Button>
                <Button variant="ghost" onClick={() => { setResetOffen(false); setWort(""); }}>{t("Cancel")}</Button>
              </div>
              {!exportiert && <p className="text-xs text-muted-foreground">{t("Without an export, the data will be lost. You can still continue.")}</p>}
            </motion.div>
          )}
        </Karte>

        <p className="text-center text-xs text-muted-foreground">
          <a href={URHEBER.portfolio} target="_blank" rel="noopener noreferrer" className="hover:underline">{URHEBER_ZEILE.replace("Entwickelt von", t("Developed by"))}</a>
        </p>
      </div>
    </Seite>
  );
}

/** Connect/disconnect providers — same building block as in the facility assistant. */
function KiVerbindungenKarte() {
  const { t } = useSprache();
  return (
    <Karte>
      <p className="font-semibold flex items-center gap-2"><Wand2 size={16} /> {t("AI connections")}</p>
      <p className="mb-4 text-sm text-muted-foreground">{t("By signing in, with your own key or locally. Keys are verified and stored encrypted only.")}</p>
      <KiVerbinden kompakt />
    </Karte>
  );
}

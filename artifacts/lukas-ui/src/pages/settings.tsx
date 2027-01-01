// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "@/lib/api-message";
import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight, Check, Download, Loader2, RotateCcw, Sparkles, TriangleAlert, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Page, Card, Error as ErrorValue } from "@/components/page";
import { MemoryImport } from "@/components/memory-import";
import { ModelSelection } from "@/components/model-selection";
import { AiConnect } from "@/components/connect-ai";
import { OwnServers } from "@/components/own-servers";
import { IPhoneApp } from "@/components/iphone-app";
import { AccentSetting } from "@/components/accent-setting";
import { LanguageSelect } from "@/components/language-select";
import { useLanguage, useT } from "@/lib/i18n";
import { HeartbeatSetting, FrontierSetting } from "@/components/runtime-settings";
import { WorkBudgetSetting } from "@/components/work-budget";
import { useSetup } from "@/components/setup-gate";
import { api, downloadExport, type Profile } from "@/lib/lukas-api";
import "./setup-wizard.css";
import { AUTHOR, AUTHOR_LINE } from "@/lib/author";

/*
 * Settings: Profile, models, bringing memories, export, resetting. Resetting only deletes personal
 * (conversations, memories, goals, diary, learned, skills). It only works after the export has been
 * downloaded – or expressly without.
 */
const TABLES_NAMES: Record<string, string> = {
  conversations: "Gespräche", messages: "Nachrichten", memories: "Erinnerungen", goals: "Ziele", diary: "Tagebuch",
  skills: "Skills", erfahrungen: "Erfahrungen", strategies: "Strategien", episodes: "Episoden", claims: "Fakten",
  meldungen: "Meldungen", telefon_gedaechtnis: "Telefon-Gedächtnis",
};

export default function Settings() {
  const t = useT();
  const { stand: setupStatus, neuLaden: newLoad, oeffnen: open } = useSetup();
  const [profile, setProfile] = useState<Partial<Profile>>(setupStatus?.profil ?? {});
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const [exported, setExported] = useState(false);
  const [counter, setCounter] = useState<Record<string, number> | null>(null);
  const [resetPending, setResetPending] = useState(false);
  const [resetWord, setResetWord] = useState("");
  const [resetResult, setResetResult] = useState<string | null>(null);

  useEffect(() => { if (setupStatus?.profil) setProfile(setupStatus.profil); }, [setupStatus?.profil]);
  useEffect(() => {
    if (!resetPending) return;
    api<{ persoenlich: Record<string, number> }>("/lukas/sicherung/uebersicht").then((d) => setCounter(d.persoenlich)).catch(() => setCounter(null));
  }, [resetPending]);

  const field = (key: keyof Profile) => ({
    value: (profile[key] as string | null) ?? "",
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => { setProfile((s) => ({ ...s, [key]: e.target.value })); setSaved(false); },
  });

  const save = async () => {
    setLoading("profil"); setError(null);
    try { await api("/lukas/profil", { method: "PUT", body: profile }); setSaved(true); await newLoad(); }
    catch (e) { setError(e instanceof Error ? apiMessage(e.message, t) : t("Saving failed")); }
    finally { setLoading(null); }
  };

  const exportData = async () => {
    setLoading("export"); setError(null);
    try { await downloadExport(); setExported(true); }
    catch (e) { setError(e instanceof Error ? apiMessage(e.message, t) : t("Export failed")); }
    finally { setLoading(null); }
  };

  const reset = async () => {
    setLoading("reset"); setError(null);
    try {
      const r = await api<{ geloescht: Record<string, number> }>("/lukas/sicherung/zuruecksetzen", { body: { bestaetigung: "ZURUECKSETZEN" } });
      const sum = Object.values(r.geloescht).reduce((a, b) => a + b, 0);
      setResetResult(t("Deleted {v1} entries. Lukas is starting fresh.", { v1: sum }));
      setResetPending(false); setResetWord("");
      setTimeout(() => { void newLoad(); }, 1200);
    } catch (e) { setError(e instanceof Error ? apiMessage(e.message, t) : t("Reset failed")); }
    finally { setLoading(null); }
  };

  const personalSum = counter ? Object.values(counter).reduce((a, b) => a + b, 0) : null;

  return (
    <Page titel={t("Settings")} unterzeile={t("Manage your profile, AI models, memory imports, backups and reset options.")}>
      <div className="grid gap-5">
        {error && <ErrorValue text={error} />}
        <Card><LanguageSelect /></Card>
        <Card><AccentSetting /></Card>

        <Card>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-[1_1_260px]">
              <p className="font-semibold">{t("Profile")}</p>
              <p className="text-sm text-muted-foreground">{t("This is what Lukas knows about you. Your company, website and contact details are also used in website chat and phone calls.")}</p>
            </div>
            <Button variant="outline" onClick={open}><Wand2 size={16} /> {t("Restart setup")}</Button>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <Input placeholder="Name" maxLength={80} {...field("name")} aria-label="Name" />
            <select className="h-10 rounded-xl border border-input bg-background px-3 text-sm" aria-label={t("Type")}
              value={profile.art ?? ""} onChange={(e) => { setProfile((s) => ({ ...s, art: (e.target.value || null) as Profile["art"] })); setSaved(false); }}>
              <option value="">{t("— choose one —")}</option>
              <option value="selbststaendig">{t("Self-employed")}</option>
              <option value="privat">{t("Personal")}</option>
            </select>
            <Input placeholder={t("Company")} maxLength={120} {...field("firma")} aria-label={t("Company")} />
            <Input placeholder={t("Industry")} maxLength={120} {...field("branche")} aria-label={t("Industry")} />
            <Input placeholder="Website" maxLength={200} {...field("website")} aria-label="Website" />
            <Input placeholder={t("Location")} maxLength={120} {...field("ort")} aria-label={t("Location")} />
            <Input placeholder={t("Contact email for inquiries")} type="email" maxLength={200} {...field("kontaktEmail")} aria-label={t("Contact email")} />
            <Input placeholder={t("Public phone number (for website chat)")} maxLength={40} {...field("telefonOeffentlich")} aria-label={t("Public phone number")} />
            <Textarea className="sm:col-span-2" rows={3} placeholder={t("About you (optional). What else should Lukas know?")} maxLength={4000} {...field("ueber")} aria-label={t("About you")} />
          </div>
          <div className="mt-3 flex items-center gap-3">
            <Button onClick={save} disabled={loading === "profil" || !(profile.name ?? "").trim()}>{loading === "profil" ? <Loader2 className="animate-spin" size={16} /> : <Check size={16} />} {t("Save")}</Button>
            <AnimatePresence>{saved && <motion.span className="text-sm text-[color:var(--ok)]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>{t("Saved")}</motion.span>}</AnimatePresence>
          </div>
        </Card>

        <Card><IPhoneApp /></Card>

        <AiConnectionsCard />

        <Card><OwnServers /></Card>

        <Card>
          <ModelSelection />
          <FrontierSetting />
        </Card>

        <div id="work-budget" className="scroll-mt-6 has-[.work-budget-empty]:hidden">
          <Card><WorkBudgetSetting /></Card>
        </div>

        <Card>
          <HeartbeatSetting />
        </Card>

        <Card>
          <p className="font-semibold flex items-center gap-2"><Sparkles size={16} /> {t("Import memories")}</p>
          <p className="mb-4 text-sm text-muted-foreground">{t("From ChatGPT, Claude, Gemini and other apps or a previous Lukas export.")}</p>
          <MemoryImport />
        </Card>

        <Card>
          <p className="font-semibold flex items-center gap-2"><Download size={16} /> Export</p>
          <p className="mb-4 text-sm text-muted-foreground">{t("Download everything Lukas knows about you as JSON, including conversations, memories, goals, journal, skills, company knowledge and your profile. Credentials and tokens are excluded.")}</p>
          <Button variant="outline" onClick={exportData} disabled={loading === "export"}>
            {loading === "export" ? <Loader2 className="animate-spin" size={16} /> : exported ? <Check size={16} /> : <Download size={16} />} {exported ? t("Downloaded") : t("Download export")}
          </Button>
        </Card>

        <Card className="border-[color:var(--bad)]/30">
          <p className="font-semibold flex items-center gap-2 text-[color:var(--bad)]"><RotateCcw size={16} /> {t("Start over")}</p>
          <p className="text-sm text-muted-foreground">{t("Deletes conversations, memories, goals, journal entries, learned information and skills. The setup wizard will open again.")} <b>{t("What stays")}</b> {t("Phone contacts and inquiries, receipts, company knowledge, settings, credentials and connections.")}</p>
          {resetResult && <p role="status" className="ki-ok mt-3"><Check size={15} /> {resetResult}</p>}
          {!resetPending ? (
            <Button variant="outline" className="mt-4" onClick={() => setResetPending(true)}>{t("Reset …")}</Button>
          ) : (
            <motion.div className="mt-4 flex flex-col gap-3" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }}>
              <div className="rounded-2xl bg-[var(--warn-soft)] p-4 text-sm">
                <p className="flex items-center gap-2 font-semibold text-[color:var(--warn)]"><TriangleAlert size={16} /> {t("This cannot be undone.")}</p>
                {counter && (
                  <p className="mt-2 text-muted-foreground">
                    {t("Affected")} {personalSum} {t("entries")}
                    {" — "}{Object.entries(counter).filter(([, n]) => n > 0).slice(0, 8).map(([table, n]) => `${n} ${t(TABLES_NAMES[table.replace(/^lukas_/, "")] ?? table.replace(/^lukas_/, ""))}`).join(", ")}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-sm font-semibold">1.</span>
                <Button variant="outline" onClick={exportData} disabled={loading === "export"}>
                  {loading === "export" ? <Loader2 className="animate-spin" size={16} /> : exported ? <Check size={16} /> : <Download size={16} />} {exported ? t("Export saved") : t("Download export first")}
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-sm font-semibold">2.</span>
                <Input className="max-w-[260px]" placeholder={t("Type ZURUECKSETZEN")} value={resetWord} onChange={(e) => setResetWord(e.target.value)} aria-label={t("Confirmation word")} />
                <Button variant="destructive" onClick={reset} disabled={resetWord !== "ZURUECKSETZEN" || loading === "reset"}>
                  {loading === "reset" ? <Loader2 className="animate-spin" size={16} /> : <RotateCcw size={16} />} {t("Reset permanently")}
                </Button>
                <Button variant="ghost" onClick={() => { setResetPending(false); setResetWord(""); }}>{t("Cancel")}</Button>
              </div>
              {!exported && <p className="text-xs text-muted-foreground">{t("Without an export, the data will be lost. You can still continue.")}</p>}
            </motion.div>
          )}
        </Card>

        <p className="text-center text-xs text-muted-foreground">
          <a href={AUTHOR.portfolio} target="_blank" rel="noopener noreferrer" className="hover:underline">{AUTHOR_LINE.replace("Entwickelt von", t("Developed by"))}</a>
          {" · "}
          <a href={import.meta.env.BASE_URL + "licenses.txt"} target="_blank" rel="noopener noreferrer" className="hover:underline">{t("Quellcode und Lizenzen")}</a>
        </p>
      </div>
    </Page>
  );
}

/** Connect/disconnect providers — same building block as in the facility assistant. */
function AiConnectionsCard() {
  const { t } = useLanguage();
  return (
    <Card>
      <p className="font-semibold flex items-center gap-2"><Wand2 size={16} /> {t("AI connections")}</p>
      <p className="mb-4 text-sm text-muted-foreground">{t("By signing in, with your own key or locally. Keys are verified and stored encrypted only.")}</p>
      <a className="block rounded-xl border mb-4 p-3 font-medium" href={import.meta.env.BASE_URL+"chatgpt"}>{t("ChatGPT plan")} <ArrowRight className="inline-block align-middle" size={14} aria-hidden="true" /></a>
      <AiConnect kompakt />
    </Card>
  );
}

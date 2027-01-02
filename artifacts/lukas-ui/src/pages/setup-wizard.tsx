// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "@/lib/api-message";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from "framer-motion";
import { ArrowLeft, Briefcase, Check, Globe, Sparkles, User } from "lucide-react";
import { Input } from "@/components/ui/input";
import { LukasStage } from "@/components/lukas-stage";
import type { Expression } from "@/lib/expression";
import { MemoryImport, type ImportControls, type ImportState } from "@/components/memory-import";
import { CompanyKnowledgeImport } from "@/components/company-knowledge-import";
import { AiLogo } from "@/components/ai-logo";
import { AiConnect } from "@/components/connect-ai";
import { MorphButton, type ButtonState } from "@/components/morph-button";
import { AmountChoice, budgetMatters, readAmount, readTokens, TokenChoice, useMoney, useTokens, useWorkBudget } from "@/components/work-budget";
import { api, type SetupStatus, type Profile } from "@/lib/lukas-api";
import { useLanguage, type LanguagePreference } from "@/lib/i18n";
import "./setup-wizard.css";
import { AUTHOR, AUTHOR_LINE } from "@/lib/author";

/*
 * The setup assistant. Appears on the first start (as long as the profile is not marked as set up)
 * and can be opened again in the settings. Movement is part of the operation here, not decoration: -
 * The map changes its height fluently (layout), the new step slides in, while the old one slides out
 * - never an empty moment. - Lukas wanders from the big welcome picture into the header and stays
 * there (common layoutId) - you can see that it is the same. - The main button is ONE button above
 * all Steps: it changes location, breadth and text (morph), instead of disappearing and reappearing.
 * - Progress is a bar that pulls in a springy manner.
 */
type Step = "willkommen" | "name" | "art" | "ki" | "budget" | "erinnerungen" | "firmenwissen" | "fertig";

const SPRING = { type: "spring", stiffness: 260, damping: 30, mass: 0.9 } as const;

export default function Setup({ stand: setupStatus, onFertig: onDone }: { stand: SetupStatus; onFertig: (info?: { vorname: string }) => void }) {
  const { t, wahl: choice, setzeWahl: setPreference, sprache: language } = useLanguage();
  const p = setupStatus.profil;
  const [step, setStep] = useState<Step>(() => (sessionStorage.getItem("lukas_einrichtung_weiter") === "ki" ? "ki" : "willkommen"));
  const [direction, setDirection] = useState(1);
  const [profile, setProfile] = useState<Partial<Profile>>({
    name: p?.name ?? "", art: p?.art ?? null, firma: p?.firma ?? "", branche: p?.branche ?? "",
    website: p?.website ?? "", ort: p?.ort ?? "", kontaktEmail: p?.kontaktEmail ?? "",
  });
  const [supplied, setSupplied] = useState(0);
  const [knowledge, setKnowledge] = useState(setupStatus.firmenwissen);
  const [aiConnected, setAiConnected] = useState(0);
  const [knopf, setKnopf] = useState<ButtonState>("bereit");
  const [nods, setNods] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const quiet = useReducedMotion();
  const money = useMoney();
  const budget = useWorkBudget();
  const [budgetChoice, setBudgetChoice] = useState<string | null>(null);
  const inTokens = budget.data?.counts === "tokens", tokens = useTokens();
  const reloadBudget = budget.reload;
  // Whether there is anything to budget depends on the AI connected one step earlier.
  useEffect(() => { if (aiConnected) reloadBudget?.(); }, [aiConnected, reloadBudget]);
  const currentBudget = (inTokens ? budget.data?.monthlyTokens : budget.data?.monthlyUsd) ?? null;
  const chosenBudget = budgetChoice ?? (currentBudget === null ? null : String(inTokens ? currentBudget / 1_000_000 : currentBudget));
  const budgetAmount = chosenBudget === null ? null : (inTokens ? readTokens : readAmount)(chosenBudget);
  const asksBudget = budgetMatters(budget.data);
  // The reminder import reports what the main button should do (split, take over) – otherwise it is
  // called "Skippe" or "Next".
  const importControls = useRef<ImportControls>(null);
  const [importState, setImportState] = useState<ImportState>({ aktion: null, laedt: false });
  const asksForMore = step === "erinnerungen" && importState.asksForMore;

  useEffect(() => { sessionStorage.removeItem("lukas_einrichtung_weiter"); }, []);

  const steps: Step[] = useMemo(
    () => ["willkommen", "name", "art", "ki", ...(asksBudget ? (["budget"] as const) : []), "erinnerungen", ...(profile.art === "selbststaendig" ? (["firmenwissen"] as const) : []), "fertig"],
    [profile.art, asksBudget],
  );
  const index = Math.max(0, steps.indexOf(step));
  const firstName = (profile.name ?? "").trim().split(/\s+/)[0] ?? "";

  const go = useCallback((goal: Step) => {
    setDirection(steps.indexOf(goal) >= steps.indexOf(step) ? 1 : -1);
    setError(null); setKnopf("bereit"); setStep(goal);
  }, [steps, step]);
  const next = useCallback(() => go(steps[Math.min(index + 1, steps.length - 1)]), [go, steps, index]);
  const back = () => go(steps[Math.max(index - 1, 0)]);

  // Caching profile as soon as name and type are fixed – so nothing is lost when reloading and the
  // import already knows the name.
  const intermediateStorage = async () => {
    setKnopf("laedt"); setError(null);
    try { await api("/lukas/profil", { method: "PUT", body: profile }); next(); }
    catch (e) { setError(e instanceof Error ? apiMessage(e.message, t) : t("Saving failed")); setKnopf("bereit"); }
  };

  // Only this click approves the amount. The suggestion alone changes nothing.
  const approveBudget = async () => {
    setKnopf("laedt"); setError(null);
    if (await budget.save(inTokens ? { monthlyUsd: null, dailyUsd: null, monthlyTokens: budgetAmount } : { monthlyUsd: budgetAmount, dailyUsd: budget.data?.dailyUsd ?? null })) { setBudgetChoice(null); next(); }
    else setKnopf("bereit");
  };

  const complete = async () => {
    setKnopf("laedt"); setError(null);
    try {
      await api("/lukas/einrichtung/abschliessen", { body: profile });
      setKnopf("ok");
      onDone({ vorname: firstName });
    } catch (e) { setError(e instanceof Error ? apiMessage(e.message, t) : t("Finishing failed")); setKnopf("bereit"); }
  };

  useEffect(() => {
    const taste = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || e.shiftKey || (e.target as HTMLElement)?.tagName === "TEXTAREA") return;
      if (step === "willkommen") next();
    };
    window.addEventListener("keydown", taste);
    return () => window.removeEventListener("keydown", taste);
  }, [step, next]);

  const field = (key: keyof Profile) => ({
    value: (profile[key] as string | null) ?? "",
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setProfile((s) => ({ ...s, [key]: e.target.value })),
  });

  /* What the one main button does in this step. */
  const main = ((): { text: string; tun: () => void; aus?: boolean; laedt?: boolean } => {
    switch (step) {
      case "willkommen": return { text: t("Let's go"), tun: next };
      case "name": return { text: t("Continue"), tun: next, aus: !(profile.name ?? "").trim() };
      case "art": return { text: t("Continue"), tun: () => void intermediateStorage(), aus: !profile.art };
      case "ki": return { text: aiConnected ? t("Continue") : t("Connect later"), tun: next };
      case "budget":
        if (budget.data?.separateAccount || (currentBudget && budgetAmount === currentBudget)) return { text: t("Continue"), tun: next };
        if (chosenBudget === null) return { text: t("Decide later"), tun: next };
        return { text: budgetAmount ? t("Allow {amount} per month", { amount: (inTokens ? tokens : money)(budgetAmount) }) : t("Continue"), tun: () => void approveBudget(), aus: !budgetAmount };
      case "erinnerungen": return importState.aktion
        ? { text: importState.aktion.text, tun: () => importControls.current?.weiter(), aus: importState.aktion.aus, laedt: importState.laedt }
        : { text: supplied ? t("Continue") : t("Skip"), tun: next };
      case "firmenwissen": return { text: knowledge ? t("Continue") : t("Skip"), tun: next };
      case "fertig": return { text: t("Meet Lukas"), tun: () => void complete() };
    }
  })();

  const variantsValue = {
    rein: (r: number) => ({ opacity: 0, x: quiet ? 0 : r * 56, scale: quiet ? 1 : 0.985, filter: quiet ? "none" : "blur(8px)" }),
    da: { opacity: 1, x: 0, scale: 1, filter: "blur(0px)" },
    raus: (r: number) => ({ opacity: 0, x: quiet ? 0 : r * -56, scale: quiet ? 1 : 0.985, filter: quiet ? "none" : "blur(8px)" }),
  };
  const onStage = step === "willkommen" || step === "fertig";

  // Lukas "asks" every new question: his mouth moves for a moment.
  const [asks, setAsks] = useState(false);
  useEffect(() => {
    if (quiet) return;
    setAsks(true);
    const timer = setTimeout(() => setAsks(false), 1100);
    return () => clearTimeout(timer);
  }, [step, quiet]);
  const answered = { willkommen: true, name: !!firstName, art: !!profile.art, ki: aiConnected > 0, budget: !!(budgetAmount || budget.data?.separateAccount), erinnerungen: supplied > 0, firmenwissen: knowledge > 0, fertig: true }[step];
  const expression: Expression = error || budget.error ? "sad" : step === "fertig" && asks ? "wink" : answered ? "happy" : "curious";
  const mood = knopf === "laedt" || importState.laedt ? "thinking" : asks && step !== "fertig" ? "speaking" : "idle";

  const number = (n: number, optional = false) => optional ? t("Step {n} · optional", { n }) : t("Step {n}", { n });
  const welcome = step === "willkommen";

  return (
    <div className="einrichtung" data-ort={onStage ? "full" : "side"}>
      <LukasStage place={onStage ? "full" : "side"} mood={mood} expression={expression} nod={nods} />

      <VoiceChoiceChip wahl={choice} sprache={language} onWahl={setPreference} />

      <LayoutGroup id="einrichtung">
        <div className="einrichtung-rahmen">
          <div className="einrichtung-fortschritt" role="progressbar" aria-valuemin={1} aria-valuemax={steps.length} aria-valuenow={index + 1} aria-label={t("Setup progress")}>
            <motion.span className="einrichtung-fortschritt-balken" initial={false} animate={{ scaleX: (index + 1) / steps.length }} transition={SPRING} />
          </div>

          <section className="einrichtung-karte" aria-live="polite">
            {!welcome && (
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.p key={step} className="einrichtung-schritt" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}>
                  {step === "name" && number(1)}
                  {step === "art" && number(2)}
                  {step === "ki" && number(3)}
                  {(step === "budget" || step === "erinnerungen" || step === "firmenwissen") && number(index, true)}
                  {step === "fertig" && t("Done")}
                </motion.p>
              </AnimatePresence>
            )}

            <div className="einrichtung-buehne">
              <AnimatePresence mode="popLayout" custom={direction} initial={false}>
                <motion.div key={step} className="einrichtung-inhalt" custom={direction} variants={variantsValue}
                  initial="rein" animate="da" exit="raus" transition={SPRING}>
                  {step === "willkommen" && (
                    <div className="einrichtung-mitte">
                      <motion.h1 initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.3 }}>{t("Hi. I'm Lukas.")}</motion.h1>
                      <motion.p className="einrichtung-text" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.45 }}>
                        {t("Your personal assistant. A few quick questions so I can get to know you — takes less than two minutes.")}
                      </motion.p>
                    </div>
                  )}

                  {step === "name" && (
                    <div className="einrichtung-form">
                      <h2>{t("What's your name?")}</h2>
                      <p className="einrichtung-text">{t("That's what I'll call you. First and last name, if you like.")}</p>
                      <Input autoFocus className="einrichtung-gross" placeholder={t("Your name")} autoComplete="name" maxLength={80} {...field("name")}
                        onKeyDown={(e) => { if (e.key === "Enter" && (profile.name ?? "").trim()) { e.preventDefault(); next(); } }} />
                      <AnimatePresence>
                        {firstName && (
                          <motion.p className="einrichtung-gruss" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                            {t("Nice to meet you, {name}.", { name: firstName })} <Sparkles size={15} aria-hidden="true" />
                          </motion.p>
                        )}
                      </AnimatePresence>
                    </div>
                  )}

                  {step === "art" && (
                    <div className="einrichtung-form">
                      <h2>{t("How do you work?")}</h2>
                      <p className="einrichtung-text">{t("So I know what I'll mostly help you with.")}</p>
                      <div className="einrichtung-wahl">
                        {([
                          ["selbststaendig", Briefcase, t("Self-employed"), t("Clients, quotes, sales, phone, website — I work for your business.")],
                          ["privat", User, t("Personal"), t("Everyday life, planning, research, learning and your own projects.")],
                        ] as const).map(([id, Icon, title, text]) => (
                          <motion.button key={id} type="button" className="einrichtung-option" aria-pressed={profile.art === id}
                            whileHover={{ y: -3 }} whileTap={{ scale: 0.98 }} onClick={() => setProfile((s) => ({ ...s, art: id }))}>
                            <span className="einrichtung-option-symbol"><Icon size={22} aria-hidden="true" /></span>
                            <span className="einrichtung-option-titel">{title}</span>
                            <span className="einrichtung-option-text">{text}</span>
                            {profile.art === id && <motion.span layoutId="wahl-haken" className="einrichtung-haken" transition={SPRING}><Check size={14} /></motion.span>}
                          </motion.button>
                        ))}
                      </div>
                      <AnimatePresence initial={false}>
                        {profile.art === "selbststaendig" && (
                          <motion.div className="einrichtung-felder" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={SPRING}>
                            <Input placeholder={t("Company (optional)")} maxLength={120} {...field("firma")} />
                            <Input placeholder={t("Industry (e.g. web design, trades)")} maxLength={120} {...field("branche")} />
                            <Input placeholder={t("Website (optional)")} inputMode="url" maxLength={200} {...field("website")} />
                            <Input placeholder={t("City (optional)")} maxLength={120} {...field("ort")} />
                            <Input placeholder={t("Contact email for enquiries (optional)")} type="email" maxLength={200} {...field("kontaktEmail")} />
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  )}

                  {step === "ki" && (
                    <div className="einrichtung-form">
                      <h2>{t("What should I think with?")}</h2>
                      <p className="einrichtung-text">{t("Connect an AI — by signing in, with your own key or locally on your computer. I pick which model handles which task automatically; you can change that any time in Settings.")}</p>
                      <AiConnect onVerbunden={setAiConnected} />
                      {!aiConnected && <p className="einrichtung-hinweis">{t("Without a connected AI I can't answer yet.")}</p>}
                    </div>
                  )}

                  {step === "budget" && (
                    <div className="einrichtung-form">
                      <h2>{t(inTokens ? "How much may I work on my own?" : "How much may I spend on my own?")}</h2>
                      <p className="einrichtung-text">{inTokens ? t("Your model runs on your own computer and costs no money. Choose how many tokens I may use per month while you are away. I stop there and tell you.")
                        : t("Scheduled tasks and goals use AI while you are away. Choose the most this may cost per month. I stop at that amount and tell you.")}</p>
                      {budget.data?.separateAccount
                        ? <p className="einrichtung-hinweis">{t("A separate spending account is configured on this server. It applies instead of a monthly amount.")}</p>
                        : inTokens ? <TokenChoice value={chosenBudget} onChange={setBudgetChoice} suggested={budget.data?.suggestedTokens ?? 20_000_000} />
                        : <AmountChoice value={chosenBudget} onChange={setBudgetChoice} suggested={budget.data?.suggestedUsd ?? 20} />}
                      <p className="einrichtung-hinweis">{inTokens ? t("Our chat works without it. Without a choice I do not start work on my own.") : t("This covers AI costs only, never purchases or transfers. Our chat works without it. Without an amount I do no paid work on my own.")}</p>
                      {budget.error && <p role="alert" className="ki-fehler">{budget.error}</p>}
                    </div>
                  )}

                  {step === "erinnerungen" && (
                    <div className="einrichtung-form">
                      {!asksForMore && <>
                        <h2>{t("Bring your memories?")}</h2>
                        <p className="einrichtung-text">{t("Already using another AI? Bring over what it knows about you — then I don't start from zero. You'll see exactly what gets imported first.")}</p>
                      </>}
                      <MemoryImport steuerung={importControls} onZustand={setImportState} onAbschluss={next}
                        onFertig={(n) => setSupplied((m) => m + n)} />
                    </div>
                  )}

                  {step === "firmenwissen" && (
                    <div className="einrichtung-form">
                      <h2>{profile.firma ? t("What should I know about {firma}?", { firma: profile.firma }) : t("What should I know about your business?")}</h2>
                      <p className="einrichtung-text">{t("Services, prices, references — I use this to answer enquiries in the website chat and on the phone. You can add more any time under Company knowledge, or tell me in chat “Remember for company knowledge: …”.")}</p>
                      <CompanyKnowledgeImport startUrl={profile.website ?? ""} onFertig={(n) => setKnowledge((w) => w + n)} />
                    </div>
                  )}

                  {step === "fertig" && (
                    <div className="einrichtung-mitte">
                      <h2>{firstName ? t("All set, {name}.", { name: firstName }) : t("All set.")}</h2>
                      <ul className="einrichtung-zusammenfassung">
                        {[
                          profile.art === "selbststaendig" ? `${t("Self-employed")}${profile.firma ? ` · ${profile.firma}` : ""}` : t("Personal #2"),
                          ...(currentBudget ? [t("{amount} per month for autonomous work", { amount: (inTokens ? tokens : money)(currentBudget) })] : []),
                          ...(supplied > 0 ? [t("{n} memories imported", { n: supplied })] : []),
                          ...(knowledge > 0 ? [t("{n} company knowledge entries", { n: knowledge })] : []),
                        ].map((text, i) => (
                          <motion.li key={text} initial={{ opacity: 0, y: 8, scale: 0.95 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ delay: 0.25 + i * 0.08 }}>{text}</motion.li>
                        ))}
                        <AiLine />
                      </ul>
                      <p className="einrichtung-text">{t("Just ask me anything. We'll set up phone, website chat and other connections together when you're ready.")}</p>
                    </div>
                  )}
                </motion.div>
              </AnimatePresence>
            </div>

            <AnimatePresence>
              {error && <motion.p role="alert" className="ki-fehler" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>{error}</motion.p>}
            </AnimatePresence>

            <div className={`einrichtung-nav ${welcome ? "einrichtung-nav--mitte" : ""}`}>
              <AnimatePresence initial={false}>
                {!welcome && (
                  <motion.button key="zurueck" type="button" className="morph-knopf morph-knopf--leise" onClick={back}
                    initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -8 }} layout="position">
                    <ArrowLeft size={16} /> {t("Back")}
                  </motion.button>
                )}
              </AnimatePresence>
              {!asksForMore && <MorphButton layoutId="einrichtung-haupt" gross={welcome || step === "fertig"} inhaltKey={main.text} label={main.text}
                auge zustand={main.laedt ? "laedt" : knopf} disabled={main.aus} onClick={() => { setNods(n => n + 1); main.tun(); }} okText={t("Here we go!")}>
                {main.text}
              </MorphButton>}
            </div>
          </section>

          <footer className="einrichtung-fuss">
            <a href={AUTHOR.portfolio} target="_blank" rel="noopener noreferrer">{language === "en" ? AUTHOR_LINE.replace("Entwickelt von", "Developed by") : AUTHOR_LINE}</a>
          </footer>
        </div>
      </LayoutGroup>
    </div>
  );
}

/** Language at the top right: detected from the system, switchable. */
function VoiceChoiceChip({ wahl: choice, sprache: language, onWahl: onChoice }: { wahl: LanguagePreference; sprache: "de" | "en"; onWahl: (w: LanguagePreference) => void }) {
  return (
    <div className="einrichtung-sprache" role="group" aria-label="Sprache / Language">
      <Globe size={14} aria-hidden="true" />
      {(["de", "en"] as const).map((s) => (
        <button key={s} type="button" aria-pressed={language === s} onClick={() => onChoice(choice === "auto" && language === s ? "auto" : s)}>
          {language === s && <motion.span layoutId="sprache-hg" className="einrichtung-sprache-hg" transition={SPRING} />}
          <span className="relative">{s === "de" ? "Deutsch" : "English"}</span>
        </button>
      ))}
    </div>
  );
}

/*
 * Which AI Lukas uses: connected provider and the automatically selected model.
 */
type ModelStatus = {
  anbieter: Array<{ id: string; name: string; verbunden: boolean }>;
  plaetze: Array<{ platz: string; gilt?: string; quelle?: string; aktiv?: string }>;
};
function AiLine() {
  const { t } = useLanguage();
  const [modelStatus, setModelStatus] = useState<ModelStatus | null>(null);
  useEffect(() => {
    let active = true;
    api<ModelStatus>("/lukas/modelle").then((d) => { if (active) setModelStatus(d); }).catch(() => {});
    return () => { active = false; };
  }, []);
  const general = modelStatus?.plaetze?.find((p) => p.platz === "general");
  const spec = general?.aktiv ?? general?.gilt;
  if (!spec) return null;
  const [id, ...rest] = spec.split(":");
  const name = modelStatus?.anbieter?.find((a) => a.id === id)?.name ?? id;
  return (
    <motion.li initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.5 }}>
      <AiLogo id={id === "local" ? "openrouter" : id} groesse={14} className="mr-1 inline align-[-2px]" />
      {t("AI")}: {name} · {rest.join(":")}
      {general?.quelle === "automatisch" ? ` ${t("(chosen automatically, change it in Settings)")}` : ""}
    </motion.li>
  );
}

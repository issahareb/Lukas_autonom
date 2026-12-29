// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { currentLocale, t as translate, useLanguage } from "@/lib/i18n";
import { useEffect, useRef, useState } from "react";
import { mood as moodValue, energy as energyValue } from "@/lib/words";
import { useLocation } from "wouter";
import { useGetLukasDashboard } from "@workspace/api-client-react";
import { formatDistanceToNow } from "date-fns";
import { de, enUS } from "date-fns/locale";
import { ArrowUpRight, BookOpen, Brain, CalendarClock, ChevronDown } from "lucide-react";
import { motion, type Variants } from "framer-motion";
import { AnimatedNumber as NumberValue, short } from "@/components/number";
import { HistoryLine } from "@/components/history-line";
import { usePhoneStatus, useUsageStatus, useWebsiteStatus } from "@/hooks/use-cockpit";
import { useSetup } from "@/components/setup-gate";
import { StartComposer } from "@/components/start-composer";
import { PromptSuggestions } from "@/components/prompt-suggestions";
import { NeedsAttention } from "@/components/pending-actions";
import { EmergencyStop } from "@/components/emergency-stop";
import { useMoney, useWorkBudget, type WorkBudgetAnswer } from "@/components/work-budget";
import { useVoiceSession } from "@/hooks/use-voice-session";
import "./dashboard.css";
import { HomeWidgets } from "@/components/home-widgets";
import { queueChat, queueFiles, readHandoff, readHomeDraft, saveHomeDraft } from '@/lib/chat-draft';

function gruss(name: string | null | undefined, now = new Date()) {
  const hourValue = Number(now.toLocaleString("de-DE", { hour: "numeric", hour12: false, timeZone: "Europe/Berlin" }));
  const timeOfDay = hourValue < 5 ? translate("Good night") : hourValue < 11 ? translate("Good morning") : hourValue < 18 ? translate("Good afternoon") : translate("Good evening");
  const datum = now.toLocaleDateString(currentLocale(), { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Berlin" });
  const firstName = name?.trim().split(/\s+/)[0];
  return `${timeOfDay}${firstName ? `, ${firstName}` : ""} · ${datum}`;
}

/* The sections fade in once, when opened. */
const cocket: Variants = {
  zu: { opacity: 0, y: 8 },
  auf: { opacity: 1, y: 0, transition: { duration: .35, ease: [.22, 1, .36, 1] } },
};

export default function Dashboard() {
  const { t, locale } = useLanguage();
  const [, navigate] = useLocation();
  const [text, setText] = useState(readHomeDraft);
  const [dayBlocked, setDayBlocked] = useState(false);
  useEffect(() => saveHomeDraft(text), [text]);
  // The page may be gone before the effect above runs, so the stored draft is cleared here as well.
  const handOver = (mode: 'send' | 'draft', content: string) => { queueChat(content, mode); saveHomeDraft(""); setText(""); };
  const language = useVoiceSession();
  const { data, isError, refetch } = useGetLukasDashboard();
  const phone = usePhoneStatus();
  const website = useWebsiteStatus();
  const setup = useSetup();
  const usage = useUsageStatus();
  const budget = useWorkBudget().data;
  // The card and its count must refer to the same successful inbox response.
  const [pendingCount, setPendingCount] = useState<number | null>(null);
  const pendingValue = pendingCount ?? 0;
  function send() {
    const question = text.trim();
    if (!question) return;
    handOver('send', question);
    navigate("/chat");
  }
  function showDay() {
    // A previous handoff may have been sent already. Never replace or replay it.
    if (readHandoff()) { setDayBlocked(true); return; }
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    queueChat((locale === "de-DE" ? "/heute " : "/today ") + zone, 'send');
    navigate("/chat");
  }
  const field = useRef<HTMLTextAreaElement>(null);
  function fill(prompt: string) {
    setText(prompt);
    requestAnimationFrame(() => { const el = field.current; el?.focus(); el?.setSelectionRange(el.value.length, el.value.length); });
  }
  // The first screen belongs to the question. Everything else appears on the way down.
  const overview = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const scroller = overview.current?.closest(".app-scroll");
    if (!scroller || open) return;
    const look = () => { if (scroller.scrollTop > 24) setOpen(true); };
    look();
    scroller.addEventListener("scroll", look, { passive: true });
    return () => scroller.removeEventListener("scroll", look);
  }, [open]);
  function showOverview() {
    setOpen(true);
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    overview.current?.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
    overview.current?.focus({ preventScroll: true });
  }
  const opening = (path: string) => () => navigate(path);
  const status = data?.status,
    diary = data?.recentDiary?.[0],
    reminder = data?.recentMemories?.[0];
  const since = (value: Date | string | null | undefined) => {
    if (!value) return undefined;
    const d = new Date(value);
    return Number.isNaN(d.getTime())
      ? undefined
      : formatDistanceToNow(d, { addSuffix: true, locale: locale === "de-DE" ? de : enUS });
  };
  const voiceText =
    language.status === "spricht"
      ? t("Lukas is speaking")
      : language.status === "hoert"
        ? t("I’m listening")
        : language.status === "verbindet"
          ? t("Connecting")
          : "";
  const goals = data?.activeGoals?.slice(0, 3) ?? [];
  const notAvailable = isError && !data;

  return (
    <div className="home-page cockpit">
      <div className="start-buehne">
        <EmergencyStop />
        <section className={"start-kopf home-conversation " + (language.aktiv ? "is-active" : "")} aria-label={t("Talk or write to Lukas")}>
          <p className="start-gruss">{gruss(setup.stand?.profil?.name)}</p>
          <h1>{language.aktiv ? t("I’m all ears.") : <>{t("What shall we work on today")}?</>}</h1>
          <StartComposer value={text} onChange={setText} onSend={send} voice={language} field={field}
            onAttach={files => { queueFiles(files); handOver('draft', text); navigate('/chat'); }} />
          <p className="home-voice-state" aria-live="polite">{voiceText}</p>
          <PromptSuggestions onFill={fill} hidden={!!text || language.aktiv || language.status === "verbindet"}>
            <button type="button" onClick={showDay}><CalendarClock size={16} aria-hidden="true" />{t("Show my day")}</button>
            {dayBlocked && <p role="alert">{t("Open the unfinished chat first.")}</p>}
          </PromptSuggestions>
        </section>
        <button type="button" className="start-griff" aria-controls="ueberblick" onClick={showOverview}>
          {pendingValue > 0
            ? <><span className="kachel-zaehler"><NumberValue wert={pendingValue} /></span>{pendingValue === 1 ? t("wartet auf dich") : t("warten auf dich")}</>
            : t("Überblick")}
          <ChevronDown size={17} aria-hidden="true" />
        </button>
      </div>

      <section id="ueberblick" ref={overview} className="ueberblick" data-offen={open || undefined} aria-label={t("Überblick")} tabIndex={-1} onFocus={() => setOpen(true)}>
      {isError && (
        <div className="home-fetch-error" role="alert">
          <span>{t("Current status is unavailable.")}</span>
          <button type="button" onClick={() => refetch()}>{t("Reload")}</button>
        </div>
      )}

      <HomeWidgets budget={budget && <BudgetCell budget={budget} onClick={opening("/einstellungen")} />} pending={pendingCount} phone={phone} hasGoals={!!goals.length} showDay={showDay}
        inbox={
        <motion.section variants={cocket} className="kachel kachel--wartet" data-leer={pendingCount === 0 || undefined} aria-labelledby="k-wartet">
          <header className="kachel-kopf">
            <h2 id="k-wartet">{pendingValue > 0 ? t("Waiting for you") : t("Inbox")}</h2>
            {pendingValue > 0 && <span className="kachel-zaehler"><NumberValue wert={pendingValue} /></span>}
            <button type="button" className="kachel-mehr" onClick={opening("/approvals")} aria-label={t("Open inbox")}><ArrowUpRight size={17} /></button>
          </header>
          <div className="home-pending"><NeedsAttention kompakt onCount={setPendingCount} /></div>
        </motion.section>
        }
        tiles={{
          focus: (
            <motion.button variants={cocket} type="button" className="kachel kachel--fokus home-focus" onClick={opening("/goals")}>
              <span className="kachel-kopf">
                <span className="kachel-titel">{t("Current focus")}</span>
                <ArrowUpRight size={18} aria-hidden="true" className="kachel-pfeil" />
              </span>
              <h3>{status?.obsession || (status ? t("Room for new ideas") : notAvailable ? t("Status unavailable") : t("Loading … #2"))}</h3>
              <span className="home-mood">
                <span className="home-mood-dot" aria-hidden="true" />
                <span>{status?.mood ? moodValue(status.mood, t) : (notAvailable ? t("Unavailable") : t("Loading mood …"))}</span>
                {status && <small>{t("Energy")} {energyValue(status.energy, t)}</small>}
              </span>
            </motion.button>
          ),
          phone: (
            <motion.button variants={cocket} type="button" className="kachel kachel--zahl" onClick={opening("/telefonanfragen")}>
              <span className="kachel-kopf">
                <span className="kachel-titel">{t("Phone")}</span>
                <ArrowUpRight size={17} aria-hidden="true" className="kachel-pfeil" />
              </span>
              <span className="kachel-wert">{phone ? <NumberValue wert={phone.neu} /> : "–"}</span>
              <span className="kachel-text">{phone ? (phone.neu === 1 ? t("new inquiry") : t("new inquiries")) : t("Phone unavailable")}{phone && phone.rueckrufe > 0 ? phone.rueckrufe === 1 ? t(" · 1 callback scheduled") : t(" · {count} callbacks scheduled", { count: phone.rueckrufe }) : ""}</span>
              {phone?.letzte?.zusammenfassung && <span className="kachel-zitat">„{phone.letzte.zusammenfassung}“</span>}
            </motion.button>
          ),
          website: (
            <motion.button variants={cocket} type="button" className="kachel kachel--zahl" onClick={opening("/websites")}>
              <span className="kachel-kopf">
                <span className="kachel-titel">{website?.domain ?? "Website"}</span>
                {website && website.aktiv > 0 && <span className="kachel-live"><i aria-hidden="true" />live</span>}
                <ArrowUpRight size={17} aria-hidden="true" className="kachel-pfeil" />
              </span>
              <span className="kachel-wert">{website ? <NumberValue wert={website.aktiv} /> : "–"}</span>
              <span className="kachel-text">{website ? t("on the site now · {v1} visits in 7 days", { v1: website.besuche.toLocaleString(locale) }) : t("Connect your website")}</span>
            </motion.button>
          ),
          usage: (
            <motion.button variants={cocket} type="button" className="kachel kachel--zahl" onClick={opening("/kennzahlen")}>
              <span className="kachel-kopf">
                <span className="kachel-titel">{t("Usage today")}</span>
                <ArrowUpRight size={17} aria-hidden="true" className="kachel-pfeil" />
              </span>
              <span className="kachel-wert">{usage ? <NumberValue wert={usage.heute} format={short} /> : "–"}</span>
              <span className="kachel-text">{usage ? t("tokens · {v1} model calls", { v1: usage.aufrufeHeute.toLocaleString(locale) }) : t("Usage unavailable")}</span>
              {usage && <HistoryLine werte={usage.verlauf} className="kachel-linie" label={t("Tokens in the last 14 days")} />}
            </motion.button>
          ),
          goals: (
            <motion.section variants={cocket} className="kachel kachel--ziele" aria-labelledby="k-ziele">
              <header className="kachel-kopf">
                <h2 id="k-ziele">{t("What Lukas is working on")}</h2>
                <button type="button" className="kachel-mehr" onClick={opening("/goals")} aria-label={t("All goals")}><ArrowUpRight size={17} /></button>
              </header>
              {goals.length > 0 ? (
                <ol className="home-goal-list">
                  {goals.map((goal) => (
                    <li key={goal.id}>
                      <button type="button" className="home-goal" onClick={opening("/goals")}>
                        <span className="home-goal-copy">
                          <span>{goal.title}</span>
                          <small>{goal.progress || goal.description}</small>
                        </span>
                      </button>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="home-empty">
                  {data ? t("No active goals yet. Give Lukas a direction.") : notAvailable ? t("Your goals are currently unavailable.") : t("Loading your goals …")}
                </p>
              )}
              <button type="button" className="kachel-fuss" onClick={opening("/goals")}>
                {status ? status.activeGoalsCount + t(" active goals") : notAvailable ? t("Goals unavailable") : t("Loading goals …")}
              </button>
            </motion.section>
          ),
          memory: (
            <motion.section variants={cocket} className="kachel kachel--wissen" aria-labelledby="k-wissen">
              <header className="kachel-kopf">
                <h2 id="k-wissen">{t("Recently recorded")}</h2>
                <button type="button" className="kachel-mehr" onClick={opening("/gehirn")} aria-label={t("Open brain")}><ArrowUpRight size={17} /></button>
              </header>
              <button type="button" className="kachel-eintrag" onClick={opening("/diary")}>
                <BookOpen size={17} aria-hidden="true" />
                <span>
                  <small>{t("Journal")}{diary?.createdAt && since(diary.createdAt) ? " · " + since(diary.createdAt) : ""}</small>
                  <span>{diary?.content || (data ? t("No entries yet") : notAvailable ? t("Unavailable") : t("Loading journal …"))}</span>
                </span>
              </button>
              <button type="button" className="kachel-eintrag" onClick={opening("/memory")}>
                <Brain size={17} aria-hidden="true" />
                <span>
                  <small>{t("Memory #2")}</small>
                  <span>{reminder?.content || (data ? t("Nothing recorded yet") : notAvailable ? t("Unavailable") : t("Loading memories …"))}</span>
                </span>
              </button>
              <button type="button" className="kachel-fuss" onClick={opening("/memory")}>
                {status ? status.memoriesCount + t(" memories") : notAvailable ? t("Memory unavailable") : t("Loading memory …")}
              </button>
              {status?.note && <p className="home-status-note">{status.note}</p>}
            </motion.section>
          ),
        }}
      />
      </section>
    </div>
  );
}

/** What Lukas may still spend on his own. Unknown answers show no cell instead of a wrong number. */
function BudgetCell({ budget, onClick }: { budget: WorkBudgetAnswer; onClick: () => void }) {
  const { t } = useLanguage();
  const money = useMoney();
  const { status, monthlyUsd: limit, spentUsd: spent } = budget;
  if (budget.separateAccount || !["available", "exhausted", "missing"].includes(status)) return null;
  const known = status !== "missing" && typeof limit === "number" && typeof spent === "number";
  return (
    <button type="button" className="zelle" onClick={onClick}>
      <span className="kachel-titel">{t("Autonomous work")}</span>
      <span className="kachel-wert">{known ? money(spent) : "–"}</span>
      <span className="kachel-text">{!known ? t("Set the budget")
        : status === "exhausted" ? (budget.limitedBy === "day" ? t("Daily limit reached, Lukas is pausing") : t("Used up for this month, Lukas is pausing"))
          : t("of {amount} this month", { amount: money(limit) })}</span>
      {known && <span className="zelle-balken" data-voll={status === "exhausted" || undefined} aria-hidden="true"><i style={{ transform: `scaleX(${limit > 0 ? Math.min(1, spent / limit) : 1})` }} /></span>}
    </button>
  );
}

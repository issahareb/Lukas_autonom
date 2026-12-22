// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { currentLocale, t as translate, useLanguage } from "@/lib/i18n";
import { useEffect, useRef, useState } from "react";
import { mood as moodValue, energy as energyValue } from "@/lib/words";
import { useLocation } from "wouter";
import { useGetLukasDashboard } from "@workspace/api-client-react";
import { formatDistanceToNow } from "date-fns";
import { de, enUS } from "date-fns/locale";
import {
  ArrowUp,
  ArrowUpRight,
  AudioLines,
  BookOpen,
  Brain,
  CalendarClock,
  Coins,
  Globe,
  Inbox,
  Network,
  Paperclip,
  Phone,
  Target,
  Wallet,
  X,
} from "lucide-react";
import { motion, type Variants } from "framer-motion";
import { AnimatedNumber as NumberValue, short } from "@/components/number";
import { HistoryLine } from "@/components/history-line";
import { usePhoneStatus, useUsageStatus, useWebsiteStatus } from "@/hooks/use-cockpit";
import { useSetup } from "@/components/setup-gate";
import { morphSource } from "@/lib/transition";
import { LukasAvatar, type LukasMood } from "@/components/lukas-avatar";
import { NeedsAttention } from "@/components/pending-actions";
import { EmergencyStop } from "@/components/emergency-stop";
import { useMoney, useWorkBudget, type WorkBudgetAnswer } from "@/components/work-budget";
import { useVoiceSession } from "@/hooks/use-voice-session";
import "./dashboard.css";
import { HomeWidgets } from "@/components/home-widgets";
import { queueChat, readHandoff, readHomeDraft, saveHomeDraft } from '@/lib/chat-draft';

const idleFaces = [
  { expression: "happy", duration: 1500 },
  { expression: "neutral", duration: 2300 },
  { expression: "curious", duration: 1800 },
  { expression: "neutral", duration: 2800 },
  { expression: "wink", duration: 600 },
  { expression: "happy", duration: 1200 },
  { expression: "neutral", duration: 3200 },
] as const;

function HomeCharacter({ mood }: { mood: LukasMood }) {
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    if (mood !== "idle") return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let timer: number;
    let index = 0;
    function advance() {
      index = (index + 1) % idleFaces.length;
      setFrame(index);
      timer = window.setTimeout(advance, idleFaces[index].duration);
    }
    function restart() {
      window.clearTimeout(timer);
      index = 0;
      setFrame(0);
      if (!motion.matches && !document.hidden) {
        timer = window.setTimeout(advance, idleFaces[0].duration);
      }
    }
    restart();
    motion.addEventListener("change", restart);
    document.addEventListener("visibilitychange", restart);
    return () => {
      window.clearTimeout(timer);
      motion.removeEventListener("change", restart);
      document.removeEventListener("visibilitychange", restart);
    };
  }, [mood]);
  return <LukasAvatar close mood={mood} expression={mood === "idle" ? idleFaces[frame].expression : mood === "speaking" ? "neutral" : "curious"} />;
}

function gruss(name: string | null | undefined, now = new Date()) {
  const hourValue = Number(now.toLocaleString("de-DE", { hour: "numeric", hour12: false, timeZone: "Europe/Berlin" }));
  const timeOfDay = hourValue < 5 ? translate("Good night") : hourValue < 11 ? translate("Good morning") : hourValue < 18 ? translate("Good afternoon") : translate("Good evening");
  const datum = now.toLocaleDateString(currentLocale(), { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Berlin" });
  const firstName = name?.trim().split(/\s+/)[0];
  return `${timeOfDay}${firstName ? `, ${firstName}` : ""} · ${datum}`;
}

/* The tiles appear one after the other — once, when opened. */
const cocket: Variants = {
  zu: { opacity: 0, y: 16, scale: 0.985 },
  auf: { opacity: 1, y: 0, scale: 1, transition: { type: "spring", stiffness: 260, damping: 26 } },
};

export default function Dashboard() {
  const { t, locale } = useLanguage();
  const [, navigate] = useLocation();
  const [text, setText] = useState(readHomeDraft);
  const [dayBlocked, setDayBlocked] = useState(false);
  useEffect(() => saveHomeDraft(text), [text]);
  const input = useRef<HTMLTextAreaElement>(null);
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
  const tip = text.trim().length > 0;
  const mood: LukasMood = language.status === "spricht" ? "speaking" : language.aktiv ? "listening" : language.status === "verbindet" ? "thinking" : "idle";
  useEffect(() => {
    const el = input.current;
    if (el) {
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
    }
  }, [text]);
  function send() {
    const question = text.trim();
    if (!question) return;
    queueChat(question, 'send');
    setText("");
    navigate("/chat");
  }
  function showDay() {
    // A previous handoff may have been sent already. Never replace or replay it.
    if (readHandoff()) { setDayBlocked(true); return; }
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    queueChat((locale === "de-DE" ? "/heute " : "/today ") + zone, 'send');
    navigate("/chat");
  }
  /* The clicked tile passes its icon to the head of the target page. */
  const opening = (path: string) => (e: React.MouseEvent<HTMLElement>) => {
    morphSource(e.currentTarget.closest(".kachel, .zelle")?.querySelector(".kachel-symbol") ?? null);
    navigate(path);
  };
  const status = data?.status,
    diary = data?.recentDiary?.[0],
    reminder = data?.recentMemories?.[0];
  const lastLine = language.zeilen[language.zeilen.length - 1];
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
          : t("Talk to Lukas");
  const goals = data?.activeGoals?.slice(0, 3) ?? [];
  const notAvailable = isError && !data;
  const latestActive = since(status?.lastActive);

  return (
    <div className="home-page cockpit">
      <section className={"cockpit-kopf home-conversation " + (language.aktiv ? "is-active" : "")} aria-label={t("Talk or write to Lukas")}>
        <div className="home-character" data-lukas-landeplatz="" role="img" aria-label={mood === "speaking" ? t("Lukas is speaking") : mood === "listening" ? t("Lukas is listening") : mood === "thinking" ? t("Lukas is connecting") : t("Lukas is waiting")}><HomeCharacter mood={mood} /></div>
        <div className="cockpit-kopf-text">
          <p className="cockpit-gruss">{gruss(setup.stand?.profil?.name)}</p>
          <h1>{language.aktiv ? t("I’m all ears.") : <>{t("What shall we work on today")}?</>}</h1>
          <p className="home-voice-state" aria-live="polite">{voiceText}{latestActive && !language.aktiv ? t(" · last active {v1}", { v1: latestActive }) : ""}</p>
        </div>
        <div className="home-composer">
          <textarea
            ref={input}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
            rows={1}
            placeholder={language.aktiv ? t("Or write to me …") : t("What’s on your mind?")}
            aria-label={t("Question for Lukas")}
          />
          <div className="home-composer-actions">
            <button type="button" className="home-attach" onClick={() => { queueChat(text, 'draft'); navigate('/chat'); }} aria-label={t("Attach file in chat")}>
              <Paperclip size={19} aria-hidden="true" />
            </button>
            {tip && !language.aktiv && language.status !== "verbindet" ? (
              <button type="button" className="home-send" onClick={send} aria-label={t("Send")}><ArrowUp size={21} aria-hidden="true" /></button>
            ) : (
              <button
                type="button"
                className={"home-speak " + (language.aktiv ? "is-active" : "")}
                onClick={language.aktiv || language.status === "verbindet" ? language.beenden : language.starten}
                aria-label={language.status === "verbindet" ? t("Cancel connection") : language.aktiv ? t("End conversation") : t("Talk to Lukas #2")}
              >
                {language.aktiv ? <X size={18} aria-hidden="true" /> : <AudioLines size={18} aria-hidden="true" />}
              </button>
            )}
          </div>
        </div>
        {language.aktiv && lastLine && (
          <p className="home-transcript">
            <span>{lastLine.role === "user" ? t("You") : "Lukas"}</span>
            {lastLine.text}
          </p>
        )}
        {language.fehler && <p className="home-voice-error" role="alert">{language.fehler}</p>}
      </section>

      <div className="cockpit-leiste">
        {!text && !language.aktiv && language.status !== "verbindet" && (
          <div className="home-day">
            <button type="button" onClick={showDay}>
              <CalendarClock size={17} aria-hidden="true" />
              {t("Show my day")}
              <ArrowUpRight size={15} aria-hidden="true" />
            </button>
            {dayBlocked && <p role="alert">{t("Open the unfinished chat first.")}</p>}
          </div>
        )}
        <EmergencyStop />
      </div>

      {isError && (
        <div className="home-fetch-error" role="alert">
          <span>{t("Current status is unavailable.")}</span>
          <button type="button" onClick={() => refetch()}>{t("Reload")}</button>
        </div>
      )}

      {budget && <BudgetCell budget={budget} onClick={opening("/einstellungen")} />}
      <HomeWidgets pending={pendingCount} phone={phone} hasGoals={!!goals.length} showDay={showDay}
        inbox={
        <motion.section variants={cocket} className="kachel kachel--wartet" data-leer={pendingCount === 0 || undefined} aria-labelledby="k-wartet">
          <header className="kachel-kopf">
            <span className="kachel-symbol"><Inbox size={18} aria-hidden="true" /></span>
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
                <span className="kachel-symbol"><Target size={18} aria-hidden="true" /></span>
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
                <span className="kachel-symbol"><Phone size={18} aria-hidden="true" /></span>
                <span className="kachel-titel">{t("Phone")}</span>
                <ArrowUpRight size={17} aria-hidden="true" className="kachel-pfeil" />
              </span>
              <span className="kachel-wert">{phone ? <NumberValue wert={phone.neu} /> : "–"}</span>
              <span className="kachel-text">{phone ? (phone.neu === 1 ? t("new inquiry") : t("new inquiries")) : t("Phone unavailable")}{phone && phone.rueckrufe > 0 ? phone.rueckrufe === 1 ? t(" · 1 callback scheduled") : t(" · {count} callbacks scheduled", { count: phone.rueckrufe }) : ""}</span>
              {phone?.letzte?.zusammenfassung && <span className="kachel-zitat">„{phone.letzte.zusammenfassung}“</span>}
            </motion.button>
          ),
          website: (
            <motion.button variants={cocket} type="button" className="kachel kachel--zahl" onClick={opening("/kennzahlen")}>
              <span className="kachel-kopf">
                <span className="kachel-symbol"><Globe size={18} aria-hidden="true" /></span>
                <span className="kachel-titel">{website?.domain ?? "Website"}</span>
                {website && website.aktiv > 0 && <span className="kachel-live"><i aria-hidden="true" />live</span>}
                <ArrowUpRight size={17} aria-hidden="true" className="kachel-pfeil" />
              </span>
              <span className="kachel-wert">{website ? <NumberValue wert={website.aktiv} /> : "–"}</span>
              <span className="kachel-text">{website ? t("on the site now · {v1} visits in 7 days", { v1: website.besuche.toLocaleString(locale) }) : t("No website connected yet")}</span>
            </motion.button>
          ),
          usage: (
            <motion.button variants={cocket} type="button" className="kachel kachel--zahl" onClick={opening("/kennzahlen")}>
              <span className="kachel-kopf">
                <span className="kachel-symbol"><Coins size={18} aria-hidden="true" /></span>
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
                <span className="kachel-symbol"><Target size={18} aria-hidden="true" /></span>
                <h2 id="k-ziele">{t("What Lukas is working on")}</h2>
                <button type="button" className="kachel-mehr" onClick={opening("/goals")} aria-label={t("All goals")}><ArrowUpRight size={17} /></button>
              </header>
              {goals.length > 0 ? (
                <ol className="home-goal-list">
                  {goals.map((goal, index) => (
                    <li key={goal.id}>
                      <button type="button" className="home-goal" onClick={opening("/goals")}>
                        <span className="home-goal-number" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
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
                <span className="kachel-symbol"><Network size={18} aria-hidden="true" /></span>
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
    </div>
  );
}

/** What Lukas may still spend on his own. Unknown answers show no cell instead of a wrong number. */
function BudgetCell({ budget, onClick }: { budget: WorkBudgetAnswer; onClick: (event: React.MouseEvent<HTMLElement>) => void }) {
  const { t } = useLanguage();
  const money = useMoney();
  const { status, monthlyUsd: limit, spentUsd: spent } = budget;
  if (budget.separateAccount || !["available", "exhausted", "missing"].includes(status)) return null;
  const known = status !== "missing" && typeof limit === "number" && typeof spent === "number";
  return (
    <button type="button" className="zelle" onClick={onClick}>
      <span className="zelle-kopf">
        <span className="kachel-symbol"><Wallet size={16} aria-hidden="true" /></span>
        <span className="kachel-titel">{t("Autonomous work")}</span>
      </span>
      <span className="kachel-wert">{known ? money(spent) : "–"}</span>
      <span className="kachel-text">{!known ? t("Set the budget")
        : status === "exhausted" ? (budget.limitedBy === "day" ? t("Daily limit reached, Lukas is pausing") : t("Used up for this month, Lukas is pausing"))
          : t("of {amount} this month", { amount: money(limit) })}</span>
      {known && <span className="zelle-balken" data-voll={status === "exhausted" || undefined} aria-hidden="true"><i style={{ transform: `scaleX(${limit > 0 ? Math.min(1, spent / limit) : 1})` }} /></span>}
    </button>
  );
}

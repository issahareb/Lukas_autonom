// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { currentLocale, t as translate, useSprache } from "@/lib/i18n";
import { useEffect, useRef, useState } from "react";
import { stimmung, energie } from "@/lib/words";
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
  Coins,
  Globe,
  Inbox,
  Network,
  Paperclip,
  Phone,
  Target,
  X,
} from "lucide-react";
import { motion, type Variants } from "framer-motion";
import { Zahl, kurz } from "@/components/number";
import { Verlaufslinie } from "@/components/history-line";
import { useTelefonStand, useVerbrauchStand, useWebsiteStand } from "@/hooks/use-cockpit";
import { useEinrichtung } from "@/components/setup-gate";
import { offenGesamt, useWartet } from "@/hooks/use-pending";
import { morphQuelle } from "@/lib/transition";
import { LukasAvatar, type LukasMood } from "@/components/lukas-avatar";
import { WartetAufDich } from "@/components/pending-actions";
import { Notstopp } from "@/components/emergency-stop";
import { useSprachsitzung } from "@/hooks/use-voice-session";
import "./dashboard.css";
import { queueChat, readHomeDraft, saveHomeDraft } from '@/lib/chat-draft';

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
  return <LukasAvatar mood={mood} expression={mood === "idle" ? idleFaces[frame].expression : mood === "speaking" ? "neutral" : "curious"} />;
}

function gruss(name: string | null | undefined, jetzt = new Date()) {
  const stunde = Number(jetzt.toLocaleString("de-DE", { hour: "numeric", hour12: false, timeZone: "Europe/Berlin" }));
  const tageszeit = stunde < 5 ? translate("Good night") : stunde < 11 ? translate("Good morning") : stunde < 18 ? translate("Good afternoon") : translate("Good evening");
  const datum = jetzt.toLocaleDateString(currentLocale(), { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Berlin" });
  const vorname = name?.trim().split(/\s+/)[0];
  return `${tageszeit}${vorname ? `, ${vorname}` : ""} · ${datum}`;
}

/* The tiles appear one after the other — once, when opened. */
const raster: Variants = { zu: {}, auf: { transition: { staggerChildren: 0.055, delayChildren: 0.05 } } };
const kachel: Variants = {
  zu: { opacity: 0, y: 16, scale: 0.985 },
  auf: { opacity: 1, y: 0, scale: 1, transition: { type: "spring", stiffness: 260, damping: 26 } },
};

export default function Dashboard() {
  const { t, locale } = useSprache();
  const [, navigate] = useLocation();
  const [text, setText] = useState(readHomeDraft);
  useEffect(() => saveHomeDraft(text), [text]);
  const eingabe = useRef<HTMLTextAreaElement>(null);
  const sprache = useSprachsitzung();
  const { data, isError, refetch } = useGetLukasDashboard();
  const telefon = useTelefonStand();
  const website = useWebsiteStand();
  const einrichtung = useEinrichtung();
  const verbrauch = useVerbrauchStand();
  const wartet = useWartet();
  const offen = offenGesamt(wartet);
  const tippt = text.trim().length > 0;
  const mood: LukasMood = sprache.status === "spricht" ? "speaking" : sprache.aktiv ? "listening" : sprache.status === "verbindet" ? "thinking" : "idle";
  useEffect(() => {
    const el = eingabe.current;
    if (el) {
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
    }
  }, [text]);
  function absenden() {
    const frage = text.trim();
    if (!frage) return;
    queueChat(frage, 'send');
    setText("");
    navigate("/chat");
  }
  /* The clicked tile passes its icon to the head of the target page. */
  const oeffne = (pfad: string) => (e: React.MouseEvent<HTMLElement>) => {
    morphQuelle(e.currentTarget.closest(".kachel")?.querySelector(".kachel-symbol") ?? null);
    navigate(pfad);
  };
  const status = data?.status,
    tagebuch = data?.recentDiary?.[0],
    erinnerung = data?.recentMemories?.[0];
  const letzteZeile = sprache.zeilen[sprache.zeilen.length - 1];
  const seit = (value: Date | string | null | undefined) => {
    if (!value) return undefined;
    const d = new Date(value);
    return Number.isNaN(d.getTime())
      ? undefined
      : formatDistanceToNow(d, { addSuffix: true, locale: locale === "de-DE" ? de : enUS });
  };
  const sprachText =
    sprache.status === "spricht"
      ? t("Lukas is speaking")
      : sprache.status === "hoert"
        ? t("I’m listening")
        : sprache.status === "verbindet"
          ? t("Connecting")
          : t("Talk to Lukas");
  const ziele = data?.activeGoals?.slice(0, 3) ?? [];
  const nichtVerfuegbar = isError && !data;
  const zuletztAktiv = seit(status?.lastActive);

  return (
    <div className="home-page cockpit">
      <section className={"cockpit-kopf home-conversation " + (sprache.aktiv ? "is-active" : "")} aria-label={t("Talk or write to Lukas")}>
        <div className="home-character" data-lukas-landeplatz="" role="img" aria-label={mood === "speaking" ? t("Lukas is speaking") : mood === "listening" ? t("Lukas is listening") : mood === "thinking" ? t("Lukas is connecting") : t("Lukas is waiting")}><HomeCharacter mood={mood} /></div>
        <div className="cockpit-kopf-text">
          <p className="cockpit-gruss">{gruss(einrichtung.stand?.profil?.name)}</p>
          <h1>{sprache.aktiv ? t("I’m all ears.") : <>{t("What shall we work on today")}<span>?</span></>}</h1>
          <p className="home-voice-state" aria-live="polite">{sprachText}{zuletztAktiv && !sprache.aktiv ? t(" · last active {v1}", { v1: zuletztAktiv }) : ""}</p>
        </div>
        <div className="home-composer">
          <textarea
            ref={eingabe}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                absenden();
              }
            }}
            rows={1}
            placeholder={sprache.aktiv ? t("Or write to me …") : t("What’s on your mind?")}
            aria-label={t("Question for Lukas")}
          />
          <div className="home-composer-actions">
            <button type="button" className="home-attach" onClick={() => { queueChat(text, 'draft'); navigate('/chat'); }} aria-label={t("Attach file in chat")}>
              <Paperclip size={19} aria-hidden="true" />
            </button>
            {tippt && !sprache.aktiv && sprache.status !== "verbindet" ? (
              <button type="button" className="home-send" onClick={absenden} aria-label={t("Send")}><ArrowUp size={21} aria-hidden="true" /></button>
            ) : (
              <button
                type="button"
                className={"home-speak " + (sprache.aktiv ? "is-active" : "")}
                onClick={sprache.aktiv || sprache.status === "verbindet" ? sprache.beenden : sprache.starten}
                aria-label={sprache.status === "verbindet" ? t("Cancel connection") : sprache.aktiv ? t("End conversation") : t("Talk to Lukas #2")}
              >
                {sprache.aktiv ? <X size={18} aria-hidden="true" /> : <AudioLines size={18} aria-hidden="true" />}
              </button>
            )}
          </div>
        </div>
        {sprache.aktiv && letzteZeile && (
          <p className="home-transcript">
            <span>{letzteZeile.role === "user" ? t("You") : "Lukas"}</span>
            {letzteZeile.text}
          </p>
        )}
        {sprache.fehler && <p className="home-voice-error" role="alert">{sprache.fehler}</p>}
      </section>

      {isError && (
        <div className="home-fetch-error" role="alert">
          <span>{t("Current status is unavailable.")}</span>
          <button type="button" onClick={() => refetch()}>{t("Reload")}</button>
        </div>
      )}

      <motion.div className="cockpit-raster home-shortcuts" variants={raster} initial="zu" animate="auf">
        <motion.section variants={kachel} className="kachel kachel--wartet" data-leer={offen === 0 || undefined} aria-labelledby="k-wartet">
          <header className="kachel-kopf">
            <span className="kachel-symbol"><Inbox size={18} aria-hidden="true" /></span>
            <h2 id="k-wartet">{offen > 0 ? t("Waiting for you") : t("Inbox")}</h2>
            {offen > 0 && <span className="kachel-zaehler"><Zahl wert={offen} /></span>}
            <button type="button" className="kachel-mehr" onClick={oeffne("/approvals")} aria-label={t("Open inbox")}><ArrowUpRight size={17} /></button>
          </header>
          <Notstopp />
          <div className="home-pending"><WartetAufDich kompakt /></div>
          {offen === 0 && <p className="kachel-ruhe">{t("All done. Lukas needs nothing from you right now.")}</p>}
        </motion.section>

        <motion.button variants={kachel} type="button" className="kachel kachel--fokus home-focus" onClick={oeffne("/goals")}>
          <span className="kachel-kopf">
            <span className="kachel-symbol"><Target size={18} aria-hidden="true" /></span>
            <span className="kachel-titel">{t("Current focus")}</span>
            <ArrowUpRight size={18} aria-hidden="true" className="kachel-pfeil" />
          </span>
          <h3>{status?.obsession || (status ? t("Room for new ideas") : nichtVerfuegbar ? t("Status unavailable") : t("Loading … #2"))}</h3>
          <span className="home-mood">
            <span className="home-mood-dot" aria-hidden="true" />
            <span>{status?.mood ? stimmung(status.mood, t) : (nichtVerfuegbar ? t("Unavailable") : t("Loading mood …"))}</span>
            {status && <small>{t("Energy")} {energie(status.energy, t)}</small>}
          </span>
        </motion.button>

        <motion.button variants={kachel} type="button" className="kachel kachel--zahl" onClick={oeffne("/telefonanfragen")}>
          <span className="kachel-kopf">
            <span className="kachel-symbol"><Phone size={18} aria-hidden="true" /></span>
            <span className="kachel-titel">{t("Phone")}</span>
            <ArrowUpRight size={17} aria-hidden="true" className="kachel-pfeil" />
          </span>
          <span className="kachel-wert">{telefon ? <Zahl wert={telefon.neu} /> : "–"}</span>
          <span className="kachel-text">{telefon ? (telefon.neu === 1 ? t("new inquiry") : t("new inquiries")) : t("Phone unavailable")}{telefon && telefon.rueckrufe > 0 ? telefon.rueckrufe === 1 ? t(" · 1 callback scheduled") : t(" · {count} callbacks scheduled", { count: telefon.rueckrufe }) : ""}</span>
          {telefon?.letzte?.zusammenfassung && <span className="kachel-zitat">„{telefon.letzte.zusammenfassung}“</span>}
        </motion.button>

        <motion.button variants={kachel} type="button" className="kachel kachel--zahl" onClick={oeffne("/kennzahlen")}>
          <span className="kachel-kopf">
            <span className="kachel-symbol"><Globe size={18} aria-hidden="true" /></span>
            <span className="kachel-titel">{website?.domain ?? "Website"}</span>
            {website && website.aktiv > 0 && <span className="kachel-live"><i aria-hidden="true" />live</span>}
            <ArrowUpRight size={17} aria-hidden="true" className="kachel-pfeil" />
          </span>
          <span className="kachel-wert">{website ? <Zahl wert={website.aktiv} /> : "–"}</span>
          <span className="kachel-text">{website ? t("on the site now · {v1} visits in 7 days", { v1: website.besuche.toLocaleString(locale) }) : t("No website connected yet")}</span>
        </motion.button>

        <motion.button variants={kachel} type="button" className="kachel kachel--zahl" onClick={oeffne("/kennzahlen")}>
          <span className="kachel-kopf">
            <span className="kachel-symbol"><Coins size={18} aria-hidden="true" /></span>
            <span className="kachel-titel">{t("Usage today")}</span>
            <ArrowUpRight size={17} aria-hidden="true" className="kachel-pfeil" />
          </span>
          <span className="kachel-wert">{verbrauch ? <Zahl wert={verbrauch.heute} format={kurz} /> : "–"}</span>
          <span className="kachel-text">{verbrauch ? t("tokens · {v1} model calls", { v1: verbrauch.aufrufeHeute.toLocaleString(locale) }) : t("Usage unavailable")}</span>
          {verbrauch && <Verlaufslinie werte={verbrauch.verlauf} className="kachel-linie" label={t("Tokens in the last 14 days")} />}
        </motion.button>

        <motion.section variants={kachel} className="kachel kachel--ziele" aria-labelledby="k-ziele">
          <header className="kachel-kopf">
            <span className="kachel-symbol"><Target size={18} aria-hidden="true" /></span>
            <h2 id="k-ziele">{t("What Lukas is working on")}</h2>
            <button type="button" className="kachel-mehr" onClick={oeffne("/goals")} aria-label={t("All goals")}><ArrowUpRight size={17} /></button>
          </header>
          {ziele.length > 0 ? (
            <ol className="home-goal-list">
              {ziele.map((ziel, index) => (
                <li key={ziel.id}>
                  <button type="button" className="home-goal" onClick={oeffne("/goals")}>
                    <span className="home-goal-number" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
                    <span className="home-goal-copy">
                      <span>{ziel.title}</span>
                      <small>{ziel.progress || ziel.description}</small>
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          ) : (
            <p className="home-empty">
              {data ? t("No active goals yet. Give Lukas a direction.") : nichtVerfuegbar ? t("Your goals are currently unavailable.") : t("Loading your goals …")}
            </p>
          )}
          <button type="button" className="kachel-fuss" onClick={oeffne("/goals")}>
            {status ? status.activeGoalsCount + t(" active goals") : nichtVerfuegbar ? t("Goals unavailable") : t("Loading goals …")}
          </button>
        </motion.section>

        <motion.section variants={kachel} className="kachel kachel--wissen" aria-labelledby="k-wissen">
          <header className="kachel-kopf">
            <span className="kachel-symbol"><Network size={18} aria-hidden="true" /></span>
            <h2 id="k-wissen">{t("Recently recorded")}</h2>
            <button type="button" className="kachel-mehr" onClick={oeffne("/gehirn")} aria-label={t("Open brain")}><ArrowUpRight size={17} /></button>
          </header>
          <button type="button" className="kachel-eintrag" onClick={oeffne("/diary")}>
            <BookOpen size={17} aria-hidden="true" />
            <span>
              <small>{t("Journal")}{tagebuch?.createdAt && seit(tagebuch.createdAt) ? " · " + seit(tagebuch.createdAt) : ""}</small>
              <span>{tagebuch?.content || (data ? t("No entries yet") : nichtVerfuegbar ? t("Unavailable") : t("Loading journal …"))}</span>
            </span>
          </button>
          <button type="button" className="kachel-eintrag" onClick={oeffne("/memory")}>
            <Brain size={17} aria-hidden="true" />
            <span>
              <small>{t("Memory #2")}</small>
              <span>{erinnerung?.content || (data ? t("Nothing recorded yet") : nichtVerfuegbar ? t("Unavailable") : t("Loading memories …"))}</span>
            </span>
          </button>
          <button type="button" className="kachel-fuss" onClick={oeffne("/memory")}>
            {status ? status.memoriesCount + t(" memories") : nichtVerfuegbar ? t("Memory unavailable") : t("Loading memory …")}
          </button>
          {status?.note && <p className="home-status-note">{status.note}</p>}
        </motion.section>
      </motion.div>
    </div>
  );
}

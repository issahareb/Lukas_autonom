// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { LukasAvatar } from "@/components/lukas-avatar";
import type { Expression } from "@/lib/expression";
import { useSprache as useLanguage } from "@/lib/i18n";

/*
 * The handover after the interior assistant. Lukas moves forward and grows, while the dashboard is
 * already loading (it is rendered at the same time, only obscured). Three short images: 1. Waves —
 * he "wakes up" (rings run away from him) 2. Sparks — Points of light pull towards him in a spiral 3
 * A sentence, word for word: "I feel like we're going to have a productive time together." Then his
 * head flies to its place in the dashboard ([data-lukas-landing site]): the place is measured, Lukas
 * slides and shrinks right there, while the surface behind him fades out and the dashpad appears.
 * The head in the dashboard remains invisible until it lands (html[data-lukas-arrival]) and then
 * takes over seamlessly. If there is no visible space (narrow screen, dashboard not there yet), it
 * shrinks as before and hides. With reduced movement: only the sentence, then fade.
 */
const FLIGHT_MS = 1150;

type Flight = { x: number; y: number; scale: number } | null;

/** Where does Lukas land? Center and width of the head in the dashboard, relative to the head here. */
function landingArea(sourceValue: HTMLElement | null): Flight {
  const goal = document.querySelector<HTMLElement>("[data-lukas-landeplatz] .lukas-avatar, [data-lukas-landeplatz]");
  if (!sourceValue || !goal) return null;
  // In the middle of the resting hull (the hovering of the head falls away when departure), large from the head.
  const wrapper = (sourceValue.parentElement ?? sourceValue).getBoundingClientRect();
  const header = sourceValue.getBoundingClientRect();
  const a = { left: wrapper.left + wrapper.width / 2 - header.width / 2, top: wrapper.top + wrapper.height / 2 - header.height / 2, width: header.width, height: header.height };
  const b = goal.getBoundingClientRect();
  if (b.width < 8 || b.bottom < 0 || b.top > window.innerHeight || b.right < 0 || b.left > window.innerWidth) return null;
  return {
    x: b.left + b.width / 2 - (a.left + a.width / 2),
    y: b.top + b.height / 2 - (a.top + a.height / 2),
    scale: b.width / a.width,
  };
}
type Phase = "kommen" | "wellen" | "funken" | "satz" | "gehen";

const SPARKS = 16;

function Handover({ vorname: firstName, onEnde: onEnd }: { vorname?: string; onEnde: () => void }) {
  const { t } = useLanguage();
  const quiet = useReducedMotion();
  const [phase, setPhase] = useState<Phase>(quiet ? "satz" : "kommen");
  const [expressionValue, setExpression] = useState<Expression>("happy");
  const header = useRef<HTMLDivElement>(null);
  const [flight, setFlight] = useState<Flight>(null);

  // Until landing, the head remains hidden in the dashboard – there should be only ONE Lukas.
  useEffect(() => {
    document.documentElement.setAttribute("data-lukas-ankunft", "unterwegs");
    return () => document.documentElement.removeAttribute("data-lukas-ankunft");
  }, []);

  const sentence = firstName
    ? t("I have a feeling we're going to have a productive time together, {name}.", { name: firstName })
    : t("I have a feeling we're going to have a productive time together.");
  const words = useMemo(() => sentence.split(" "), [sentence]);

  useEffect(() => {
    const plan: Array<[Phase | "zwinkern", number]> = quiet
      ? [["gehen", 2600]]
      : [["wellen", 900], ["funken", 1700], ["satz", 2500], ["zwinkern", 2500 + words.length * 110 + 500], ["gehen", 2500 + words.length * 110 + 1700]];
    const clocks = plan.map(([p, ms]) => setTimeout(() => (p === "zwinkern" ? setExpression("wink") : setPhase(p)), ms));
    return () => clocks.forEach(clearTimeout);
  }, [quiet, words.length]);

  useEffect(() => {
    if (phase !== "gehen") return;
    const goal = quiet ? null : landingArea(header.current);
    setFlight(goal);
    setExpression("happy");
    const clocks: number[] = [];
    if (goal) {
      // Just before putting on, blend in the real head, then remove the hulls.
      clocks.push(window.setTimeout(() => document.documentElement.setAttribute("data-lukas-ankunft", "gelandet"), FLIGHT_MS - 120));
      clocks.push(window.setTimeout(onEnd, FLIGHT_MS + 140));
    } else {
      clocks.push(window.setTimeout(onEnd, quiet ? 400 : 900));
    }
    return () => clocks.forEach(clearTimeout);
  }, [phase, onEnd, quiet]);

  useEffect(() => {
    const taste = (e: KeyboardEvent) => { if (["Escape", "Enter", " "].includes(e.key)) setPhase("gehen"); };
    window.addEventListener("keydown", taste);
    return () => window.removeEventListener("keydown", taste);
  }, []);

  const go = phase === "gehen";
  const sparks = useMemo(() => Array.from({ length: SPARKS }, (_, i) => {
    const angle = (i / SPARKS) * Math.PI * 2;
    const distance = 38 + (i % 4) * 9; // vmin
    return { x: Math.cos(angle) * distance, y: Math.sin(angle) * distance, verz: (i % 5) * 0.06, groesse: 5 + (i % 3) * 3 };
  }), []);

  return (
    <motion.div className={`uebergabe${go ? " uebergabe--geht" : ""}`} role="dialog" aria-label={t("Welcome")} aria-live="polite"
      initial={{ opacity: 1 }}
      // With landing site, the huelle stops (only its ground fades out), otherwise everything fades out.
      animate={go && !flight ? { opacity: 0 } : { opacity: 1 }}
      transition={{ duration: quiet ? 0.4 : 0.8, ease: [0.4, 0, 0.2, 1] }}
      onClick={() => setPhase("gehen")}>
      <motion.div className="uebergabe-grund" aria-hidden="true"
        animate={{ opacity: go ? 0 : 1 }} transition={{ duration: 0.75, ease: [0.4, 0, 0.2, 1] }}>
        <div className="uebergabe-licht"><span /><span /></div>
      </motion.div>

      <div className="uebergabe-mitte">
        <div className="uebergabe-buehne">
          {/* 1. Wellen */}
          <AnimatePresence>
            {(phase === "wellen" || phase === "funken" || phase === "satz") && !quiet && [0, 1, 2].map((i) => (
              <motion.span key={`w${i}`} className="uebergabe-welle" aria-hidden="true"
                initial={{ scale: 0.55, opacity: 0.55 }} animate={{ scale: 2.4, opacity: 0 }}
                transition={{ duration: 2.4, delay: i * 0.45, repeat: phase === "satz" ? 0 : Infinity, ease: [0.2, 0.6, 0.3, 1] }} />
            ))}
          </AnimatePresence>

          {/* 2. Funken: ziehen in einer Spirale zu ihm */}
          {phase !== "kommen" && phase !== "wellen" && !quiet && sparks.map((f, i) => (
            <motion.span key={`f${i}`} className="uebergabe-funke" aria-hidden="true" style={{ width: f.groesse, height: f.groesse }}
              initial={{ x: `${f.x}vmin`, y: `${f.y}vmin`, opacity: 0, scale: 0.4 }}
              animate={{ x: [`${f.x}vmin`, `${f.y * 0.5}vmin`, "0vmin"], y: [`${f.y}vmin`, `${-f.x * 0.5}vmin`, "-9vmin"], opacity: [0, 1, 0], scale: [0.4, 1.2, 0.2] }}
              transition={{ duration: 1.5, delay: f.verz, ease: [0.5, 0, 0.3, 1] }} />
          ))}

          <motion.div className="uebergabe-lukas"
            initial={quiet ? { opacity: 0 } : { scale: 0.32, y: "18vh", opacity: 0 }}
            animate={
              go && flight ? { x: flight.x, y: flight.y, scale: flight.scale, opacity: 1 }
                : go ? { scale: quiet ? 1 : 0.5, y: quiet ? 0 : "-8vh", opacity: 0 }
                : { scale: 1, y: 0, opacity: 1 }
            }
            transition={
              go && flight ? { duration: FLIGHT_MS / 1000, ease: [0.65, 0, 0.25, 1] }
                : go ? { duration: 0.8, ease: [0.4, 0, 0.2, 1] }
                : { type: "spring", stiffness: 120, damping: 16, mass: 1.1 }
            }>
            <motion.div ref={header} className="uebergabe-kopf"
              animate={!quiet && phase !== "kommen" && !go ? { y: [0, -10, 0] } : { y: 0 }}
              transition={go ? { duration: 0.35 } : { duration: 3.2, repeat: Infinity, ease: "easeInOut" }}>
              {/* Grinsen statt Sprechmund: der runde Sprechmund wirkte wie Erschrecken. */}
              <LukasAvatar mood="idle" expression={expressionValue} className={`uebergabe-avatar${flight ? " uebergabe-avatar--fliegt" : ""}`} />
            </motion.div>
          </motion.div>
        </div>

        {/* 3. Der Satz */}
        <motion.p className="uebergabe-satz" animate={{ opacity: go ? 0 : 1, y: go ? 10 : 0 }} transition={{ duration: 0.35 }}>
          {(phase === "satz" || go) && words.map((w, i) => (
            <motion.span key={`${w}-${i}`} initial={{ opacity: 0, y: 14, filter: "blur(8px)" }} animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
              transition={{ delay: quiet ? 0 : i * 0.11, duration: 0.5, ease: [0.2, 0.8, 0.2, 1] }}>
              {w}{" "}
            </motion.span>
          ))}
        </motion.p>
        <motion.p className="uebergabe-laedt" initial={{ opacity: 0 }} animate={{ opacity: phase === "kommen" || go ? 0 : 0.6 }} transition={{ delay: 0.6 }}>
          {t("Getting your dashboard ready …")}
        </motion.p>
      </div>
    </motion.div>
  );
}

// Preserve the existing module API for consumers.
export { Handover as Uebergabe };

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { LukasAvatar } from "@/components/lukas-avatar";
import type { Expression } from "@/lib/expression";
import { useSprache } from "@/lib/i18n";

/*
 * Die Uebergabe nach dem Einrichtungsassistenten.
 *
 * Lukas kommt nach vorn und wird gross, waehrend dahinter das Dashboard schon
 * laedt (es wird gleichzeitig gerendert, nur verdeckt). Drei kurze Bilder:
 *   1. Wellen — er "wacht auf" (Ringe laufen von ihm weg)
 *   2. Funken — Lichtpunkte ziehen in einer Spirale zu ihm hin
 *   3. Ein Satz, Wort fuer Wort: "Ich hab das Gefühl, wir werden eine
 *      produktive Zeit miteinander haben." Am Ende zwinkert er.
 * Dann fliegt sein Kopf an seinen Platz im Dashboard ([data-lukas-landeplatz]):
 * der Platz wird gemessen, Lukas gleitet und schrumpft genau dorthin, waehrend
 * die Flaeche hinter ihm ausblendet und das Dashboard erscheint. Der Kopf im
 * Dashboard bleibt bis zur Landung unsichtbar (html[data-lukas-ankunft]) und
 * uebernimmt dann nahtlos. Gibt es keinen sichtbaren Platz (schmaler
 * Bildschirm, Dashboard noch nicht da), schrumpft er wie bisher und blendet aus.
 * Klick, Enter oder Esc ueberspringen. Mit reduzierter Bewegung: nur der Satz,
 * dann Ueberblendung.
 */
const FLUG_MS = 1150;

type Flug = { x: number; y: number; scale: number } | null;

/** Wo landet Lukas? Mittelpunkt und Breite des Kopfes im Dashboard, relativ zum Kopf hier. */
function landeplatz(von: HTMLElement | null): Flug {
  const ziel = document.querySelector<HTMLElement>("[data-lukas-landeplatz] .lukas-avatar, [data-lukas-landeplatz]");
  if (!von || !ziel) return null;
  // Mitte von der ruhenden Huelle (das Schweben des Kopfes faellt beim Abflug weg), Groesse vom Kopf.
  const huelle = (von.parentElement ?? von).getBoundingClientRect();
  const kopf = von.getBoundingClientRect();
  const a = { left: huelle.left + huelle.width / 2 - kopf.width / 2, top: huelle.top + huelle.height / 2 - kopf.height / 2, width: kopf.width, height: kopf.height };
  const b = ziel.getBoundingClientRect();
  if (b.width < 8 || b.bottom < 0 || b.top > window.innerHeight || b.right < 0 || b.left > window.innerWidth) return null;
  return {
    x: b.left + b.width / 2 - (a.left + a.width / 2),
    y: b.top + b.height / 2 - (a.top + a.height / 2),
    scale: b.width / a.width,
  };
}
type Phase = "kommen" | "wellen" | "funken" | "satz" | "gehen";

const FUNKEN = 16;

export function Uebergabe({ vorname, onEnde }: { vorname?: string; onEnde: () => void }) {
  const { t } = useSprache();
  const ruhig = useReducedMotion();
  const [phase, setPhase] = useState<Phase>(ruhig ? "satz" : "kommen");
  const [ausdruck, setAusdruck] = useState<Expression>("happy");
  const kopf = useRef<HTMLDivElement>(null);
  const [flug, setFlug] = useState<Flug>(null);

  // Bis zur Landung bleibt der Kopf im Dashboard verborgen — es soll nur EINEN Lukas geben.
  useEffect(() => {
    document.documentElement.setAttribute("data-lukas-ankunft", "unterwegs");
    return () => document.documentElement.removeAttribute("data-lukas-ankunft");
  }, []);

  const satz = vorname
    ? t("Ich hab das Gefühl, wir werden eine produktive Zeit miteinander haben, {name}.", { name: vorname })
    : t("Ich hab das Gefühl, wir werden eine produktive Zeit miteinander haben.");
  const woerter = useMemo(() => satz.split(" "), [satz]);

  useEffect(() => {
    const plan: Array<[Phase | "zwinkern", number]> = ruhig
      ? [["gehen", 2600]]
      : [["wellen", 900], ["funken", 1700], ["satz", 2500], ["zwinkern", 2500 + woerter.length * 110 + 500], ["gehen", 2500 + woerter.length * 110 + 1700]];
    const uhren = plan.map(([p, ms]) => setTimeout(() => (p === "zwinkern" ? setAusdruck("wink") : setPhase(p)), ms));
    return () => uhren.forEach(clearTimeout);
  }, [ruhig, woerter.length]);

  useEffect(() => {
    if (phase !== "gehen") return;
    const ziel = ruhig ? null : landeplatz(kopf.current);
    setFlug(ziel);
    setAusdruck("happy");
    const uhren: number[] = [];
    if (ziel) {
      // Kurz vor dem Aufsetzen den echten Kopf einblenden, dann die Huelle entfernen.
      uhren.push(window.setTimeout(() => document.documentElement.setAttribute("data-lukas-ankunft", "gelandet"), FLUG_MS - 120));
      uhren.push(window.setTimeout(onEnde, FLUG_MS + 140));
    } else {
      uhren.push(window.setTimeout(onEnde, ruhig ? 400 : 900));
    }
    return () => uhren.forEach(clearTimeout);
  }, [phase, onEnde, ruhig]);

  useEffect(() => {
    const taste = (e: KeyboardEvent) => { if (["Escape", "Enter", " "].includes(e.key)) setPhase("gehen"); };
    window.addEventListener("keydown", taste);
    return () => window.removeEventListener("keydown", taste);
  }, []);

  const gehen = phase === "gehen";
  const funken = useMemo(() => Array.from({ length: FUNKEN }, (_, i) => {
    const winkel = (i / FUNKEN) * Math.PI * 2;
    const abstand = 38 + (i % 4) * 9; // vmin
    return { x: Math.cos(winkel) * abstand, y: Math.sin(winkel) * abstand, verz: (i % 5) * 0.06, groesse: 5 + (i % 3) * 3 };
  }), []);

  return (
    <motion.div className={`uebergabe${gehen ? " uebergabe--geht" : ""}`} role="dialog" aria-label={t("Willkommen")} aria-live="polite"
      initial={{ opacity: 1 }}
      // Mit Landeplatz bleibt die Huelle stehen (nur ihr Grund blendet aus), sonst blendet alles aus.
      animate={gehen && !flug ? { opacity: 0 } : { opacity: 1 }}
      transition={{ duration: ruhig ? 0.4 : 0.8, ease: [0.4, 0, 0.2, 1] }}
      onClick={() => setPhase("gehen")}>
      <motion.div className="uebergabe-grund" aria-hidden="true"
        animate={{ opacity: gehen ? 0 : 1 }} transition={{ duration: 0.75, ease: [0.4, 0, 0.2, 1] }}>
        <div className="uebergabe-licht"><span /><span /></div>
      </motion.div>

      <div className="uebergabe-mitte">
        <div className="uebergabe-buehne">
          {/* 1. Wellen */}
          <AnimatePresence>
            {(phase === "wellen" || phase === "funken" || phase === "satz") && !ruhig && [0, 1, 2].map((i) => (
              <motion.span key={`w${i}`} className="uebergabe-welle" aria-hidden="true"
                initial={{ scale: 0.55, opacity: 0.55 }} animate={{ scale: 2.4, opacity: 0 }}
                transition={{ duration: 2.4, delay: i * 0.45, repeat: phase === "satz" ? 0 : Infinity, ease: [0.2, 0.6, 0.3, 1] }} />
            ))}
          </AnimatePresence>

          {/* 2. Funken: ziehen in einer Spirale zu ihm */}
          {phase !== "kommen" && phase !== "wellen" && !ruhig && funken.map((f, i) => (
            <motion.span key={`f${i}`} className="uebergabe-funke" aria-hidden="true" style={{ width: f.groesse, height: f.groesse }}
              initial={{ x: `${f.x}vmin`, y: `${f.y}vmin`, opacity: 0, scale: 0.4 }}
              animate={{ x: [`${f.x}vmin`, `${f.y * 0.5}vmin`, "0vmin"], y: [`${f.y}vmin`, `${-f.x * 0.5}vmin`, "-9vmin"], opacity: [0, 1, 0], scale: [0.4, 1.2, 0.2] }}
              transition={{ duration: 1.5, delay: f.verz, ease: [0.5, 0, 0.3, 1] }} />
          ))}

          <motion.div className="uebergabe-lukas"
            initial={ruhig ? { opacity: 0 } : { scale: 0.32, y: "18vh", opacity: 0 }}
            animate={
              gehen && flug ? { x: flug.x, y: flug.y, scale: flug.scale, opacity: 1 }
                : gehen ? { scale: ruhig ? 1 : 0.5, y: ruhig ? 0 : "-8vh", opacity: 0 }
                : { scale: 1, y: 0, opacity: 1 }
            }
            transition={
              gehen && flug ? { duration: FLUG_MS / 1000, ease: [0.65, 0, 0.25, 1] }
                : gehen ? { duration: 0.8, ease: [0.4, 0, 0.2, 1] }
                : { type: "spring", stiffness: 120, damping: 16, mass: 1.1 }
            }>
            <motion.div ref={kopf} className="uebergabe-kopf"
              animate={!ruhig && phase !== "kommen" && !gehen ? { y: [0, -10, 0] } : { y: 0 }}
              transition={gehen ? { duration: 0.35 } : { duration: 3.2, repeat: Infinity, ease: "easeInOut" }}>
              {/* Grinsen statt Sprechmund: der runde Sprechmund wirkte wie Erschrecken. */}
              <LukasAvatar mood="idle" expression={ausdruck} className={`uebergabe-avatar${flug ? " uebergabe-avatar--fliegt" : ""}`} />
            </motion.div>
          </motion.div>
        </div>

        {/* 3. Der Satz */}
        <motion.p className="uebergabe-satz" animate={{ opacity: gehen ? 0 : 1, y: gehen ? 10 : 0 }} transition={{ duration: 0.35 }}>
          {(phase === "satz" || gehen) && woerter.map((w, i) => (
            <motion.span key={`${w}-${i}`} initial={{ opacity: 0, y: 14, filter: "blur(8px)" }} animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
              transition={{ delay: ruhig ? 0 : i * 0.11, duration: 0.5, ease: [0.2, 0.8, 0.2, 1] }}>
              {w}{" "}
            </motion.span>
          ))}
        </motion.p>
        <motion.p className="uebergabe-laedt" initial={{ opacity: 0 }} animate={{ opacity: phase === "kommen" || gehen ? 0 : 0.6 }} transition={{ delay: 0.6 }}>
          {t("Dein Dashboard wird vorbereitet …")}
        </motion.p>
      </div>
    </motion.div>
  );
}

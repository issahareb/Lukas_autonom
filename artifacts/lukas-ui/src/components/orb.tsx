// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useT } from "@/lib/i18n";
import { useEffect, useRef, type MutableRefObject } from "react";
import orbGif from "@/assets/orb.gif";

/*
 * Lukas' face. Four states, and everyone says something different: rest — there, but nothing goes.
 * Slow breathing. think — he's working on an answer. Even circling. Listen — the microphone is open.
 * The orb follows YOUR voice. speaks — he answers. The Orb follows HIS voice. WHY THE BEGG DOES NOT
 * RUN through REACT. It changes sixty times a second. As a state, that would be sixty renders —
 * instead, it screws into its own rAF loop right on the DOM node. React decides which state applies;
 * the loop decides how strong.WHY CSS variables AND NOT style.transform. Size, lights and saturation
 * depend on the same value but are used by different rules. Putting a variable at the root node is a
 * write instead of four — and the transitions remain in the CSS file where they belong.
 */

export type OrbZustand = "ruhe" | "denkt" | "hoert" | "spricht";

export function Orb({
  zustand,
  pegel,
  groesse = "mittel",
}: {
  zustand: OrbZustand;
  /** Continuously measured volume level 0 . . , see use-audio level. */
  pegel?: MutableRefObject<number>;
  groesse?: "klein" | "mittel" | "gross";
}) {
  const t = useT();
  const wurzel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = wurzel.current;
    if (!el) return;

    // In the state of rest and in thinking there is no voice to follow - then a calm movement of its
    // own takes place.
    const folgtStimme = zustand === "hoert" || zustand === "spricht";
    let handle = 0;
    let geglättet = 0;

    const tick = () => {
      const roh = folgtStimme ? (pegel?.current ?? 0) : 0;
      /*
       * The raw level is fidgety; without this smoothing, the orb seems nervous instead of alive.
       * Fast up (0.35) and slow down (0.12) — what a rash feels like: instantly there, sounds.
       */
      const faktor = roh > geglättet ? 0.35 : 0.12;
      geglättet += (roh - geglättet) * faktor;
      el.style.setProperty("--pegel", geglättet.toFixed(3));
      handle = requestAnimationFrame(tick);
    };
    handle = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(handle);
  }, [zustand, pegel]);

  return (
    <div
      ref={wurzel}
      className={`orb orb--${groesse} orb--${zustand}`}
      data-testid={`orb-${zustand}`}
      role="img"
      aria-label={
        {
          ruhe: t("Lukas is waiting"),
          denkt: t("Lukas is thinking"),
          hoert: t("Lukas is listening"),
          spricht: t("Lukas is speaking"),
        }[zustand]
      }
    >
      {/*
       * Der Schein liegt UNTER dem Bild und ist eine eigene Ebene: er darf
       * über den Rand hinauswachsen, ohne das Bild selbst zu verzerren.
       */}
      <div className="orb__schein" aria-hidden="true" />
      <img className="orb__bild" src={orbGif} alt="" aria-hidden="true" draggable={false} />
    </div>
  );
}

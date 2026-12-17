// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { forwardRef, type ReactNode } from "react";
import { AnimatePresence, motion, type HTMLMotionProps } from "framer-motion";
import { Check, Loader2 } from "lucide-react";

/*
 * Ein Knopf, der seine Form wechselt statt zu springen.
 *
 * Breite und Inhalt gleiten (layout + Ueberblendung): "Weiter" wird zu
 * "Prüfe …" mit Kreisel und dann zu einem grünen Haken, ohne dass der Knopf
 * zuckt oder die Zeile darunter hüpft. Mit layoutId kann derselbe Knopf über
 * Schritte hinweg wandern (Einrichtungsassistent).
 */
export type KnopfZustand = "bereit" | "laedt" | "ok";

type Props = Omit<HTMLMotionProps<"button">, "children"> & {
  zustand?: KnopfZustand;
  /** Inhalt im Zustand "bereit" (Text, optional mit Symbol). */
  children: ReactNode;
  laedtText?: ReactNode;
  okText?: ReactNode;
  variante?: "haupt" | "leise" | "umriss";
  gross?: boolean;
  /** Schluessel fuer die Ueberblendung des Inhalts (z. B. der Text selbst). */
  inhaltKey?: string;
  /**
   * Stabiler Name fuer Screenreader. Waehrend der Ueberblendung stehen kurz
   * alter und neuer Text im Knopf — vorgelesen wird nur der aktuelle.
   */
  label?: string;
};

const FEDER = { type: "spring", stiffness: 420, damping: 36, mass: 0.8 } as const;

export const MorphKnopf = forwardRef<HTMLButtonElement, Props>(function MorphKnopf(
  { zustand = "bereit", children, laedtText, okText, variante = "haupt", gross, inhaltKey, label, className = "", disabled, ...rest }, ref,
) {
  const key = zustand === "bereit" ? `b-${inhaltKey ?? ""}` : zustand;
  return (
    <motion.button
      ref={ref}
      layout
      transition={FEDER}
      className={`morph-knopf morph-knopf--${variante} ${gross ? "morph-knopf--gross" : ""} ${zustand === "ok" ? "is-ok" : ""} ${className}`}
      disabled={disabled || zustand === "laedt"}
      aria-busy={zustand === "laedt" || undefined}
      aria-label={label}
      whileTap={disabled ? undefined : { scale: 0.97 }}
      {...rest}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={key}
          className="morph-knopf-inhalt"
          initial={{ opacity: 0, y: 8, filter: "blur(4px)" }}
          animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
          exit={{ opacity: 0, y: -8, filter: "blur(4px)" }}
          transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}
        >
          {zustand === "laedt" ? <><Loader2 size={16} className="animate-spin" aria-hidden="true" />{laedtText}</>
            : zustand === "ok" ? <><Check size={16} strokeWidth={3} aria-hidden="true" />{okText}</>
            : children}
        </motion.span>
      </AnimatePresence>
    </motion.button>
  );
});

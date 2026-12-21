// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { forwardRef, type ReactNode } from "react";
import { AnimatePresence, motion, type HTMLMotionProps } from "framer-motion";
import { Check, Loader2 } from "lucide-react";

/*
 * A button that changes shape instead of jumping. Glide width and content (layout + fade):
 * "Continue" becomes "checks ..." with gyroscope and then a green hook without the button twitching
 * or the line bouncing underneath. With layoutId, the same button can wander over steps (Facilities
 * Assistant).
 */
export type ButtonState = "bereit" | "laedt" | "ok";

type Props = Omit<HTMLMotionProps<"button">, "children"> & {
  zustand?: ButtonState;
  /** Content in the "ready" state (text, optionally with symbol). */
  children: ReactNode;
  laedtText?: ReactNode;
  okText?: ReactNode;
  variante?: "haupt" | "leise" | "umriss";
  gross?: boolean;
  /** Key for fading the content (e.g. the text itself). */
  inhaltKey?: string;
  /**
   * Stable name for screen reader. During the fade, old and new text are briefly in the button —
   * only the current one is read out.
   */
  label?: string;
};

const SPRING = { type: "spring", stiffness: 420, damping: 36, mass: 0.8 } as const;

export const MorphButton = forwardRef<HTMLButtonElement, Props>(function MorphButton(
  { zustand: state = "bereit", children, laedtText: loadingText, okText, variante: variant = "haupt", gross, inhaltKey: contentKey, label, className = "", disabled, ...rest }, ref,
) {
  const key = state === "bereit" ? `b-${contentKey ?? ""}` : state;
  return (
    <motion.button
      ref={ref}
      layout
      transition={SPRING}
      className={`morph-knopf morph-knopf--${variant} ${gross ? "morph-knopf--gross" : ""} ${state === "ok" ? "is-ok" : ""} ${className}`}
      disabled={disabled || state === "laedt"}
      aria-busy={state === "laedt" || undefined}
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
          {state === "laedt" ? <><Loader2 size={16} className="animate-spin" aria-hidden="true" />{loadingText}</>
            : state === "ok" ? <><Check size={16} strokeWidth={3} aria-hidden="true" />{okText}</>
            : children}
        </motion.span>
      </AnimatePresence>
    </motion.button>
  );
});

// Preserve the existing module API for consumers.
export type { ButtonState as KnopfZustand };

export { MorphButton as MorphKnopf };

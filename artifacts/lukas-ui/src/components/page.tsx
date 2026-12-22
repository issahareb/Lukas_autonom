// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useT } from "@/lib/i18n";
import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

import type { Expression } from "@/lib/expression";
import { LukasAvatar } from "./lukas-avatar";
import { PageHeader } from "./page-header";

export function Page({
  icon: Icon,
  titel: titleValue,
  unterzeile: subHeading,
  aktionen: actionsValue,
  unterKopf: underHeader,
  breit: wide = false,
  children,
}: {
  icon?: LucideIcon;
  titel: string;
  unterzeile?: ReactNode;
  aktionen?: ReactNode;
  unterKopf?: ReactNode;
  breit?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={`workspace-page ${wide ? "workspace-page--wide" : ""}`}>
      <PageHeader icon={Icon} title={titleValue} subtitle={subHeading} actions={actionsValue} />
      {underHeader && <div className="workspace-toolbar">{underHeader}</div>}
      <div className="workspace-content">{children}</div>
    </div>
  );
}

/**
 * One card. The same card-soft rise that the tiles on the front page use — so that a list of entries
 * looks like there and not like rows of tables. `delay' staggers the emergence; without it, twenty
 * cards appear at once, and the animation looks like a twitch.
 */
export function Card({
  verzoegerung: delays = 0,
  className = "",
  children,
}: {
  verzoegerung?: number;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      style={delays ? { animationDelay: `${delays}ms` } : undefined}
      className={`card-soft rise rounded-3xl p-5 ${className}`}
    >
      {children}
    </div>
  );
}

/**
 * Staggering for lists: do not delay after the eighth entry, otherwise the thirtyth entry will wait
 * two seconds for its appearance — and if you scroll down quickly, you will see a blank page.
 */
export const stagger = (i: number) => Math.min(i, 8) * 45;

type Ton = "neutral" | "gut" | "warnung" | "schlecht" | "info" | "akzent";

const TON: Record<Ton, string> = {
  neutral: "bg-muted text-muted-foreground",
  gut: "bg-[var(--ok-soft)] text-[color:var(--ok)]",
  warnung: "bg-[var(--warn-soft)] text-[color:var(--warn)]",
  schlecht: "bg-[var(--bad-soft)] text-[color:var(--bad)]",
  info: "bg-[var(--info-soft)] text-[color:var(--info)]",
  akzent: "bg-[var(--hd-lime-soft)] text-foreground",
};

/**
 * A pill label. Without frames: the 1px stroke around each small label was a big part of the
 * terminal impression.
 */
export function Chip({
  ton = "neutral",
  className = "",
  children,
}: {
  ton?: Ton;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-[4px] text-[12px] font-semibold leading-none ${TON[ton]} ${className}`}
    >
      {children}
    </span>
  );
}

/** Nothing there. Lukas says why, and what happens next. */
export function EmptyState({
  titel: titleValue,
  hinweis: hint,
  miene: expression = "curious",
}: {
  miene?: Expression;
  /** Kept for callers. Lukas himself is the picture now. */
  icon?: LucideIcon;
  titel: string;
  hinweis?: string;
}) {
  return (
    <div className="workspace-empty rise flex flex-col items-center text-center">
      <LukasAvatar close expression={expression} />
      <p className="mt-3 text-lg font-semibold tracking-tight">{titleValue}</p>
      {hint && (
        <p className="mt-1.5 max-w-md text-[15px] leading-relaxed text-pretty text-muted-foreground">{hint}</p>
      )}
    </div>
  );
}

/** Consciously restrained — it's not an event. */
export function Loading({ was: label }: { was?: string }) {
  const t = useT();
  const was = label ?? t("Loading…");
  return <div className="laedt-skelett" role="status" aria-label={was}>
    {[0, 1, 2].map((i) => <span key={i} style={{ animationDelay: `${i * 120}ms` }} />)}
    <span className="sr-only">{was}</span>
  </div>;
}

/**
 * A page that just stays empty when it's bugged looks like a page with no data — and you search in
 * the wrong place.
 */
export function Error({ text }: { text: string }) {
  return (
    <div role="alert" className="rise rounded-2xl bg-[var(--bad-soft)] px-4 py-3 text-sm text-[color:var(--bad)]">{text}</div>
  );
}

// Preserve the existing module API for consumers.
export { Page as Seite };
export { Card as Karte };
export { stagger as staffel };
export { Loading as Laedt };
export { Error as Fehler };

export { EmptyState as Leer };

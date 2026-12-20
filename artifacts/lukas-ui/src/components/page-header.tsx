// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useT } from "@/lib/i18n";
import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { Link, useLocation } from "wouter";
import { bereichFuer, seiteFuer, seitenImBereich } from "@/lib/navigation";
import { useWartet } from "@/hooks/use-pending";

/*
 * The sidehead. Compact, sticks up as you scroll, and gets narrower. Symbol, title, and
 * light-emitting pill on the switch are fixed view-transition names: when you change sides, they
 * slide to their new place instead of disappearing and reappearing.
 */
export function PageHeader({ icon: Icon, title, subtitle, actions, children }: {
  icon?: LucideIcon; title: string; subtitle?: ReactNode; actions?: ReactNode; children?: ReactNode;
}) {
  const t = useT();
  const [location] = useLocation();
  const seite = seiteFuer(location);
  const bereich = bereichFuer(location);
  const geschwister = seite ? seitenImBereich(seite.bereich) : [];
  const wartet = useWartet();
  const zaehler: Record<string, number> = {
    "/approvals": wartet?.gesamt.freigaben ?? 0,
    "/meldungen": wartet?.gesamt.meldungen ?? 0,
  };
  return <header className="seitenkopf">
    <div className="seitenkopf-zeile">
      <div className="seitenkopf-titel">
        {Icon && <span className="seitenkopf-symbol"><Icon size={20} aria-hidden="true" /></span>}
        <div className="min-w-0">
          {bereich && t(bereich.label) !== title && <p className="seitenkopf-bereich">{t(bereich.label)}</p>}
          <h1>{title}</h1>
        </div>
      </div>
      {actions && <div className="seitenkopf-aktionen">{actions}</div>}
    </div>
    {subtitle && <p className="seitenkopf-unterzeile">{subtitle}</p>}
    {geschwister.length > 1 && <nav className="segmente segmente--bereich" aria-label={t("{v1} views", { v1: bereich ? t(bereich.label) : t("Section") })}>
      {geschwister.map(n => {
        const aktiv = location === n.href;
        return <Link key={n.href} href={n.href} aria-current={aktiv ? "page" : undefined}>
          {aktiv && <span className="segmente-pille" aria-hidden="true" />}
          <n.icon size={15} aria-hidden="true" />
          <span>{t("kurz" in n ? n.kurz : n.label)}</span>
          {zaehler[n.href] > 0 && <span className="segmente-zahl">{zaehler[n.href]}</span>}
        </Link>;
      })}
    </nav>}
    {children && <div className="seitenkopf-extra">{children}</div>}
  </header>;
}

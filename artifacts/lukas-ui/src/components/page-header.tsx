// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useT } from "@/lib/i18n";
import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { Link, useLocation } from "wouter";
import { bereichFuer as areaFor, seiteFuer as pageFor, seitenImBereich as pagesInArea } from "@/lib/navigation";
import { useWartet as usePending } from "@/hooks/use-pending";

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
  const page = pageFor(location);
  const area = areaFor(location);
  const siblings = page ? pagesInArea(page.bereich) : [];
  const pending = usePending();
  const counter: Record<string, number> = {
    "/approvals": pending?.gesamt.freigaben ?? 0,
    "/meldungen": pending?.gesamt.meldungen ?? 0,
  };
  return <header className="seitenkopf">
    <div className="seitenkopf-zeile">
      <div className="seitenkopf-titel">
        {Icon && <span className="seitenkopf-symbol"><Icon size={20} aria-hidden="true" /></span>}
        <div className="min-w-0">
          {area && t(area.label) !== title && <p className="seitenkopf-bereich">{t(area.label)}</p>}
          <h1>{title}</h1>
        </div>
      </div>
      {actions && <div className="seitenkopf-aktionen">{actions}</div>}
    </div>
    {subtitle && <p className="seitenkopf-unterzeile">{subtitle}</p>}
    {siblings.length > 1 && <nav className="segmente segmente--bereich" aria-label={t("{v1} views", { v1: area ? t(area.label) : t("Section") })}>
      {siblings.map(n => {
        const active = location === n.href;
        return <Link key={n.href} href={n.href} aria-current={active ? "page" : undefined}>
          {active && <span className="segmente-pille" aria-hidden="true" />}
          <n.icon size={15} aria-hidden="true" />
          <span>{t("kurz" in n ? n.kurz : n.label)}</span>
          {counter[n.href] > 0 && <span className="segmente-zahl">{counter[n.href]}</span>}
        </Link>;
      })}
    </nav>}
    {children && <div className="seitenkopf-extra">{children}</div>}
  </header>;
}

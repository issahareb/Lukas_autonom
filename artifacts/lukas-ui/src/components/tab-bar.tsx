// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import "./tab-bar.css";
import { useState } from "react";
import { LayoutGrid } from "lucide-react";
import { Link } from "wouter";
import { useT } from "@/lib/i18n";
import { areas, mobileNavigation, placeInBar, type AreaId } from "@/lib/navigation";

/** The current place is a filled symbol. The house needs its own shape, the others are simply filled in. */
function TabIcon({ id, current }: { id: AreaId; current: boolean }) {
  const Icon = areas.find(area => area.id === id)!.icon;
  if (current && id === "start") return <svg className="lucide" width="24" height="24" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
    <path d="M21 10v9a2 2 0 0 1-2 2h-3a1 1 0 0 1-1-1v-3.5a3 3 0 0 0-6 0V20a1 1 0 0 1-1 1H5a2 2 0 0 1-2-2v-9a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10z" />
  </svg>;
  return <Icon size={24} aria-hidden="true" />;
}

/**
 * The bar at the lower edge of a phone. It floats above the page on every route, the chat included;
 * only an open keyboard hides it. A drop of ice-blue glass flows to the place that is open.
 * Home leads to the open conversation, and from there to the start page.
 */
export function TabBar({ current, home, pending, onTools }: { current: AreaId | undefined; home: string; pending: number; onTools: () => void }) {
  const t = useT();
  const index = placeInBar(current);
  // The edge in front leaves first and the other one follows, so the drop stretches on its way.
  const [flow, setFlow] = useState({ index, forward: true });
  // On a page without a place the drop fades out where it was.
  if (index >= 0 && flow.index !== index) setFlow({ index, forward: index > flow.index });
  return <nav className="app-tabbar" aria-label={t("Quick navigation")}>
    <div className="app-tabbar-glas">
      <i className="app-tabbar-pille" data-vor={flow.forward} hidden={index < 0} style={{ "--i": flow.index } as React.CSSProperties} aria-hidden="true" />
      {mobileNavigation.map((id, i) => {
        const area = areas.find(x => x.id === id)!;
        return <Link key={id} href={id === "start" ? home : area.start} aria-current={i === index ? "page" : undefined}>
          <TabIcon id={id} current={i === index} />
          <span className="sr-only">{id === "start" ? t("Home") : t(area.label)}</span>
        </Link>;
      })}
      <button type="button" onClick={onTools} aria-haspopup="dialog" className={index === mobileNavigation.length ? "is-current" : undefined}>
        <LayoutGrid size={24} aria-hidden="true" />
        {pending > 0 && <em aria-hidden="true">{pending}</em>}
        <span className="sr-only">{t("Tools")}{pending > 0 && ", " + t("{v1} pending", { v1: pending })}</span>
      </button>
    </div>
  </nav>;
}

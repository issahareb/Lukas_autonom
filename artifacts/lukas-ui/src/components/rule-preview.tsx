// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from "react";
import { useT } from "@/lib/i18n";
import { euroCents, matchesPreview, type Criteria } from "@/lib/rule-preview";

type PreviewRow = Parameters<typeof matchesPreview>[0] & { id: number };

export function RulePreview({ pending }: {pending: PreviewRow[]}) {
  const t = useT();
  const [rule, setRule] = useState<Criteria>({ domain: "", merchant: "", account: "", limit: "50" });
  const matches = pending.filter(row => matchesPreview(row, rule));
  const field = (key: keyof Criteria, label: string, example: string) => (
    <label className="grid gap-1 min-w-0">
      <span>{label}</span>
      <input className="rounded-lg border bg-background p-2 min-w-0" autoComplete="off" spellCheck={false}
        maxLength={253} inputMode={key === "limit" ? "decimal" : "text"} placeholder={example}
        value={rule[key]} onChange={event => setRule({...rule, [key]:event.target.value})} />
    </label>
  );
  return <details className="approval-details">
    <summary>{t("Preview approval rules")}</summary>
    <div className="grid gap-3 py-3 text-sm">
      <p>{t("Test pending requests here. No rule is saved and every action still requires approval.")}</p>
      <p>{t("Match a single internal email recipient or a EUR order with the specified merchant, account and total limit.")}</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {field("domain",t("Exact email domain"),"example.org")}
        {field("merchant",t("Merchant ID"),"shop-01")}
        {field("account",t("Merchant account ID"),"office-01")}
        {field("limit",t("Maximum order total in EUR"),"50.00")}
      </div>
      {euroCents(rule.limit) === null && <span role="alert">{t("Enter a positive amount with up to two decimal places.")}</span>}
      <output aria-live="polite" className="break-words">
        {t("Matching requests") + " · " + matches.length + " / " + pending.length}
        {matches.length > 0 && <span className="block">{matches.map(row => <a key={row.id} href={`#review-${row.id}`} className="mr-3 underline">#{row.id}</a>)}</span>}
      </output>
    </div>
  </details>;
}

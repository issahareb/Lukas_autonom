// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import {
  readSourceCard,
  type CitationKind,
  type QuoteMatch,
} from "@workspace/lukas-core/agent/source-card";
import { useLanguage } from "@/lib/i18n";
import type { ToolStep } from "./tool-steps";

const kindLabel: Record<CitationKind, string> = {
  page: "Page text read",
  listing: "Search result only",
  data: "Structured data only",
  unread: "No matching read this turn",
};
const quoteLabel: Record<Exclude<QuoteMatch, "none">, string> = {
  found: "Quote found in excerpt",
  missing: "Quote absent from excerpt",
  unverified: "Quote unchecked",
};

export function SourceReview({ steps }: { steps: readonly ToolStep[] }) {
  const { t } = useLanguage();
  const report = readSourceCard(steps);
  if (!report) return null;
  const { links, repeatedHost, repeatedQuote, truncated } = report;
  const read = links.filter((link) => link.kind === "page").length;
  const missing = links.some((link) => link.quote === "missing");
  return (
    <details className="mt-3 rounded-2xl border border-border bg-muted/40 px-3 py-2 text-sm leading-5">
      <summary className="cursor-pointer rounded focus-visible:outline-2">
        <span className="font-medium">{t("Source check")}</span>
        <span className="mt-0.5 block">
          {links.length
            ? t("Page text read for {read} of {total} links", {
                read,
                total: links.length,
              })
            : t("No checkable links in the answer")}
        </span>
        {missing && (
          <strong className="mt-1 block font-medium text-destructive">
            {t("At least one quote is absent from the text read.")}
          </strong>
        )}
        {truncated && (
          <span className="mt-1 block">
            {t("Partial check. Some links or excerpts could not be included.")}
          </span>
        )}
      </summary>
      <p className="mt-2 text-muted-foreground">
        {t(
          "Listed in answer order. Text matches do not establish that a claim is true.",
        )}
      </p>
      {links.length > 0 && (
        <ol className="mt-2 list-decimal space-y-2 pl-5">
          {links.map(({ host, kind, quote }, i) => (
            <li key={i}>
              <bdi dir="ltr" className="font-medium [overflow-wrap:anywhere]">
                {host}
              </bdi>
              <span className="block">{t(kindLabel[kind])}</span>
              {quote !== "none" && (
                <span
                  className={
                    quote === "missing"
                      ? "block font-medium text-destructive"
                      : "block text-muted-foreground"
                  }
                >
                  {t(quoteLabel[quote])}
                </span>
              )}
            </li>
          ))}
        </ol>
      )}
      {repeatedHost && (
        <p className="mt-2">{t("Multiple links use the same host.")}</p>
      )}
      {repeatedQuote && (
        <p className="mt-2">
          {t("Several pages contain the same quote. They may share a source.")}
        </p>
      )}
    </details>
  );
}

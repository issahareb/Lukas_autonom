// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { GoalPlan } from "@workspace/api-client-react";
import type { useT } from "@/lib/i18n";

type T = ReturnType<typeof useT>;
/** Monday is 1, as the server counts. 1 January 2024 was a Monday. */
export const dayName = (day: number, locale: string, style: "long" | "short" = "long") =>
  new Date(Date.UTC(2024, 0, day)).toLocaleDateString(locale, { weekday: style, timeZone: "UTC" });

export function intervalWords(minutes: number, t: T) {
  if (minutes === 60) return t("Hourly");
  if (minutes === 1440) return t("Daily");
  if (minutes % 1440 === 0) return t("Every {v1} days", { v1: minutes / 1440 });
  return minutes % 60 === 0 ? t("Every {v1} hours", { v1: minutes / 60 }) : t("Every {v1} minutes", { v1: minutes });
}

/** "Monday at 09:00" in the language of the page. The server's own words are German. */
export function planWords(plan: GoalPlan, t: T, locale: string) {
  if (plan.art === "intervall") return intervalWords(plan.minuten ?? 0, t);
  const time = plan.zeit ?? "";
  if (plan.art === "taeglich") return t("Daily at {v1}", { v1: time });
  if (plan.art === "werktags") return t("On weekdays at {v1}", { v1: time });
  return t("Every {v1} at {v2}", { v1: (plan.tage ?? []).map(day => dayName(day, locale)).join(", "), v2: time });
}

/** What the server said about a request that did not work, otherwise the words of the page. */
export function reasonOf(error: unknown, otherwise: string) {
  const said = (error as { data?: { error?: unknown } } | null)?.data?.error;
  return typeof said === "string" && said ? said : otherwise;
}

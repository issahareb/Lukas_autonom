// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { currentLocale, t } from "@/lib/i18n";

export function chatTime(iso: string) {
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  const time = d.toLocaleTimeString(currentLocale(), { hour: "2-digit", minute: "2-digit" });
  return sameDay ? time : `${d.toLocaleDateString(currentLocale(), { day: "2-digit", month: "2-digit" })} ${time}`;
}

function daysAgo(iso: string) {
  const day = new Date(iso).setHours(0, 0, 0, 0);
  return Math.round((new Date().setHours(0, 0, 0, 0) - day) / 86400000);
}

export function relativeDay(iso: string) {
  const days = daysAgo(iso);
  if (days === 0) return t("Today");
  if (days === 1) return t("Yesterday");
  if (days < 7) return t("{v1} days ago", { v1: days });
  return new Date(iso).toLocaleDateString(currentLocale(), { day: "2-digit", month: "2-digit", year: "2-digit" });
}

/** Four headings are enough to find a conversation again. */
export function chatPeriod(iso: string) {
  const days = daysAgo(iso);
  return days <= 0 ? t("Today") : days === 1 ? t("Yesterday") : days < 8 ? t("Last 7 days") : t("Earlier");
}

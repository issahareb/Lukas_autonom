// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * What stands out in the numbers of a website, in plain words. Counted here and not guessed by a
 * model. Every rule needs enough visits behind it: two people who leave are not a trend.
 */
type Row = Record<string, unknown>;
type Summary = { sessions: unknown; views: unknown; seconds: unknown; depth: unknown };
export type WebsiteNumbers = { days: number; summary: Summary; before?: Summary | null; pages: Row[]; forms: Row[]; exits: Row[]; devices: Row[]; referrers: Row[] };
export type Finding = { kind: "problem" | "good" | "info"; text: string; hint?: string };
type T = (key: string, values?: Record<string, string | number>) => string;

export const ENOUGH_VISITS = 20;
const n = (value: unknown) => Number(value) || 0;
const sum = (rows: Row[], key: string) => rows.reduce((all, row) => all + n(row[key]), 0);
const percent = (part: number, all: number) => Math.round(part / all * 100);

/** Null means: not enough visits yet to say anything. */
export function websiteFindings(data: WebsiteNumbers, t: T): Finding[] | null {
  const visits = n(data.summary.sessions);
  if (visits < ENOUGH_VISITS) return null;
  const found: Finding[] = [];

  for (const form of data.forms) {
    const starts = n(form.starts), abandoned = n(form.abandoned), errors = n(form.errors);
    const name = String(form.target), page = String(form.path);
    if (starts >= 5 && abandoned / starts >= .5) {
      const fields = (Array.isArray(form.fields) ? form.fields : []).filter((field): field is string => typeof field === "string" && field !== "");
      const often = [...new Set(fields)].map(field => [field, fields.filter(other => other === field).length] as const).sort((a, b) => b[1] - a[1])[0];
      found.push({
        kind: "problem",
        text: t("{v1} of {v2} started inquiries in the form “{v3}” on {v4} were not sent.", { v1: abandoned, v2: starts, v3: name, v4: page }),
        hint: often && often[1] >= 2 ? t("Most of them stopped at the field “{v1}”. Is it needed?", { v1: often[0] }) : t("Fewer fields and a clear next step help most of the time."),
      });
    } else if (errors >= 5 && errors >= n(form.successes)) {
      found.push({ kind: "problem", text: t("The form “{v1}” on {v2} reported {v3} errors.", { v1: name, v2: page, v3: errors }), hint: t("Send a test inquiry yourself and read the error message.") });
    }
  }

  const exits = sum(data.exits, "exits");
  if (exits >= ENOUGH_VISITS) {
    const pages = new Map<string, { exits: number; early: number }>();
    for (const row of data.exits) {
      const page = pages.get(String(row.path)) ?? { exits: 0, early: 0 };
      page.exits += n(row.exits);
      if (n(row.depth) < 35) page.early += n(row.exits);
      pages.set(String(row.path), page);
    }
    const [path, worst] = [...pages].sort((a, b) => b[1].early - a[1].early)[0];
    if (worst.early >= 10 && worst.early / worst.exits >= .5)
      found.push({ kind: "problem", text: t("{v1} of {v2} visits that ended on {v3} did not get past the first third of the page.", { v1: worst.early, v2: worst.exits, v3: path }), hint: t("The first screen should say what is offered and what to do next.") });
  }

  const before = n(data.before?.sessions);
  if (before >= ENOUGH_VISITS) {
    const change = percent(visits - before, before);
    if (Math.abs(change) >= 10) found.push({
      kind: change > 0 ? "good" : "problem",
      text: change > 0 ? t("{v1} % more visits than in the period before ({v2} instead of {v3}).", { v1: change, v2: visits, v3: before })
        : t("{v1} % fewer visits than in the period before ({v2} instead of {v3}).", { v1: -change, v2: visits, v3: before }),
    });
  }

  const devices = sum(data.devices, "visits"), mobile = sum(data.devices.filter(row => row.device === "mobile"), "visits");
  if (devices >= ENOUGH_VISITS && mobile / devices >= .6)
    found.push({ kind: "info", text: t("{v1} % of the visits come from a phone.", { v1: percent(mobile, devices) }), hint: t("Look at changes on a phone first.") });

  const source = data.referrers.filter(row => String(row.referrer).includes(".")).sort((a, b) => n(b.visits) - n(a.visits))[0];
  if (source && n(source.visits) >= 5) found.push({ kind: "info", text: t("Most visits from another website come from {v1} ({v2}).", { v1: String(source.referrer), v2: n(source.visits) }) });
  return found;
}

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * A daily report is stored as text. The inbox shows it as one line and a few numbers, so they are
 * read back here, beside the function that writes them. A wording this file does not know gives
 * null, and the inbox shows the whole text as before. Nothing is guessed.
 */
export type ReportFacts = {
  /** The day the report is about, "2026-12-29". */
  day: string;
  /** How many points a person should look at. 0: a quiet day. */
  toCheck: number;
  /** How many actions ended without a clear result. Only these wait for a person, the other points are for information. */
  toSettle: number;
  /** These points, word for word. */
  notes: string[];
  actions: number;
  approvals: number;
  chats: number;
  callsIn: number;
  callsOut: number;
  requests: number;
  modelCalls: number;
};

const total = (value: string) => (/^\d+/.test(value) ? Number.parseInt(value, 10) : 0);

export function reportFacts(notice: { betreff: string; text: string }): ReportFacts | null {
  const title = /^(?:Tagesbericht (\d{2})\.(\d{2})\.(\d{4})|Daily report (\d{4})-(\d{2})-(\d{2}))$/.exec(notice.betreff);
  if (!title) return null;
  const day = title[4] ? title.slice(4, 7).join("-") : [title[3], title[2], title[1]].join("-");
  const lines = notice.text.split("\n");
  if (lines[0] !== (title[4] ? `Daily report for ${day}` : `Tagesbericht für ${title[1]}.${title[2]}.${title[3]}`)) return null;
  const last = lines.at(-1);
  if (last !== "Erzeugt aus der Datenbank, ohne Modell. Details im Dashboard."
    && last !== "Generated from database records without a model call. See the dashboard for details.") return null;

  const find = (pattern: RegExp) => lines.map(line => pattern.exec(line)).find(match => match);
  const actions = find(/^(?:AKTIONEN MIT WIRKUNG NACH AUSSEN: |External actions · )(\d+|keine|none)\b/);
  const approvals = find(/^(?:FREIGABEN: |Approvals · )(.*) · (?:jetzt offen|currently pending) \d+$/);
  const heading = lines.findIndex(line => line === "KUNDENKONTAKT" || line === "Customer contact");
  const contact = heading < 0 ? null : /^\D*(\d+)\D+(\d+)\D+(\d+)\D+(\d+)\D*$/.exec(lines[heading + 1] ?? "");
  const calls = find(/^(?:MODELLAUFRUFE: |Model calls · )(\d+) \(/);
  if (!actions || !approvals || !contact || !calls) return null;

  // The writer marks with "!" what needs a person. One line can stand for several uncertain results.
  const notes = lines.filter(line => line.startsWith("  ! ")).map(line => line.slice(4));
  const uncertain = find(/^ {2}! (?:Review )?(\d+) (?:mit unklarem Ausgang|uncertain outcomes)/);
  return {
    day, notes,
    toCheck: notes.length + (uncertain ? total(uncertain[1]) - 1 : 0),
    toSettle: uncertain ? total(uncertain[1]) : 0,
    actions: total(actions[1]),
    approvals: [...approvals[1].matchAll(/(?:^|, )(\d+) /g)].reduce((sum, match) => sum + Number(match[1]), 0),
    chats: Number(contact[1]), callsIn: Number(contact[2]), callsOut: Number(contact[3]), requests: Number(contact[4]),
    modelCalls: Number(calls[1]),
  };
}

/** Nothing in it waits for anybody. It stands in the inbox but does not call. */
export const isQuietReport = (notice: { betreff: string; text: string }) => reportFacts(notice)?.toSettle === 0;

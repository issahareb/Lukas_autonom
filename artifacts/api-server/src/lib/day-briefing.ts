// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { Pool } from "pg";
import { dayMessages as de } from "../locales/de";
import { dayMessages as en } from "../locales/en";
import { saveLocalReply } from "./owner-local-reply";

type DayQuery = { language: "de" | "en"; timeZone: string };
type Entry = {
  kind: "schedule" | "callback" | "approval";
  id: number | null;
  at: string;
};
type Snapshot = {
  checkedAt: Date;
  stopped: boolean;
  fresh: number;
  inProgress: number;
  dueCalls: number;
  dueJobs: number;
  pending: number;
  expiring: number;
  unsure: number;
  missed: number;
  total: number;
  upcoming: Entry[];
};

/** A slash command is a local read. Do not intercept ordinary requests or approvals. */
export function parseDayCommand(input: unknown) {
  if (typeof input !== "string") return null;
  const trimmed = input.trim();
  const match = /^\/(today|heute)(?=\s|$)/i.exec(trimmed);
  if (!match) return null;
  const language =
    match[1].toLowerCase() === "today" ? ("en" as const) : ("de" as const);
  const zone = trimmed.slice(match[0].length).trim() || "Europe/Berlin";
  if (
    zone.length <= 64 &&
    /^(?:UTC|[A-Za-z]+(?:\/[A-Za-z0-9_+-]+){1,3})$/.test(zone)
  ) {
    try {
      return {
        language,
        timeZone: new Intl.DateTimeFormat("en", {
          timeZone: zone,
        }).resolvedOptions().timeZone,
      };
    } catch {
      /* Invalid IANA name. Never pass the command to a model. */
    }
  }
  return { language, timeZone: null };
}

/** One SQL snapshot. Include next occurrences only, never titles, caller IDs or free-form text.
 * PostgreSQL constructs both local midnights separately so DST days may have 23 or 25 hours. */
export async function readDay(
  db: Pick<Pool, "query">,
  timeZone: string,
  fixtureTime?: Date,
) {
  const { rows } = await db.query<Snapshot>(
    `
    WITH clock AS (
      SELECT COALESCE($2::timestamptz,statement_timestamp()) AS stamp
    ), bounds AS (
      SELECT stamp,
        ((stamp AT TIME ZONE $1::text)::date::timestamp AT TIME ZONE $1::text) AS start_at,
        (((stamp AT TIME ZONE $1::text)::date+1)::timestamp AT TIME ZONE $1::text) AS end_at
      FROM clock
    ), scheduled AS (
      SELECT 'approval' AS kind,a.id,a.expires_at AS at
        FROM lukas_approvals a,bounds b WHERE a.status='pending' AND a.expires_at>b.stamp AND a.expires_at<b.end_at
      UNION ALL
      SELECT 'callback',NULL,c.faellig_am
        FROM lukas_rueckrufe c,bounds b WHERE c.status='geplant' AND c.faellig_am<b.end_at
      UNION ALL
      SELECT 'schedule',s.id,s.naechster_lauf
        FROM lukas_dauerauftraege s,bounds b WHERE s.aktiv AND s.naechster_lauf<b.end_at
    ), agenda AS (
      SELECT kind,id,at FROM scheduled,bounds WHERE at>stamp
    ), calls AS (
      SELECT status FROM lukas_rueckrufe,bounds
      WHERE status IN ('verpasst','unklar') AND updated_at>=start_at AND updated_at<=stamp
    ), inbox AS (
      SELECT status FROM lukas_telefon_anfragen t WHERE status IN ('neu','in_bearbeitung')
        AND NOT EXISTS (SELECT 1 FROM lukas_phone_inbox_settings s WHERE s.id=1 AND s.personal_number=t.nummer)
    )
    SELECT b.stamp AS "checkedAt",
      EXISTS (SELECT 1 FROM lukas_notstopp WHERE id=1 AND aktiv) AS stopped,
      (SELECT count(*)::int FROM inbox WHERE status='neu') AS fresh,
      (SELECT count(*)::int FROM inbox WHERE status='in_bearbeitung') AS "inProgress",
      (SELECT count(*)::int FROM scheduled WHERE kind='callback' AND at<=b.stamp) AS "dueCalls",
      (SELECT count(*)::int FROM scheduled WHERE kind='schedule' AND at<=b.stamp) AS "dueJobs",
      (SELECT count(*)::int FROM lukas_approvals WHERE status='pending' AND expires_at>b.stamp) AS pending,
      (SELECT count(*)::int FROM agenda WHERE kind='approval') AS expiring,
      (SELECT count(*)::int FROM calls WHERE status='unklar') AS unsure,
      (SELECT count(*)::int FROM calls WHERE status='verpasst') AS missed,
      (SELECT count(*)::int FROM agenda) AS total,
      COALESCE((SELECT json_agg(a ORDER BY a.at,a.kind,a.id) FROM
        (SELECT * FROM agenda ORDER BY at,kind,id LIMIT 6) a),'[]'::json) AS upcoming
    FROM bounds b`,
    [timeZone, fixtureTime ?? null],
  );
  const snapshot = rows[0];
  if (
    !snapshot ||
    !Array.isArray(snapshot.upcoming) ||
    snapshot.upcoming.length !== Math.min(snapshot.total, 6)
  )
    throw new Error("Unconfirmed local schedule");
  return snapshot;
}

export function formatDay(info: Snapshot, { language, timeZone }: DayQuery) {
  const labels = language === "de" ? de : en;
  const locale = language === "de" ? "de-DE" : "en-GB";
  const date = new Intl.DateTimeFormat(locale, {
    timeZone,
    dateStyle: "medium",
  });
  const clock = new Intl.DateTimeFormat(locale, {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZoneName: "shortOffset",
  });
  const lines = [
    `**${labels.today} · ${date.format(info.checkedAt)}**`,
    `${labels.asOf} ${clock.format(info.checkedAt)} · ${timeZone}`,
    "",
    ...(info.stopped ? [`**${labels.stop}**`, ""] : []),
    labels.approvals(info.pending, info.expiring),
    labels.phone(info.fresh, info.inProgress),
    ...(info.unsure ? [labels.uncertain(info.unsure)] : []),
    ...(info.missed ? [labels.missed(info.missed)] : []),
    ...(info.dueCalls || info.dueJobs
      ? [labels.due(info.dueCalls, info.dueJobs)]
      : []),
    "",
    `**${labels.next}**`,
    ...info.upcoming.map((row) => {
      const label =
        row.kind === "callback"
          ? labels.callback
          : row.kind === "schedule"
            ? labels.schedule(row.id!)
            : labels.approval(row.id!);
      return `- ${clock.format(new Date(row.at))} · ${label}`;
    }),
    ...(info.total === 0 ? [labels.empty] : []),
    ...(info.total > 6 ? [labels.more(info.total - 6)] : []),
    "",
    labels.source,
  ];
  return lines.join("\n");
}

export function saveDayReply(
  conversationId: number,
  content: string,
  query: DayQuery,
) {
  return saveLocalReply(conversationId, content, async (client) =>
    formatDay(await readDay(client, query.timeZone), query),
  );
}

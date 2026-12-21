// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { PoolClient } from "pg";
import { pool } from "@workspace/db";
import { libSmsMessages as en } from "../locales/en";
import { libSmsMessages as de } from "../locales/de";
import { deliveryTransition, parseSmsReport, validSmsReference, type SentMessage } from "./sms-report";

type Lookup = "recorded" | "unchanged" | "no-report" | "ineligible" | "unavailable";
const active = new Map<string, Promise<Lookup>>();
const columns = `id, nummer, quelle, anbieter_id, created_at, delivery_state, delivery_code,
  delivery_at, delivery_notice_id, richtung, status`;
type Row = SentMessage & { richtung: string; status: string };

export function receiptToken(): string | null {
  const token = process.env.LUKAS_CLICKSEND_RECEIPT_TOKEN?.trim();
  if (!token || !/^[A-Za-z0-9_-]{32,128}$/.test(token)) return null;
  if (
    [
      process.env.LUKAS_API_TOKEN,
      process.env.LUKAS_CLICKSEND_WEBHOOK_TOKEN,
      process.env.CLICKSEND_API_KEY,
    ].some((other) => other?.trim() === token)
  )
    return null;
  return token;
}

async function transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/** Call with the SMS row locked. Do not copy private text, addresses, IDs
 * from the provider or raw errors into dashboard and optional alarm emails. */
async function alert(client: PoolClient, row: Row) {
  if (row.delivery_notice_id != null) return;
  const copy = process.env.LUKAS_DAILY_REPORT_LANGUAGE?.trim().toLowerCase() === "en" ? en : de;
  const inserted = await client.query<{ id: number }>(
    "INSERT INTO lukas_meldungen (betreff, text, dringend) VALUES ($1,$2,true) RETURNING id",
    [`SMS #${row.id}`, copy.deliveryReview],
  );
  await client.query("UPDATE lukas_sms SET delivery_notice_id=$1 WHERE id=$2", [inserted.rows[0].id, row.id]);
}

export async function alertSmsProblem(id: number) {
  await transaction(async (client) => {
    const { rows } = await client.query<Row>(
      `SELECT ${columns} FROM lukas_sms
      WHERE id=$1 AND richtung='raus' AND status NOT IN ('SUCCESS','offen') FOR UPDATE`,
      [id],
    );
    if (rows[0]) await alert(client, rows[0]);
  });
}

/** Matching title text is insufficient. Only attach links backed by the row
 * that created the notice, including for messages outside the last 50. */
export async function smsLinks<T extends { id: number; dringend: boolean; betreff: string; text: string }>(
  notices: T[],
) {
  const candidates = notices.filter(
    (m) =>
      m.dringend &&
      /^SMS #[1-9]\d*$/.test(m.betreff) &&
      (m.text === de.deliveryReview || m.text === en.deliveryReview),
  );
  if (!candidates.length) return notices;
  const { rows } = await pool.query<
    Pick<Row, "id" | "status" | "delivery_notice_id" | "delivery_state" | "delivery_code">
  >(
    "SELECT id,status,delivery_notice_id,delivery_state,delivery_code FROM lukas_sms WHERE delivery_notice_id=ANY($1::int[]) AND richtung='raus'",
    [candidates.map((m) => m.id)],
  );
  return notices.map((m) => {
    const sms =
      candidates.includes(m) &&
      rows.find((row) => row.delivery_notice_id === m.id && m.betreff === `SMS #${row.id}`);
    if (!sms) return m;
    const smsStatus =
      sms.status !== "SUCCESS"
        ? sms.status === "uncertain" || sms.status === "offen"
          ? "uncertain"
          : "rejected"
        : sms.delivery_state === "delivered" && sms.delivery_code !== 201
          ? null
          : sms.delivery_state;
    return { ...m, smsId: sms.id, smsStatus };
  });
}

export async function markSmsAlertRead(id: number) {
  const result = await pool.query(
    `UPDATE lukas_meldungen AS m
    SET status='erledigt', gelesen=true, antwort=NULL, erledigt_at=now()
    FROM lukas_sms AS s WHERE s.delivery_notice_id=m.id AND m.id=$1 AND m.status='offen'
    AND m.dringend AND m.betreff='SMS #' || s.id::text AND m.text IN ($2,$3)`,
    [id, de.deliveryReview, en.deliveryReview],
  );
  return result.rowCount === 1;
}

// Do not follow redirects with credentials or accept an unbounded gateway response.
async function documentOf(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Missing receipt");
  const parts: Buffer[] = [];
  let size = 0;
  try {
    for (;;) {
      const item = await reader.read();
      if (item.done) break;
      size += item.value.byteLength;
      if (size > 32_768) throw new Error("Receipt too large");
      parts.push(Buffer.from(item.value));
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(parts))) as unknown;
}

/** Never choose the first of several historical matches. Only look up a
 * successful outbound submission. An uncertain dispatch stays in the ledger. */
async function findAccepted(reference: string, client?: PoolClient): Promise<Row | undefined> {
  const { rows } = await (client ?? pool).query<Row>(
    `SELECT ${columns} FROM lukas_sms WHERE anbieter_id=$1 ORDER BY id LIMIT 2${client ? " FOR UPDATE" : ""}`,
    [reference],
  );
  return rows.length === 1 && rows[0].richtung === "raus" && rows[0].status === "SUCCESS"
    ? rows[0]
    : undefined;
}

async function refresh(sent: Row): Promise<Lookup> {
  const user = process.env.CLICKSEND_USERNAME?.trim();
  const key = process.env.CLICKSEND_API_KEY?.trim();
  if (!user || !key) return "unavailable";
  // A webhook supplies a hint, never a URL, destination, status or credential.
  const result = await fetch(
    `https://rest.clicksend.com/v3/sms/receipts/${encodeURIComponent(sent.anbieter_id)}`,
    {
      method: "GET",
      headers: {
        Authorization: `Basic ${Buffer.from(`${user}:${key}`).toString("base64")}`,
        Accept: "application/json",
      },
      redirect: "error",
      signal: AbortSignal.timeout(6000),
    },
  );
  if (result.status !== 200) {
    await result.body?.cancel().catch(() => {});
    return result.status === 404 ? "no-report" : "unavailable";
  }
  const report = parseSmsReport(await documentOf(result), sent);
  if (!report) return "unavailable";

  // Never wait on the network inside a DB transaction. Recheck the binding
  // under lock, then persist the observation and its alert together.
  return transaction<Lookup>(async (client) => {
    const current = await findAccepted(sent.anbieter_id, client);
    if (
      !current ||
      current.id !== sent.id ||
      current.nummer !== sent.nummer ||
      current.quelle !== sent.quelle ||
      current.created_at.getTime() !== sent.created_at.getTime()
    )
      return "ineligible";
    const next = deliveryTransition(current, report);
    if (!next) return "unchanged";
    await client.query(
      `UPDATE lukas_sms
      SET delivery_state=$2, delivery_code=$3, delivery_at=$4, delivery_checked_at=now() WHERE id=$1`,
      [sent.id, next, report.code, report.at],
    );
    if (next === "failed" || next === "unconfirmed" || next === "conflict") await alert(client, current);
    return "recorded";
  });
}

export async function checkSmsDelivery(target: { id: number } | { reference: string }): Promise<Lookup> {
  const id = "id" in target ? target.id : undefined;
  const reference =
    "reference" in target
      ? target.reference
      : (
          await pool.query<{ anbieter_id: string | null }>("SELECT anbieter_id FROM lukas_sms WHERE id=$1", [
            id,
          ])
        ).rows[0]?.anbieter_id;
  if (!validSmsReference(reference)) return "ineligible";
  const sent = await findAccepted(reference);
  if (!sent || (id != null && id !== sent.id)) return "ineligible";
  const tag = `${sent.id}:${reference}`;
  const running = active.get(tag);
  if (running) return running;
  const request = refresh(sent).finally(() => active.delete(tag));
  active.set(tag, request);
  return request;
}

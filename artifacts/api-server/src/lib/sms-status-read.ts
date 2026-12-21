// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { PoolClient } from "pg";
import { displaySmsReceipt, isSmsRefusal, smsClockToleranceMs, validSmsReference } from "@workspace/lukas-core/sms";
import { libSmsMessages as de } from "../locales/de";
import { libSmsMessages as en } from "../locales/en";
import { notificationTransaction as transaction } from "./notification-transaction";
import type { SmsStatusQuestion } from "./sms-status-question";

type Snapshot = {
  id: number;
  richtung: string;
  status: string;
  reference: string | null;
  hasReference: boolean;
  createdAt: Date;
  checkedNow: Date;
  deliveryAt: Date | null;
  deliveryCheckedAt: Date | null;
  deliveryCode: number | null;
  deliveryState: string | null;
};

function report(row: Snapshot, copy: typeof de | typeof en) {
  if (row.richtung === "rein") return copy.chatIncoming;
  if (row.richtung !== "raus") return copy.chatUnknown;
  if (row.status !== "SUCCESS") {
    if (row.status === "offen") return copy.chatOpen;
    if (isSmsRefusal(row.status, row.hasReference, row)) return copy.chatRejected;
    return copy.chatUnknown;
  }
  const latest = row.checkedNow.getTime() + smsClockToleranceMs;
  if (
    !validSmsReference(row.reference) ||
    !(row.createdAt?.getTime() <= latest) ||
    [row.deliveryAt, row.deliveryCheckedAt].some((t) => t != null && !(t.getTime() <= latest))
  )
    return copy.chatInconclusive;
  switch (displaySmsReceipt(row.reference, row)) {
    case "delivered":
      return copy.chatDelivered;
    case "pending":
      return row.deliveryCode === 300 ? copy.chatTemporary : copy.chatNetwork;
    case "failed":
      return copy.chatFailure;
    case "conflict":
      return copy.chatConflict;
    case "unconfirmed":
      return copy.chatInconclusive;
    default:
      return row.deliveryAt != null || row.deliveryCode != null ? copy.chatInconclusive : copy.chatAccepted;
  }
}

async function localReply(client: PoolClient, question: SmsStatusQuestion, fallback: "de" | "en") {
  const copy = (question.language ?? fallback) === "en" ? en : de;
  const { target } = question;
  if (target === "ask") return copy.chatAsk;
  // Never select the sender, recipient, message body or free-form provider
  // error. The reference stays on the server and must belong to just one row.
  const result = await client.query<Snapshot>(
    `
    SELECT s.id,s.richtung,s.status,s.created_at AS "createdAt",statement_timestamp() AS "checkedNow",
      s.anbieter_id IS NOT NULL AS "hasReference",
      s.delivery_state AS "deliveryState",s.delivery_code AS "deliveryCode",
      s.delivery_at AS "deliveryAt",s.delivery_checked_at AS "deliveryCheckedAt",
      CASE WHEN NOT EXISTS (SELECT 1 FROM lukas_sms other
        WHERE other.anbieter_id=s.anbieter_id AND other.id<>s.id) THEN s.anbieter_id END AS reference
    FROM lukas_sms s WHERE ${target === "last" ? "s.richtung='raus'" : "s.id=$1"}
    ORDER BY s.created_at DESC,s.id DESC LIMIT 1`,
    target === "last" ? [] : [target],
  );
  const row = result.rows[0];
  if (!row) return target === "last" ? copy.chatEmpty : copy.chatMissing(String(target));
  const title = target === "last" ? copy.chatLatest(String(row.id)) : `SMS #${row.id}`;
  return `${title} · ${copy.chatSaved}\n${report(row, copy)}`;
}

/** One owner-only local read. Leave interrupted work, notices and approvals
 * untouched. The message pair is visible only after a confirmed commit. */
export async function saveSmsStatusReply(
  conversationId: number,
  content: string,
  question: SmsStatusQuestion,
  fallback: "de" | "en",
) {
  return transaction(async (client) => {
    const lock = await client.query("SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS ok", [
      "lukas-work:conversation:" + conversationId,
    ]);
    if (lock.rows[0]?.ok !== true) return null;
    const answer = await localReply(client, question, fallback);
    const save = async (role: string, text: string) => {
      const result = await client.query(
        `INSERT INTO lukas_messages(conversation_id,role,content,created_at)
        VALUES ($1,$2,$3,clock_timestamp()) RETURNING id`,
        [conversationId, role, text],
      );
      const id = result.rows[0]?.id;
      if (!Number.isSafeInteger(id) || id < 1) throw Error("Chat row missing");
      return id as number;
    };
    const user = await save("user", content);
    const assistant = await save("assistant", answer);
    const check = await client.query(
      `SELECT id FROM lukas_messages WHERE conversation_id=$1
      AND ((id=$2 AND role='user' AND content=$3) OR (id=$4 AND role='assistant' AND content=$5))
      ORDER BY created_at,id`,
      [conversationId, user, content, assistant, answer],
    );
    if (check.rowCount !== 2 || check.rows[0].id !== user || check.rows[1].id !== assistant)
      throw Error("Unconfirmed chat reply");
    return { user, answer };
  });
}

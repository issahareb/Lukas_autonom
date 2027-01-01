// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Tells the iPhone app at once that something waits.
 *
 * Apple takes notifications only from whoever holds the key of the app. That is the hosted service
 * (services/cloud/src/push.ts), and it passes them on for every other Lukas. What it learns is a
 * ticket, the kind ("a decision waits"), a number for the icon and the number of a conversation.
 * For decisions, only a fixed action type and an opaque request reference. Never arguments or recipients.
 *
 * Nothing leaves this server until somebody switches the notifications on in the app.
 */
import { approvalNotice } from "./approval-notice";
import { WALLET_TENANT } from "./wallet-scope";
import { pool } from "@workspace/db";
import { APPROVAL_REVISION } from "./approval-revision";
import { logger } from "./logger";
import { pending } from "./pending";
import { isQuietReport } from "./report-facts";

type Kind = "decision" | "news" | "answer";
type Device = { ticket: string; approval: number; notice: number };

const EVERY_MS = 10_000, MOST = 10;
/** Whoever sits in front of the dashboard decides in this time. Then nobody's phone has to ring. */
const GRACE = "15 seconds";
export const isTicket = (value: unknown): value is string => typeof value === "string" && /^[\w-]{43}$/.test(value);

function relay(): string | null {
  const address = (process.env.LUKAS_PUSH_RELAY?.trim() || "https://lukas-cloud-production.up.railway.app").replace(/\/$/, "");
  return address.toLowerCase() === "off" ? null : address;
}

/** The newest that waits. `grace`: only what has waited for a moment. */
async function newest(grace: string): Promise<{ approval: number; notice: number; reference?: string }> {
  const [{ rows: [approval] }, { rows: notices }] = await Promise.all([
    pool.query<Parameters<typeof approvalNotice>[0]>(`SELECT id, tool, tenant_id AS "tenantId",
      arguments_hash AS "argumentsHash", created_at AS "createdAt", policy_revision AS "policyRevision"
      FROM lukas_approvals WHERE tenant_id=$3 AND status='pending' AND policy_revision=$1
      AND expires_at>now() AND created_at<now()-$2::interval ORDER BY id DESC LIMIT 1`, [APPROVAL_REVISION, grace, WALLET_TENANT]),
    pool.query<{ id: number; betreff: string; text: string }>("SELECT id, betreff, text FROM lukas_meldungen WHERE status='offen' AND created_at<=now()-$1::interval ORDER BY id DESC LIMIT 200", [grace]),
  ]);
  return { approval: approval?.id ?? 0, reference: approval && approvalNotice(approval), notice: notices.find(notice => !isQuietReport(notice))?.id ?? 0 };
}

/** A phone starts with what comes from now on. The oldest goes when there are too many. */
export async function addPhone(ticket: string): Promise<boolean> {
  if (!relay()) return false;
  const { approval, notice } = await newest("0 seconds");
  await pool.query("INSERT INTO lukas_push_devices(ticket,approval_id,notice_id) VALUES($1,$2,$3) ON CONFLICT (ticket) DO UPDATE SET follow_id=NULL", [ticket, approval, notice]);
  await pool.query("DELETE FROM lukas_push_devices WHERE ticket IN (SELECT ticket FROM lukas_push_devices ORDER BY created_at DESC, ticket OFFSET $1)", [MOST]);
  return true;
}
export async function removePhone(ticket: string): Promise<void> {
  await pool.query("DELETE FROM lukas_push_devices WHERE ticket=$1", [ticket]);
}

/** Whoever closes the app during an answer hears when it is there. */
export async function followAnswer(ticket: string, conversation: number): Promise<boolean> {
  const { rowCount } = await pool.query(`UPDATE lukas_push_devices SET follow_id=$2, follow_since=now(),
      follow_after=(SELECT coalesce(max(id),0) FROM lukas_messages WHERE conversation_id=$2 AND role='user')
    WHERE ticket=$1 AND EXISTS (SELECT 1 FROM lukas_conversations WHERE id=$2)`, [ticket, conversation]);
  return !!rowCount;
}

async function ring(ticket: string, kind: Kind, more: { badge?: number; conversation?: number; reference?: string }, send: typeof fetch): Promise<void> {
  const address = relay();
  if (!address) return;
  try {
    const { status } = await send(address + "/api/cloud/push/send", { method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000), headers: { "content-type": "application/json" }, body: JSON.stringify({ ticket, kind, ...more }) });
    // The app was deleted or fetched a new ticket.
    if (status === 404) await removePhone(ticket);
    else if (status !== 204) logger.warn({ status }, "A notification to the phone was not taken");
  } catch (error) { logger.warn({ err: error instanceof Error ? error.name : "unknown" }, "The service for notifications was not reached"); }
}

/** One look. Several instances may look at once: whoever changes the row first rings. */
export async function lookForPhones(send: typeof fetch = fetch): Promise<void> {
  const { rows: phones } = await pool.query<Device>("SELECT ticket, approval_id AS approval, notice_id AS notice FROM lukas_push_devices");
  if (!phones.length || !relay()) return;

  const { rows: answers } = await pool.query<{ ticket: string; conversation: number; seen: boolean }>(`UPDATE lukas_push_devices d SET follow_id=NULL FROM (
      SELECT f.ticket, f.follow_id AS conversation, m.id<=coalesce(c.seen_message_id,0) AS seen FROM lukas_push_devices f JOIN lukas_conversations c ON c.id=f.follow_id
      JOIN LATERAL (SELECT max(id) AS id FROM lukas_messages WHERE conversation_id=c.id AND role='assistant' AND id>f.follow_after) m ON m.id IS NOT NULL
      WHERE f.follow_since>now()-interval '1 hour' FOR UPDATE OF f SKIP LOCKED) o
    WHERE d.ticket=o.ticket RETURNING d.ticket, o.conversation, o.seen`);
  await Promise.all(answers.filter(answer => !answer.seen).map(({ ticket, conversation }) => ring(ticket, "answer", { conversation }, send)));

  const now = await newest(GRACE), late = phones.filter(phone => phone.approval < now.approval || phone.notice < now.notice);
  if (!late.length) return;
  const { gesamt } = await pending(), badge = gesamt.freigaben + gesamt.meldungen;
  // A single card must never stand in for several decisions. Claim at most
  // five per phone per tick, leaving the rest for the next pass.
  for (const phone of late) {
    const batch = phone.approval >= now.approval ? [] : phone.approval + 1 === now.approval
      ? [{ id: now.approval, reference: now.reference }]
      : (await pool.query<Parameters<typeof approvalNotice>[0]>(`SELECT id, tool, tenant_id AS "tenantId",
          arguments_hash AS "argumentsHash", created_at AS "createdAt", policy_revision AS "policyRevision"
          FROM lukas_approvals WHERE tenant_id=$1 AND status='pending' AND policy_revision=$2
          AND expires_at>now() AND created_at<now()-$3::interval AND id>$4 AND id<=$5
          ORDER BY id LIMIT 5`, [WALLET_TENANT, APPROVAL_REVISION, GRACE, phone.approval, now.approval]))
          .rows.map(row => ({ id: row.id, reference: approvalNotice(row) }));
    const last = batch.at(-1)?.id ?? phone.approval;
    const { rowCount } = await pool.query(`UPDATE lukas_push_devices SET approval_id=$2, notice_id=greatest(notice_id,$3)
      WHERE ticket=$1 AND approval_id=$4 AND (approval_id<$2 OR notice_id<$3)`, [phone.ticket, last, now.notice, phone.approval]);
    if (!rowCount) continue;
    if (!batch.length) await ring(phone.ticket, "news", { badge }, send);
    for (const { reference } of batch) await ring(phone.ticket, "decision", { badge, reference }, send);
  }
}

let timer: ReturnType<typeof setInterval> | undefined, looking = false;
export function startPush(): void {
  if (timer || !relay()) return;
  timer = setInterval(() => {
    if (looking) return;
    looking = true;
    void lookForPhones().catch(error => logger.warn({ err: error instanceof Error ? error.name : "unknown" }, "Notifications to the phone not checked")).finally(() => { looking = false; });
  }, EVERY_MS);
  timer.unref();
}
export function stopPush(): void {
  clearInterval(timer);
  timer = undefined;
}

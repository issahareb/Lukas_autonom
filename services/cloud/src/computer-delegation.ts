// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type pg from "pg";
import { digest, isToken, randomToken } from "./secrets";
export class DelegationDenied extends Error {}

const uuid = (id: unknown): id is string => typeof id === "string" &&
  /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id);
function reject(): never { throw new DelegationDenied("Computer authorization unavailable"); }

export function binding(body: Record<string, unknown> | undefined) {
  const turn = body?.turn, conversation = body?.conversation;
  if (!uuid(turn) || typeof conversation !== "number" || !Number.isSafeInteger(conversation) ||
      conversation <= 0 || conversation > 2147483647) reject();
  return { turn, conversation };
}

// A phone session issues a one-use ticket. Only that session can revoke the link.
// A server with the ticket can only exchange it for a short computer-only lease.
export async function delegate(pool: pg.Pool, session: string, account: string, body: Record<string,unknown>) {
  const { turn, conversation } = binding(body);
  if (!uuid(body.link) || Object.keys(body).some(k => !["link","turn","conversation"].includes(k))) reject();
  const ticket = randomToken();
  const inserted = await pool.query(
    `INSERT INTO computer_delegations(turn_id,conversation_id,link_id,session_digest,account_id,proof,expires_at)
     SELECT $1,$2,$3,s.digest,s.account_id,$6,now()+interval '90 seconds'
     FROM sessions s JOIN accounts a ON a.id=s.account_id
     WHERE s.digest=$4 AND s.account_id=$5 AND s.expires_at>now() AND a.stopped_at IS NULL
       AND a.guest_left IS NULL AND EXISTS (SELECT 1 FROM identities WHERE account_id=a.id)
     ON CONFLICT DO NOTHING`, [turn, conversation, body.link, digest(session), account, digest(ticket)]);
  if (inserted.rowCount !== 1) reject();
  return { ticket };
}

export async function revoke(pool: pg.Pool, session: string, link: unknown) {
  if (!uuid(link)) reject();
  await pool.query("UPDATE computer_delegations SET expires_at=now() WHERE session_digest=$1 AND link_id=$2 AND expires_at>now()",
    [digest(session),link]);
}

const valid = `d.turn_id=$1 AND d.conversation_id=$2 AND d.proof=$3 AND d.expires_at>now()
   AND d.session_digest=s.digest AND s.expires_at>now() AND s.account_id=d.account_id
   AND a.id=d.account_id AND a.guest_left IS NULL AND a.stopped_at IS NULL`;

export async function authorizeComputer(pool: pg.Pool, token: unknown, body: Record<string,unknown>):
    Promise<{ account: string; lease?: string; target?: string; active?: () => Promise<boolean> }> {
  const { turn, conversation } = binding(body);
  if (!isToken(token) || Object.keys(body).some(k => !["turn","conversation","action"].includes(k)
    && !(k === "operation" && body.action === "run"))) reject();
  const values = [turn, conversation, digest(token)];
  const claim = body.action === "claim";
  const lease = claim ? randomToken() : undefined;
  if (claim || body.action === "close") {
    const changed = await pool.query<{account_id:string;link_id:string}>(
      `UPDATE computer_delegations d SET ${claim
        ? "claimed=true, proof=$4, expires_at=now()+interval '30 minutes'"
        : "expires_at=now()"}
       FROM sessions s, accounts a WHERE ${valid} AND ${claim ? "NOT" : ""} d.claimed RETURNING d.account_id,d.link_id`,
      lease ? [...values,digest(lease)] : values);
    if (!changed.rows[0]) reject();
    const { account_id: account, link_id: link } = changed.rows[0];
    return { account, lease, target: digest(account + "/" + link).slice(0, 32) };
  }
  if (body.action !== "run" && body.action !== "status") reject();
  const lookup = async () => (await pool.query<{account_id:string}>(
    `SELECT d.account_id FROM computer_delegations d,sessions s,accounts a WHERE ${valid} AND d.claimed`, values)).rows[0]?.account_id;
  const account = await lookup();
  if (!account) reject();
  return { account, active: async () => (await lookup()) === account };
}

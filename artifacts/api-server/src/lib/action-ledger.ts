// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Action book: every action with external impact is reserved beforehand and completed afterwards.
 * THE CASE that this is against: Lukas starts a call, the provider accepts it, then the connection
 * breaks off or a deploy ends the process. For the model, this looks like a failure; it tries again,
 * and the person is called twice. for email (blocked.ts), SMS and scheduled recalls, there was
 * already protection for this, but not for all other tools with effect. THE RULES: A reservation
 * without a conclusion is called "unclear". Unclear is neither success nor failure; the same action
 * (same tool, same arguments) is then NOT blindly repeated until operator marks it as cleared in the
 * dashboard. Repeating an unclear action is the one decision that an agent cannot make alone, which
 * is NOT BREAKDOWN: a successful or neatly failed action may run again. The same browser input or
 * the same host command twice is often desired; double delivery prevents the blocks of the
 * respective canal, not this book. FAIL-CLOSED: If the book is not reachable, the action does not
 * run. Without a reservation, a crash could leave an action that no one knows about.
 */
import { randomUUID } from "node:crypto";
import { db, pool, actionsTable } from "@workspace/db";
import { and, desc, eq, inArray } from "drizzle-orm";
import { withActionLedger as withCoreLedger, actionFingerprint, purchaseEffect, type Book } from "@workspace/lukas-core/agent/action-ledger";
import type { StepBinding } from "./work-progress";
import type { PurchaseAuthorization } from "./purchase-policy";
import type { PoolClient } from "pg";
import { logger } from "./logger";
import { emailReservation } from "./email-envelope";
import { createActionLease, type ActionLease } from "@workspace/lukas-core/agent/action-lease";
// The rules are at the common core; here only the book in lukas_Aktions.
export { stable, stable as stabil, isOutcomeUncertain, isOutcomeUncertain as wirkungUnklar, type Book, type Book as Buch } from "@workspace/lukas-core/agent/action-ledger";

/** Tools whose effect lands outside of Lukas' own database. */
const WITH_EXTERNAL_EFFECT = new Set([
  "email_send",
  "ruf_an",
  "telefon_hinweis",
  "browser_do",
  "execute_on_host",
  "mcp_call",
]);
export function needsActionLedger(tool: string): boolean {
  return WITH_EXTERNAL_EFFECT.has(tool) || tool.startsWith("mcp__");
}

/** New per process start: open reservations of earlier processes are unclear. */
export const PROCESS = randomUUID();

const leases = createActionLease(PROCESS, async () => {
  // Keep the sole connection available on small installations.
  if (Number(process.env.DATABASE_POOL_MAX ?? 20) > 1) return pool.connect();
  const { default: pg } = await import("pg");
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10_000 });
  await client.connect();
  return Object.assign(client, {
    release() {
      void client.end().catch(() => {});
    },
  });
});

type Purchase = {
  effect: NonNullable<ReturnType<typeof purchaseEffect>>;
  tool: string;
  payload: string;
  approval?: PurchaseAuthorization;
};

async function lockAuthorizedIntent(client: PoolClient, order: Purchase, conversation?: number | string) {
  const { approval, effect, tool, payload } = order;
  if (!approval) return null;
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 91))", ["purchase:" + approval.scope]);
  // Serialize with the exact legacy locks during rolling upgrades as well.
  const keys = [effect.key, ...effect.aliases.map((alias) => alias.fingerprint)].sort();
  for (const key of keys) {
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", ["aktion:" + key]);
  }
  const result = await client.query<{ id: string; ordinal: number }>(
    `
    SELECT i.id, CASE WHEN r.approval_id IS NULL THEN 1 ELSE 2 END AS ordinal
    FROM lukas_approvals a LEFT JOIN lukas_action_retries r ON r.approval_id=a.id
    JOIN lukas_action_intents i ON i.approval_id=a.id OR i.id=r.intent_id
    WHERE i.principal='owner' AND i.scope=$1 AND a.id=$2
      AND i.contract_hash IS NOT DISTINCT FROM $9::text
      AND i.payload_hash=$3 AND a.arguments_hash=$3 AND i.effect_key=$4
      AND a.tool=$5 AND CASE WHEN i.contract_hash IS NULL THEN a.arguments_preview::jsonb
        ELSE a.arguments_preview::jsonb->'order' END = $6::jsonb
      AND a.conversation_id IS NOT DISTINCT FROM $7::integer
      AND a.status='used' AND a.risk_tier='R3' AND a.geltung='einmal' AND a.expires_at>clock_timestamp()
      AND (
        (r.approval_id IS NULL AND NOT EXISTS (SELECT 1 FROM lukas_action_attempts WHERE intent_id=i.id))
        OR (i.contract_hash IS NOT NULL AND EXISTS (
          SELECT 1 FROM lukas_action_attempts previous JOIN lukas_aktionen original ON original.id=previous.action_id
          WHERE previous.id=r.previous_id AND previous.intent_id=i.id AND previous.outcome='absent'
            AND previous.ordinal=1 AND original.status='fehlgeschlagen' AND previous.checked_at<=a.created_at
            AND NOT EXISTS (SELECT 1 FROM lukas_action_attempts WHERE intent_id=i.id AND ordinal>=2)
        ))
      )
      AND NOT EXISTS (
        SELECT 1 FROM lukas_aktionen w LEFT JOIN lukas_action_attempts t ON t.action_id=w.id
        LEFT JOIN lukas_action_intents p ON p.id=t.intent_id
        WHERE (w.fingerabdruck=ANY($8::text[]) OR (p.scope=i.scope AND p.principal=i.principal))
          AND (w.status IN ('reserviert','unklar') OR
            (w.status='geklaert' AND w.updated_at AT TIME ZONE 'UTC' >= a.created_at))
      ) FOR UPDATE OF i,a`,
    [
      approval.scope,
      approval.approvalId,
      approval.payloadHash,
      effect.key,
      tool,
      payload,
      conversation ?? null,
      keys,
      approval.contractHash,
    ],
  );
  return result.rows[0] ?? null;
}

function sqlBook(lease: ActionLease, order?: Purchase): Book {
  return {
    async offeneUnklare(tool, fp) {
      return db
        .select({ id: actionsTable.id })
        .from(actionsTable)
        .where(
          and(
            eq(actionsTable.werkzeug, tool),
            eq(actionsTable.fingerabdruck, fp),
            inArray(actionsTable.status, ["unklar"]),
          ),
        )
        .orderBy(desc(actionsTable.id))
        .limit(1);
    },
    async reserviere(tool, fp, conversation) {
      // The precheck is only advisory. Serialize the authoritative check and
      // reservation across instances, then release the connection before dispatch.
      const client = await pool.connect();
      let discard = false;
      try {
        await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
        const intent = order ? await lockAuthorizedIntent(client, order, conversation) : null;
        if (order && !intent) {
          await client.query("ROLLBACK");
          return null;
        }
        if (!order) await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", ["aktion:" + fp]);
        const result = await client.query<{ id: number }>(
          `INSERT INTO lukas_aktionen (werkzeug, fingerabdruck, status, unterhaltung, prozess, dispatch_phase)
         SELECT $1,$2,'reserviert',$3,$4,'reserved'
         WHERE NOT EXISTS (SELECT 1 FROM lukas_aktionen WHERE werkzeug=$1 AND fingerabdruck=$2
                           AND status IN ('reserviert','unklar'))
         RETURNING id`,
          [tool, fp, conversation ?? null, lease.owner],
        );
        if (intent && result.rows[0]) {
          await client.query("INSERT INTO lukas_action_attempts(intent_id,action_id,ordinal) VALUES($1,$2,$3)", [
            intent.id,
            result.rows[0].id,
            intent.ordinal,
          ]);
        }
        await client.query("COMMIT");
        return result.rows[0]?.id ?? null;
      } catch (error) {
        try {
          await client.query("ROLLBACK");
        } catch {
          discard = true;
        }
        throw error;
      } finally {
        client.release(discard);
      }
    },
    async schliesse(id, status, resultValue) {
      const updated = await db
        .update(actionsTable)
        .set({ status, ergebnis: resultValue.slice(0, 2000), updatedAt: new Date() })
        .where(
          and(
            eq(actionsTable.id, id),
            eq(actionsTable.prozess, lease.owner),
            eq(actionsTable.status, "reserviert"),
          ),
        )
        .returning({ id: actionsTable.id });
      if (updated.length !== 1) throw Error("Action no longer owned by this session");
    },
  };
}

export type DispatchRef = Readonly<{ actionId: number; owner: string; assertLive: () => void }>;

export async function withActionLedger(
  tool: string,
  input: Record<string, unknown>,
  conversation: number | undefined,
  work: (reference: DispatchRef) => Promise<string>,
  book?: Book,
  approval?: PurchaseAuthorization,
  step?: StepBinding,
): Promise<string> {
  const effect = purchaseEffect(tool, input);
  const ledgerTool = effect ? "mcp_call" : tool;
  const mail = tool === "email_send" ? emailReservation(input.to, input.subject, input.body) : undefined;
  const fingerprint = mail?.key ?? effect?.key ?? actionFingerprint(tool, input);
  const prior = step?.previous(ledgerTool, fingerprint) ??
    (mail?.legacy ? step?.previous(ledgerTool, mail.legacy) : undefined);
  if (prior) return JSON.stringify({
    status: prior === "completed" ? "blocked" : "uncertain",
    reason: prior === "completed" ? "Recorded in the interrupted task. No new action was sent."
      : "Unconfirmed action in the interrupted task. Verify before continuing.",
  });
  const invoke = async (target: Book, lease?: ActionLease) => {
    const guarded = async (actionId: number) => {
      if (lease) {
        await step?.link({ id: actionId, tool: ledgerTool, fingerprint, conversation: conversation ?? null });
        lease.assertLive();
        const marked = await pool.query(
          `UPDATE lukas_aktionen SET dispatch_phase='handed_off', updated_at=now()
           WHERE id=$1 AND prozess=$2 AND status='reserviert' AND dispatch_phase='reserved'
             AND werkzeug=$3 AND fingerabdruck=$4`,
          [actionId, lease.owner, ledgerTool, fingerprint],
        );
        if (marked.rowCount !== 1) throw Error("Dispatch reservation changed before handoff");
      }
      lease?.assertLive();
      return work({ actionId, owner: lease?.owner ?? "", assertLive: () => lease?.assertLive() });
    };
    if (tool !== "email_send") return withCoreLedger(tool, input, conversation, guarded, target, { log: logger });
    const key = fingerprint;
    const linked: Book = {
      offeneUnklare: async () => {
        if (mail?.legacy) {
          const priorMail = await target.offeneUnklare(tool, mail.legacy);
          if (priorMail) return priorMail;
        }
        return target.offeneUnklare(tool, key);
      },
      reserviere: () => target.reserviere(tool, key, conversation),
      schliesse: (id, status, result) => target.schliesse(id, status, result),
    };
    return withCoreLedger(tool, input, conversation, guarded, linked, { log: logger });
  };
  if (!book) {
    const order = effect ? { effect, tool, payload: JSON.stringify(input), approval } : undefined;
    return leases.run((lease) => invoke(sqlBook(lease, order), lease));
  }
  return invoke(book);
}

/** A rolling deploy may outlive the startup sweep. Mark and notify exactly once. */
export async function markOrphanedActions(): Promise<number> {
  const r = await pool.query(
    `WITH abandoned AS (
      SELECT w.id, CASE
        WHEN w.werkzeug='email_send' AND d.erledigt AND d.ergebnis<>'' AND d.ergebnis<>'reviewed'
          THEN d.ergebnis
        WHEN w.werkzeug='mcp_call' AND t.outcome='applied' AND t.proof_ref IS NOT NULL
          THEN jsonb_build_object('status','applied','reference',t.proof_ref)::text
      END AS receipt
      FROM lukas_aktionen w
      LEFT JOIN lukas_versand d ON d.art='email' AND d.action_id=w.id AND d.fingerabdruck=w.fingerabdruck
      LEFT JOIN lukas_action_attempts t ON t.action_id=w.id
      WHERE w.status='reserviert' AND ($1::text IS NULL OR w.prozess IS DISTINCT FROM $1) AND
        CASE WHEN w.prozess LIKE 'v2:%' THEN pg_try_advisory_xact_lock(hashtextextended(w.prozess, 73))
             ELSE w.updated_at < now() - interval '1 hour' END
      FOR UPDATE OF w SKIP LOCKED
    ), recovered AS (
      UPDATE lukas_aktionen w SET status=CASE WHEN a.receipt IS NOT NULL THEN 'erfolgreich'
        WHEN w.dispatch_phase='reserved' THEN 'fehlgeschlagen' ELSE 'unklar' END,
        ergebnis=coalesce(a.receipt, CASE WHEN w.dispatch_phase='reserved' THEN 'Stopped before handoff.'
          ELSE 'Prozess wurde waehrend der Aktion beendet. Stand beim Gegenueber pruefen.' END),
        updated_at=now() FROM abandoned a WHERE w.id=a.id AND w.status='reserviert'
      RETURNING w.id,w.werkzeug,w.status
    ), generic AS (
      INSERT INTO lukas_meldungen (betreff, text, dringend)
      SELECT 'Aktion ' || id || ' unklar', 'Die Aktion ' || werkzeug || ' wurde unterbrochen. Bitte Stand pruefen und im Dashboard als geklaert markieren.', true
      FROM recovered r WHERE status='unklar' AND (
        werkzeug<>'send_sms' OR NOT EXISTS (
          SELECT 1 FROM lukas_sms s WHERE s.action_id=r.id AND s.richtung='raus'
        )
      ) RETURNING id
    ) SELECT id FROM recovered WHERE status='unklar'`,
    [leases.activeOwner()],
  );
  // Commit the hold before repairing linked messages. A broken notification
  // must never roll back an uncertain action or cause another dispatch.
  try {
    const { recoverSmsAlerts } = await import("./sms-delivery");
    const { failed } = await recoverSmsAlerts();
    if (failed) logger.warn({ count: failed }, "Some SMS alerts still need recovery");
  } catch {
    logger.warn("SMS alerts could not be checked");
  }
  return r.rowCount ?? 0;
}

export async function listActions(status?: string, limit = 50) {
  const q = db.select().from(actionsTable);
  const rows = await (status ? q.where(eq(actionsTable.status, status)) : q)
    .orderBy(desc(actionsTable.id))
    .limit(Math.min(Math.max(limit, 1), 200));
  const ids = rows.filter((row) => row.status === "unklar").map((row) => row.id);
  if (!ids.length) return rows;
  const smsActions = rows.filter((row) => row.status === "unklar" && row.werkzeug === "send_sms")
    .map((row) => row.id);
  const links = new Map<number, number>();
  if (smsActions.length) {
    const records = await pool.query<{ action_id: number; id: number }>(
      `SELECT action_id, id FROM lukas_sms WHERE action_id=ANY($1::int[]) AND richtung='raus'`,
      [smsActions],
    );
    for (const sms of records.rows) links.set(sms.action_id, sms.id);
  }
  const allowed = new Set<number>();
  if (process.env.LUKAS_PURCHASE_ADAPTER) {
    const eligible = await pool.query<{ action_id: number }>(
      `SELECT t.action_id FROM lukas_action_attempts t
      JOIN lukas_action_intents i ON i.id=t.intent_id
      WHERE t.action_id=ANY($1::int[]) AND i.contract_hash IS NOT NULL AND t.outcome='pending'
        AND t.lookups<3 AND t.created_at>=now()-interval '24 hours'`,
      [ids],
    );
    for (const item of eligible.rows) allowed.add(item.action_id);
  }
  return rows.map((row) => {
    if (row.werkzeug === "send_sms" && row.status === "unklar") {
      // The review list only needs the reference. Never expose a raw SMS
      // receipt (including its phone number) in the dashboard's action list.
      return { ...row, ergebnis: "", smsId: links.get(row.id) ?? null };
    }
    return allowed.has(row.id) ? { ...row, canCheckOrder: true } : row;
  });
}

/** Undefined is a normal non-SMS review. Null means the operator explicitly
 * checked a historical or interrupted SMS without a linked provider record. */
export async function reviewOutcome(id: number, reviewedSmsId?: number | null) {
  const result = await pool.query<{ matched: boolean; done: boolean }>(
    `WITH pending AS (
      SELECT a.id FROM lukas_aktionen a
      WHERE a.id=$1 AND a.status='unklar' FOR UPDATE
    ), reviewed AS (
      UPDATE lukas_aktionen a SET status='geklaert', updated_at=now()
      FROM pending p
      WHERE a.id=p.id AND a.status='unklar' AND (
        (a.werkzeug<>'send_sms' AND NOT $2::boolean)
        OR (a.werkzeug='send_sms' AND $2::boolean AND (
          ($3::int IS NULL AND NOT EXISTS (SELECT 1 FROM lukas_sms s WHERE s.action_id=a.id))
          OR EXISTS (SELECT 1 FROM lukas_sms s WHERE s.action_id=a.id AND s.richtung='raus' AND s.id=$3)
        ))
      )
      RETURNING a.id, a.werkzeug, a.fingerabdruck, a.status
    ), released AS (
      UPDATE lukas_versand d SET erledigt=true, ergebnis='reviewed', created_at=now()
      FROM reviewed a WHERE a.status='geklaert' AND a.werkzeug='email_send' AND d.art='email'
      AND d.fingerabdruck=a.fingerabdruck AND NOT d.erledigt
    ) SELECT EXISTS (SELECT 1 FROM pending) AS matched,
      EXISTS (SELECT 1 FROM reviewed WHERE id=$1 AND status='geklaert') AS done`,
    [id, reviewedSmsId !== undefined, reviewedSmsId ?? null],
  );
  return result.rows[0]?.done ? "reviewed" : result.rows[0]?.matched ? "conflict" : "missing";
}

export async function clarifyAction(id: number, reviewedSmsId?: number | null): Promise<boolean> {
  return (await reviewOutcome(id, reviewedSmsId)) === "reviewed";
}

// Preserve the existing module API for consumers.
export { needsActionLedger as brauchtAktionsbuch };
export { PROCESS as PROZESS };
export { withActionLedger as mitAktionsbuch };
export { markOrphanedActions as markiereVerwaisteAktionen };
export { listActions as listeAktionen };
export { clarifyAction as klaereAktion };

// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// The agent proposes an action. Only the person whose access it uses can
// authorize it. The shared ledger reserves that exact proposal and holds
// uncertain outcomes for review before any repeat. ClickUp writes are
// restricted to the configured task lists.
import { guardConnectorData } from "../../lib/lukas-core/src/agent/outbound-data.mjs";
import { createHash, randomUUID } from "node:crypto";

export const PROCESS = randomUUID();

export const schema = `
CREATE TABLE IF NOT EXISTS enterprise_actions (
  id bigserial PRIMARY KEY,
  user_id text NOT NULL REFERENCES enterprise_users(id) ON DELETE CASCADE,
  agent text NOT NULL,
  kind text NOT NULL,
  payload jsonb NOT NULL,
  fingerprint text,
  status text NOT NULL DEFAULT 'vorgeschlagen'
    CHECK (status IN ('vorgeschlagen','abgelehnt','reserviert','erfolgreich','fehlgeschlagen','unklar','geklaert')),
  result text,
  process text,
  decided_by text,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS enterprise_actions_user ON enterprise_actions(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS enterprise_actions_fp ON enterprise_actions(kind, fingerprint) WHERE status IN ('reserviert','unklar');
ALTER TABLE enterprise_actions
  ADD COLUMN IF NOT EXISTS intent_id uuid NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS provider_key uuid NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS attempt_id uuid,
  ADD COLUMN IF NOT EXISTS dispatch_phase text,
  ADD COLUMN IF NOT EXISTS receipt jsonb,
  ADD COLUMN IF NOT EXISTS payload_hash text;
CREATE UNIQUE INDEX IF NOT EXISTS enterprise_intent_id ON enterprise_actions(intent_id);
CREATE UNIQUE INDEX IF NOT EXISTS enterprise_attempt_id ON enterprise_actions(attempt_id);
CREATE UNIQUE INDEX IF NOT EXISTS enterprise_provider_key ON enterprise_actions(provider_key);
`;

// All currently supported fields are scalar. Bind each proposal to its
// installation-local UUID, principal, connector and full validated payload.
function proposalHash(intent, principal, agent, kind, payload) {
  const fields = Object.keys(payload).sort().map(key => [key, payload[key]]);
  return createHash("sha256").update(JSON.stringify([intent,principal,agent,kind,fields])).digest("hex");
}

const text = (v, max) => (typeof v === "string" ? v.trim() : "").slice(0, max);

/** Suggestion tools per agent. */
import { permit } from "./connector-contract.mjs";

export const KINDS = {
  clickup_task: {
    agent: "project",
    tool: {
      name: "propose_clickup_task",
      description:
        "Schlägt vor, eine ClickUp-Aufgabe anzulegen. Legt nichts an: die Person muss den Vorschlag unter Freigaben bestätigen.",
      parameters: {
        type: "object",
        properties: {
          list_id: { type: "string", description: "ID einer freigegebenen ClickUp-Liste" },
          name: { type: "string", description: "Titel der Aufgabe, höchstens 200 Zeichen" },
          description: { type: "string", description: "Beschreibung, höchstens 4000 Zeichen" },
          due_date: { type: "string", description: "Fälligkeit als Datum JJJJ-MM-TT (optional)" },
        },
        required: ["list_id", "name"],
        additionalProperties: false,
      },
    },
    /** Check and normalize; throw at anything that doesn’t fit. */
    validate(args, config) {
      permit("createTask");
      const lists = String(config.ENTERPRISE_CLICKUP_LIST_IDS || "")
        .split(",").map((x) => x.trim()).filter(Boolean);
      if (!args || typeof args !== "object" || Array.isArray(args)) throw Error("Ungültige Aktion");
      if (typeof args.list_id !== "string" || args.list_id.length > 22) throw Error("Liste nicht freigegeben");
      if ("description" in args && typeof args.description !== "string") throw Error("Beschreibung ungültig");
      if ("due_date" in args && (typeof args.due_date !== "string" || args.due_date.length !== 10)) throw Error("Datum ungültig");
      const list = text(args.list_id, 22);
      if (!/^\d{1,22}$/.test(list) || !lists.includes(list)) throw Error("Liste nicht freigegeben");
      const name = text(args.name, 201);
      if (!name || name.length > 200) throw Error("Titel fehlt oder ist zu lang");
      const description = text(args.description, 4001);
      if (description.length > 4000) throw Error("Beschreibung zu lang");
      const due = text(args.due_date, 10);
      if (due && (!/^\d{4}-\d{2}-\d{2}$/.test(due) || Number.isNaN(Date.parse(due + "T12:00:00Z")) || new Date(due + "T12:00:00Z").toISOString().slice(0, 10) !== due))
        throw Error("Datum ungültig");
      for (const k of Object.keys(args))
        if (!["list_id", "name", "description", "due_date"].includes(k)) throw Error("Unbekanntes Feld " + k.slice(0, 30));
      guardConnectorData({name, description});
      return { list_id: list, name, ...(description ? { description } : {}), ...(due ? { due_date: due } : {}) };
    },
    summary: (p) => `ClickUp-Aufgabe „${p.name}“ in Liste ${p.list_id}` + (p.due_date ? `, fällig ${p.due_date}` : ""),
    async execute(p, config, fetcher = fetch) {
      permit("createTask");
      p = KINDS.clickup_task.validate(p, config);
      if (!config.ENTERPRISE_CLICKUP_TOKEN) throw Error("ClickUp ist nicht verbunden");
      const init = {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(15000),
        headers: { Authorization: config.ENTERPRISE_CLICKUP_TOKEN, "content-type": "application/json" },
        body: JSON.stringify({
          name: p.name,
          ...(p.description ? { description: p.description } : {}),
          ...(p.due_date ? { due_date: Date.parse(p.due_date + "T12:00:00Z"), due_date_time: false } : {}),
        }),
      };
      // The service may already have applied this request. A transport
      // exception is never evidence that a retry is safe.
      let r;
      try {
        r = await fetcher("https://api.clickup.com/api/v2/list/" + p.list_id + "/task", init);
      } catch {
        return JSON.stringify({ status:"unklar", detail:"ClickUp did not confirm the handoff." });
      }
      if (!Number.isInteger(r?.status) || r.status < 200 || (r.status >= 300 && r.status < 400))
        return JSON.stringify({ status:"unklar", detail:"Invalid ClickUp response." });
      // A 5xx response can come after creation: then the outcome is unclear.
      if (r.status >= 500 || r.status === 408 || r.status === 202)
        return JSON.stringify({ status: "unklar", detail: "ClickUp antwortete mit " + r.status });
      if (!r.ok) return JSON.stringify({ status: "fehlgeschlagen", detail: "ClickUp lehnte ab (" + r.status + ")" });
      let data;
      try { data = await r.json(); } catch { data = undefined; }
      // A partial response or contradictory envelope may still follow a write.
      // Preserve the uncertain state so the action book prevents blind retries.
      if (![200, 201].includes(r.status) || data?.ok === false || data?.success === false ||
          (Array.isArray(data?.errors) && data.errors.length > 0) ||
          typeof data?.id !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(data.id) ||
          (data.list !== undefined && String(data.list?.id) !== p.list_id) ||
          (data.name !== undefined && data.name !== p.name) || data.err || data.error)
        return JSON.stringify({status:"unklar",detail:"Missing or conflicting ClickUp confirmation."});
      return JSON.stringify({status:"erfolgreich", id:data.id, url:"https://app.clickup.com/t/" + data.id});
    },
  },
};

export const kindForAgent = (agent) => Object.entries(KINDS).find(([, k]) => k.agent === agent)?.[0] ?? null;

/**
 * @param q        (sql, args) => Promise
 * @param connect  () => Promise<pg client> for reserving an action under a lock
 * @param core     Runtime action ledger and lease functions
 */
export function createActions({ q, connect, core, fetcher }) {
  const leases = core.createActionLease(PROCESS,connect);
  // Bind one contract at setup. Never retry a failed dispatch against a
  // second ledger. Older recovery tools still supply the original callback.
  const recordAction = core.withActionLedger === undefined
    ? (kind, input, id, work, store, opts) => core.mitAktionsbuch(
        kind, input, id, work,
        { offeneUnklare: store.findUnresolved, reserviere: store.reserve, schliesse: store.complete },
        { klaerer: opts.resolver, ort: opts.reviewLocation },
      )
    : core.withActionLedger.bind(core);
  async function propose(user, agent, kind, args, config) {
    const k = KINDS[kind];
    if (!k || k.agent !== agent) throw Error("Aktion nicht erlaubt");
    const payload = k.validate(args, config);
    const open = (await q(
      "SELECT count(*)::int n FROM enterprise_actions WHERE user_id=$1 AND status='vorgeschlagen'", [user.id],
    )).rows[0].n;
    if (open >= 20) throw Error("Zu viele offene Vorschläge");
    const intent = randomUUID();
    const row = (await q(
      "INSERT INTO enterprise_actions(user_id,agent,kind,payload,intent_id,payload_hash) VALUES($1,$2,$3,$4,$5,$6) RETURNING id",
      [user.id, agent, kind, JSON.stringify(payload), intent, proposalHash(intent,user.id,agent,kind,payload)],
    )).rows[0];
    return { id: Number(row.id), summary: k.summary(payload) };
  }

  /** Reserve only the approved proposal in enterprise_actions. */
  const actionStore = (proposal,lease,attempt,checkAccess) => ({
    async findUnresolved(kind, fp) {
      return (await q(
        "SELECT id FROM enterprise_actions WHERE kind=$1 AND fingerprint=$2 AND status='unklar' LIMIT 1", [kind, fp],
      )).rows;
    },
    async reserve(kind, fp) {
      const c = await connect();
      let discard = false;
      try {
        await c.query("BEGIN");
        await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", ["enterprise-aktion:" + fp]);
        if (!(await checkAccess(c,proposal.agent))) {
          await c.query("ROLLBACK");
          return null;
        }
        const r = await c.query(
          `UPDATE enterprise_actions SET status='reserviert', fingerprint=$2, process=$3, updated_at=now(), dispatch_phase='reserved',
                  decided_by=$5, decided_at=now(), attempt_id=$11
           WHERE id=$1 AND status='vorgeschlagen' AND attempt_id IS NULL
             AND created_at>clock_timestamp()-interval '24 hours'
             AND kind=$4 AND user_id=$5 AND agent=$6 AND intent_id=$7 AND payload=$8::jsonb
             AND payload_hash=$9 AND provider_key=$10
             AND NOT EXISTS (SELECT 1 FROM enterprise_actions WHERE kind=$4 AND fingerprint=$2 AND status IN ('reserviert','unklar'))
           RETURNING id`,
          [proposal.id, fp, lease.owner, kind, proposal.user_id, proposal.agent, proposal.intent_id,
            JSON.stringify(proposal.payload), proposal.payload_hash, proposal.provider_key, attempt],
        );
        await c.query("COMMIT");
        return r.rows[0] ? Number(r.rows[0].id) : null;
      } catch (e) {
        try { await c.query("ROLLBACK"); } catch { discard = true; }
        throw e;
      } finally {
        c.release(discard);
      }
    },
    async complete(id, status, resultValue) {
      let receipt=null;
      if (status==="erfolgreich") {
        const proof=JSON.parse(resultValue);
        if (proposal.kind!=="clickup_task" || proof.status!=="erfolgreich" ||
            typeof proof.id!=="string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(proof.id))
          throw Error("No matching provider receipt");
        receipt={version:1,kind:"clickup",status:"applied",task:proposal.intent_id,
          step:attempt,actor:proposal.user_id,inputVersion:proposal.payload_hash,
          destination:proposal.payload.list_id,reference:proof.id,observedAt:Date.now()};
      }
      const saved = await q(
        `UPDATE enterprise_actions SET status=$2, result=$3, receipt=$6::jsonb, updated_at=now()
         WHERE id=$1 AND status='reserviert' AND process=$4 AND attempt_id=$5 AND intent_id=$7
           AND payload_hash=$8 AND user_id=$9 AND payload=$10::jsonb AND kind=$11 AND agent=$12`,
        [id, status, String(resultValue).slice(0, 2000), lease.owner,attempt,receipt ? JSON.stringify(receipt):null,
         proposal.intent_id,proposal.payload_hash,proposal.user_id,JSON.stringify(proposal.payload),proposal.kind,proposal.agent],
      );
      if (saved.rowCount !== 1) throw Error("Action no longer owned by this session");
    },
  });

  /** The proposer can approve. Management can reject. */
  async function decide(user, id, approve, access) {
    const row = (await q("SELECT *,created_at<=clock_timestamp()-interval '24 hours' AS expired FROM enterprise_actions WHERE id=$1", [id])).rows[0];
    if (!row) return { status: 404, error: "Unbekannte Aktion" };
    const own = row.user_id === user.id;
    if (!own && !(user.role === "owner" && !approve)) return { status: 403, error: "Nur die vorschlagende Person gibt frei" };
    if (row.status !== "vorgeschlagen") return { status: 409, error: "Bereits entschieden" };
    if (!approve) {
      const r = await q(
        "UPDATE enterprise_actions SET status='abgelehnt', decided_by=$2, decided_at=now(), updated_at=now() WHERE id=$1 AND status='vorgeschlagen'",
        [id, user.id],
      );
      return r.rowCount ? { status: 200, result: { status: "abgelehnt" } } : { status: 409, error: "Bereits entschieden" };
    }
    if (row.expired) return {status:409,error:"Dieser Vorschlag ist abgelaufen. Bitte vor dem Senden einen neuen Vorschlag prüfen."};
    const k = KINDS[row.kind];
    if (!k || !access.allowed(row.agent)) return { status: 403, error: "Kein Zugriff mehr auf diesen Agenten" };
    if (access.review !== undefined && access.review !== row.payload_hash)
      return { status:409, error:"Vorschlag geändert. Bitte die Freigabe erneut prüfen." };
    const config = await access.config(row.agent);
    // Re-examine: rights and lists may have changed since the proposal.
    let payload;
    try {
      payload = k.validate(row.payload, config);
    } catch (e) {
      return { status: 409, error: "Vorschlag passt nicht mehr: " + e.message };
    }
    if (proposalHash(row.intent_id,row.user_id,row.agent,row.kind,payload)!==row.payload_hash)
      return { status:409, error:"Vorschlag geändert. Bitte die Freigabe erneut prüfen." };
    const attempt=randomUUID();
    let revoked=false;
    const checkAccess=async (client,agent) => {
      revoked = access.authorize ? !(await access.authorize(client,agent)) : !access.allowed(agent);
      return !revoked;
    };
    let out;
    try {
      out = await leases.run(lease=>recordAction(
        row.kind, payload, id,
        async () => {
          lease.assertLive();
          // Close the gap between reservation and provider handoff. Hold the
          // user's current grant and policy revision only through the marker.
          const c = await connect();
          let discard = false;
          try {
            await c.query("BEGIN");
            if (!(await checkAccess(c, row.agent))) {
              await c.query("ROLLBACK");
              return JSON.stringify({ status: "blocked", reason: "Access revoked before dispatch" });
            }
            lease.assertLive();
            const marked = await c.query(
              `UPDATE enterprise_actions SET dispatch_phase='handed_off', updated_at=now()
               WHERE id=$1 AND status='reserviert' AND process=$2 AND attempt_id=$3 AND intent_id=$4
                 AND payload_hash=$5 AND user_id=$6 AND payload=$7::jsonb AND agent=$8 AND kind=$9
                 AND dispatch_phase='reserved' AND created_at>clock_timestamp()-interval '24 hours'`,
              [id,lease.owner,attempt,row.intent_id,row.payload_hash,row.user_id,JSON.stringify(payload),row.agent,row.kind],
            );
            if (marked.rowCount !== 1) throw Error("Dispatch reservation changed or expired");
            await c.query("COMMIT");
          } catch (e) {
            try { await c.query("ROLLBACK"); } catch { discard = true; }
            throw e;
          } finally {
            c.release(discard);
          }
          lease.assertLive();
          return k.execute(payload, config, fetcher);
        },
        actionStore(row,lease,attempt,checkAccess),
        { resolver: "der Geschäftsführung", reviewLocation: "unter Freigaben" },
      ));
    } catch (e) {
      // A failed or interrupted handoff must not trigger an automatic retry.
      out = "Fehler bei der Ausführung: " + String(e?.name ?? "Fehler");
    }
    if (revoked) return {status:403,error:"Kein Zugriff mehr auf diesen Agenten"};
    const now = (await q("SELECT status, result, attempt_id, payload, payload_hash, intent_id, user_id, agent, kind FROM enterprise_actions WHERE id=$1", [id])).rows[0];
    if (!now || (now.attempt_id !== attempt && now.status !== "vorgeschlagen") ||
        now.payload_hash !== row.payload_hash ||
        proposalHash(now.intent_id,now.user_id,now.agent,now.kind,now.payload)!==row.payload_hash)
      return {status:409,error:"Vorschlag geändert oder bereits entschieden."};
    return { status: 200, result: { status: now.status, detail: out } };
  }

  async function resolve(user, id) {
    if (user.role !== "owner") return { status: 403, error: "Nur Geschäftsführung" };
    const r = await q(
      "UPDATE enterprise_actions SET status='geklaert', updated_at=now() WHERE id=$1 AND status='unklar'", [id],
    );
    return r.rowCount ? { status: 200, result: { status: "geklaert" } } : { status: 409, error: "Nicht unklar" };
  }

  async function list(user) {
    const rows = (await q(
      `SELECT id,user_id,agent,kind,payload,status,result,decided_by,decided_at,created_at,intent_id,payload_hash FROM enterprise_actions
       WHERE $1::boolean OR user_id=$2 ORDER BY id DESC LIMIT 50`,
      [user.role === "owner", user.id],
    )).rows;
    // A legacy proposal is eligible only after its owner sees it again.
    // Bind exactly the snapshot returned to the dashboard. Never revive it.
    for (const row of rows) {
      if (row.user_id!==user.id || row.status!=="vorgeschlagen" || row.payload_hash!==null) continue;
      const digest=proposalHash(row.intent_id,row.user_id,row.agent,row.kind,row.payload);
      const sealed=await q(`UPDATE enterprise_actions SET payload_hash=$2 WHERE id=$1 AND payload_hash IS NULL
        AND status='vorgeschlagen' AND intent_id=$3 AND user_id=$4 AND agent=$5 AND kind=$6 AND payload=$7::jsonb`,
        [row.id,digest,row.intent_id,row.user_id,row.agent,row.kind,JSON.stringify(row.payload)]);
      if (sealed.rowCount===1) row.payload_hash=digest;
    }
    return rows.map(({intent_id,payload_hash,...r}) => ({
      ...r, id: Number(r.id), summary: KINDS[r.kind]?.summary(r.payload) ?? r.kind,
      ...(r.user_id===user.id && r.status==="vorgeschlagen" ? {review:payload_hash} : {}),
    }));
  }

  /** Skip active peers and drain pre-lease deployments before escalating. */
  async function orphaned() {
    return (await q(
      `UPDATE enterprise_actions SET
       status=CASE WHEN dispatch_phase='reserved' THEN 'fehlgeschlagen' ELSE 'unklar' END,
       result=CASE WHEN dispatch_phase='reserved' THEN 'Vor der Übergabe gestoppt.'
         ELSE 'Prozess wurde während der Aktion beendet. Stand in ClickUp prüfen.' END, updated_at=now()
       WHERE status='reserviert' AND ($1::text IS NULL OR process IS DISTINCT FROM $1) AND
       CASE WHEN process LIKE 'v2:%' THEN pg_try_advisory_xact_lock(hashtextextended(process, 73))
            ELSE updated_at < now() - interval '1 hour' END`,
      [leases.activeOwner()],
    )).rowCount;
  }

  return { propose, decide, resolve, list, orphaned };
}

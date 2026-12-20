// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Write actions with permission. An agent never does anything itself. He makes a suggestion (status
 * 'proposed') and is executed only when the person whose access is used releases it. The execution
 * runs through the action book from the common core: reserve before, then complete; an exit without
 * certainty ('unclear') blocks the same action until the management marks it as clarified. First
 * action: create a click-up task in one of the shared lists.
 */
import { randomUUID } from "node:crypto";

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
`;

const text = (v, max) => (typeof v === "string" ? v.trim() : "").slice(0, max);

/** Suggestion tools per agent. */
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
      return { list_id: list, name, ...(description ? { description } : {}), ...(due ? { due_date: due } : {}) };
    },
    summary: (p) => `ClickUp-Aufgabe „${p.name}“ in Liste ${p.list_id}` + (p.due_date ? `, fällig ${p.due_date}` : ""),
    async execute(p, config, fetcher = fetch) {
      if (!config.ENTERPRISE_CLICKUP_TOKEN) throw Error("ClickUp ist nicht verbunden");
      const r = await fetcher("https://api.clickup.com/api/v2/list/" + p.list_id + "/task", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(15000),
        headers: { Authorization: config.ENTERPRISE_CLICKUP_TOKEN, "content-type": "application/json" },
        body: JSON.stringify({
          name: p.name,
          ...(p.description ? { description: p.description } : {}),
          ...(p.due_date ? { due_date: Date.parse(p.due_date + "T12:00:00Z"), due_date_time: false } : {}),
        }),
      });
      // A 5xx response can come after creation: then the outcome is unclear.
      if (r.status >= 500) return JSON.stringify({ status: "unklar", detail: "ClickUp antwortete mit " + r.status });
      if (!r.ok) return JSON.stringify({ status: "fehlgeschlagen", detail: "ClickUp lehnte ab (" + r.status + ")" });
      const data = await r.json().catch(() => ({}));
      return JSON.stringify({ status: "erfolgreich", id: text(data.id, 100), url: text(data.url, 300) });
    },
  },
};

export const kindForAgent = (agent) => Object.entries(KINDS).find(([, k]) => k.agent === agent)?.[0] ?? null;

/**
 * @param q        (sql, args) => Promise
 * @param connect  () => Promise<pg client> for reserving an action under a lock
 * @param core     Runtime action ledger and fingerprint functions
 */
export function createActions({ q, connect, core, fetcher }) {
  const leases = core.createActionLease(PROCESS,connect);
  async function propose(user, agent, kind, args, config) {
    const k = KINDS[kind];
    if (!k || k.agent !== agent) throw Error("Aktion nicht erlaubt");
    const payload = k.validate(args, config);
    const open = (await q(
      "SELECT count(*)::int n FROM enterprise_actions WHERE user_id=$1 AND status='vorgeschlagen'", [user.id],
    )).rows[0].n;
    if (open >= 20) throw Error("Zu viele offene Vorschläge");
    const row = (await q(
      "INSERT INTO enterprise_actions(user_id,agent,kind,payload) VALUES($1,$2,$3,$4) RETURNING id",
      [user.id, agent, kind, JSON.stringify(payload)],
    )).rows[0];
    return { id: Number(row.id), summary: k.summary(payload) };
  }

  /** Book about enterprise_actions: reserves exactly the released proposal. */
  const book = (actionId,lease) => ({
    async offeneUnklare(kind, fp) {
      return (await q(
        "SELECT id FROM enterprise_actions WHERE kind=$1 AND fingerprint=$2 AND status='unklar' LIMIT 1", [kind, fp],
      )).rows;
    },
    async reserviere(kind, fp) {
      const c = await connect();
      let discard = false;
      try {
        await c.query("BEGIN");
        await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", ["enterprise-aktion:" + fp]);
        const r = await c.query(
          `UPDATE enterprise_actions SET status='reserviert', fingerprint=$2, process=$3, updated_at=now()
           WHERE id=$1 AND status='vorgeschlagen'
             AND NOT EXISTS (SELECT 1 FROM enterprise_actions WHERE kind=$4 AND fingerprint=$2 AND status IN ('reserviert','unklar'))
           RETURNING id`,
          [actionId, fp, lease.owner, kind],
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
    async schliesse(id, status, resultValue) {
      const saved = await q(
        "UPDATE enterprise_actions SET status=$2, result=$3, updated_at=now() WHERE id=$1 AND status='reserviert' AND process=$4",
        [id, status, String(resultValue).slice(0, 2000), lease.owner],
      );
      if (saved.rowCount !== 1) throw Error("Action no longer owned by this session");
    },
  });

  /** Only the proposer gives release; the management may also refuse. */
  async function decide(user, id, approve, access) {
    const row = (await q("SELECT * FROM enterprise_actions WHERE id=$1", [id])).rows[0];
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
    const k = KINDS[row.kind];
    if (!k || !access.allowed(row.agent)) return { status: 403, error: "Kein Zugriff mehr auf diesen Agenten" };
    const config = await access.config(row.agent);
    // Re-examine: rights and lists may have changed since the proposal.
    let payload;
    try {
      payload = k.validate(row.payload, config);
    } catch (e) {
      return { status: 409, error: "Vorschlag passt nicht mehr: " + e.message };
    }
    await q("UPDATE enterprise_actions SET decided_by=$2, decided_at=now() WHERE id=$1", [id, user.id]);
    let out;
    try {
      out = await leases.run(lease=>core.mitAktionsbuch(
        row.kind, payload, id,
        () => { lease.assertLive(); return k.execute(payload, config, fetcher); },
        book(id,lease),
        { klaerer: "der Geschäftsführung", ort: "unter Freigaben" },
      ));
    } catch (e) {
      // The book has already recorded the outcome (unclear or failed).
      out = "Fehler bei der Ausführung: " + String(e?.name ?? "Fehler");
    }
    const now = (await q("SELECT status, result FROM enterprise_actions WHERE id=$1", [id])).rows[0];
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
    return (await q(
      `SELECT id,user_id,agent,kind,payload,status,result,decided_by,decided_at,created_at FROM enterprise_actions
       WHERE $1::boolean OR user_id=$2 ORDER BY id DESC LIMIT 50`,
      [user.role === "owner", user.id],
    )).rows.map((r) => ({ ...r, id: Number(r.id), summary: KINDS[r.kind]?.summary(r.payload) ?? r.kind }));
  }

  /** Skip active peers and drain pre-lease deployments before escalating. */
  async function orphaned() {
    return (await q(
      `UPDATE enterprise_actions SET status='unklar', result='Prozess wurde während der Aktion beendet. Stand in ClickUp prüfen.', updated_at=now()
       WHERE status='reserviert' AND ($1::text IS NULL OR process IS DISTINCT FROM $1) AND
       CASE WHEN process LIKE 'v2:%' THEN pg_try_advisory_xact_lock(hashtextextended(process, 73))
            ELSE updated_at < now() - interval '1 hour' END`,
      [leases.activeOwner()],
    )).rowCount;
  }

  return { propose, decide, resolve, list, orphaned };
}

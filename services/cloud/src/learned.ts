// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { randomUUID } from "node:crypto";
import type pg from "pg";
import type { Express, Request, RequestHandler } from "express";
import { visible } from "./community";
import { inTransaction, type Db } from "./db";
import { clean, evidence, matchSkill, teach, type Lesson, type Skill, type Teacher } from "./learning";

const uuid = (s: unknown): s is string =>
  typeof s === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(s);
const editor = (row: Skill) => ({
  id: row.id,
  title: row.title,
  steps: row.items,
  trace: row.trace,
  keywords: row.keywords,
  sharedTitle: row.shared_title,
  sharedSteps: row.shared_items,
  imported: row.imported,
  automatic: !row.imported || row.automatic,
  confirmed: row.confirmed,
  revision: row.revision, evolve: row.evolve, approved: row.approved, occasions: row.occasions,
  scope: row.scope,
  token: row.token,
  note: row.note,
});
const cardFor = (row: Skill) => ({
  title: row.shared_title,
  steps: row.shared_items,
  token: row.token,
});
const validMessage = (id: number) => Number.isSafeInteger(id) && id > 0 && id <= 2147483647;
const html = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

type Draft = Lesson & {
  previous: string | null;
  oldToken: string | null;
  note: string;
};
type Ticket = { proof: string; fingerprint: string; draft: Draft | null };
const show = (draft: Draft, proof: string) => ({
  title: draft.title,
  steps: draft.items,
  trace: draft.trace,
  keywords: draft.keywords,
  previous: draft.previous,
  note: draft.note,
  proof,
});
export async function propose(pool: pg.Pool, account: string, message: number, de: boolean, manual: boolean, model: Teacher) {
  const data = await evidence(pool, account, message);
  if (!data || data === "oversize") return data;
  // A single producer across workers. The short lease survives network retries and expires on a crash.
  const proof = randomUUID();
  const claim = await pool.query(
    `INSERT INTO learning_drafts(account_id,message,proof,fingerprint,expires_at)
    VALUES($1,$2,$3,$4,now()+interval '2 minutes')
    ON CONFLICT(account_id,message) DO UPDATE SET proof=$3,fingerprint=$4,draft=NULL,expires_at=EXCLUDED.expires_at
    WHERE learning_drafts.expires_at<=now() OR learning_drafts.fingerprint<>$4
      OR ($5 AND learning_drafts.draft IS NULL AND learning_drafts.expires_at>now()+interval '3 minutes') RETURNING proof`,
    [account, message, proof, data.fingerprint, manual],
  );
  if (!claim.rowCount) {
    const {
      rows: [existing],
    } = await pool.query<Ticket>(
      "SELECT * FROM learning_drafts WHERE account_id=$1 AND message=$2 AND fingerprint=$3 AND expires_at>now()",
      [account, message, data.fingerprint],
    );
    return existing?.draft ? show(existing.draft, existing.proof) : undefined;
  }
  const task = data.history.filter((m) => m.role === "user").map((m) => m.text);
  const used = (await pool.query<Skill>(
    `SELECT s.* FROM skill_uses u JOIN learned_skills s ON s.id=u.skill
      WHERE u.message=$1 AND s.account_id=$2 AND u.revision=s.revision AND NOT s.imported`,[message,account])).rows[0];
  const prior = used ?? await matchSkill(pool, account, task.at(-1) ?? "", task.slice(0, -1).join("\n"), model, true);
  const lesson = await teach(account, data, prior?.imported ? undefined : prior, de, model).catch(() => undefined);
  if (!lesson) {
    // Reopening the same response must not keep paying for a negative decision.
    await pool.query("UPDATE learning_drafts SET expires_at=now()+interval '1 day' WHERE proof=$1", [proof]);
    return;
  }
  const {
    rows: [same],
  } = await pool.query<Skill>("SELECT * FROM learned_skills WHERE account_id=$1 AND lower(title)=lower($2)", [
    account,
    lesson.title,
  ]);
  if (same && (same.imported || same.id !== prior?.id)) return;
  if (same && same.items.join("\n") === lesson.items.join("\n")) return;
  const draft: Draft = {
    ...lesson,
    previous: same?.id ?? null,
    oldToken: same?.token ?? null,
    note: same?.note ?? "",
  };
  const saved = await pool.query(
    "UPDATE learning_drafts SET draft=$2, expires_at=now()+interval '30 minutes' WHERE proof=$1 AND expires_at>now()",
    [proof, JSON.stringify(draft)],
  );
  return saved.rowCount ? show(draft, proof) : undefined;
}

export async function commitDraft(pool:pg.Pool, a:string, msg:number, proof:string, note:string, automatic:boolean, background=false) {
    return inTransaction(pool, async (db) => {
      await db.query("SELECT id FROM accounts WHERE id=$1 FOR UPDATE", [a]);
      const {
        rows: [ticket],
      } = await db.query<Ticket>(
        `SELECT * FROM learning_drafts WHERE account_id=$1 AND message=$2
        AND proof=$3 AND expires_at>now() FOR UPDATE`,
        [a, msg, proof],
      );
      if (!ticket?.draft) return;
      if (automatic) {
        const active=await db.query("SELECT FROM accounts WHERE id=$1 AND stopped_at IS NULL", [a]);
        if(!active.rowCount) return;
        const eligible = await db.query(`SELECT s.id FROM learned_skills s JOIN skill_uses u
          ON u.skill=s.id AND u.revision=s.revision
          WHERE s.account_id=$1 AND s.id=$2 AND u.message=$3 AND s.evolve AND NOT s.imported
            AND s.scope='private' AND s.token IS NULL FOR UPDATE OF s`,[a,ticket.draft.previous,msg]);
        if (!eligible.rowCount) return;
      }
      if (background && !(await db.query("SELECT FROM desk_options WHERE person=$1 AND background FOR UPDATE",[a])).rowCount) return;
      const current = await evidence(db, a, msg);
      if (!current || current === "oversize" || current.fingerprint !== ticket.fingerprint) return;
      const d = ticket.draft;
      if (
        d.previous &&
        !(await db.query("SELECT id FROM learned_skills WHERE account_id=$1 AND id=$2 FOR UPDATE", [a, d.previous]))
          .rowCount
      )
        return;
      const { rows } = await db.query<Skill>(
        `INSERT INTO learned_skills(id,account_id,title,keywords,items,trace,shared_title,shared_items,source,note)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(account_id,lower(title)) DO UPDATE SET
          id=EXCLUDED.id,title=EXCLUDED.title,keywords=EXCLUDED.keywords,items=EXCLUDED.items,trace=EXCLUDED.trace,
          shared_title=EXCLUDED.shared_title,shared_items=EXCLUDED.shared_items,source=EXCLUDED.source,
          note=EXCLUDED.note,scope='private',token=NULL,saved_at=now()
          WHERE learned_skills.id=$11 AND learned_skills.token IS NOT DISTINCT FROM $12::uuid RETURNING *`,
        [
          randomUUID(),
          a,
          d.title,
          d.keywords,
          d.items,
          d.trace,
          d.shared_title,
          d.shared_items,
          msg,
          automatic ? d.note : note.trim(),
          d.previous,
          d.oldToken,
        ],
      );
      await db.query("DELETE FROM learning_drafts WHERE proof=$1", [proof]);
      return rows[0];
    });
}

const shareRoot = "/skills",
  root = "/api/cloud/learned";
const tokenOf = (req: Request) => String(req.params.token ?? "");
async function exposed(db: Db, key: string, viewer: string | null = null) {
  if (!uuid(key)) return;
  const row = (
    await db.query<Skill>(
      `SELECT shared_title,shared_items,token FROM learned_skills s WHERE token=$1 AND ${visible}`,
      [key,viewer],
    )
  ).rows[0];
  return row ? cardFor(row) : undefined;
}
export function sharePages(app: Express, pool: pg.Pool, limit: RequestHandler) {
  app.get(shareRoot + "/:token", limit, async (req, res) => {
    const card = await exposed(pool, tokenOf(req));
    if (!card) {
      res.sendStatus(404);
      return;
    }
    // Render the reviewed public projection as text only.
    res
      .set({
        "Content-Security-Policy":
          "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
        "X-Robots-Tag": "noindex, nofollow",
        "Referrer-Policy": "no-referrer",
        "Cache-Control": "no-store",
      })
      .type("html")
      .send(
        `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>L.U.K.A.S. · ${html(card.title)}</title><style>body{font:18px/1.5 system-ui;max-width:38em;margin:8vh auto;padding:1em;color:#182438}li{margin:1em 0}code{overflow-wrap:anywhere}</style><b>L.U.K.A.S. · Skill</b><h1>${html(card.title)}</h1><ol>${card.steps.map((x) => "<li>" + html(x) + "</li>").join("")}</ol><p>In L.U.K.A.S. → Skills → Link oder Code einfügen / Paste link or code</p><code>${card.token}</code>`,
      );
  });
}

export function learnedRoutes(
  app: Express,
  pool: pg.Pool,
  who: (req: Request) => string,
  german: (req: Request) => boolean,
  limit: RequestHandler,
  model: Teacher,
) {
  app.use(root, limit, async (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    const member = await pool.query("SELECT 1 FROM identities WHERE account_id=$1 LIMIT 1", [who(req)]);
    if (!member.rowCount) {
      res.sendStatus(403);
      return;
    }
    next();
  });
  // Separate from positive feedback and from the public gallery. Do not send
  // prompts, notes or workflow steps for local notification scheduling.
  app.get(root + "/routines", async (req, res) => {
    const { rows } = await pool.query(
      `SELECT s.id, s.title, s.revision, recent.uses
       FROM learned_skills s
       CROSS JOIN LATERAL (
         SELECT array_agg(history.created_at ORDER BY history.id DESC) AS uses
         FROM (
           SELECT m.id, m.created_at,
                  count(*) FILTER (WHERE m.rating=false) OVER (ORDER BY m.id DESC) AS negatives
           FROM skill_uses u
           JOIN messages m ON m.id=u.message
           JOIN conversations c ON c.id=m.conversation_id AND c.account_id=s.account_id
           WHERE u.skill=s.id AND u.revision=s.revision AND m.role='assistant'
             AND m.created_at >= now() - interval '60 days'
           ORDER BY m.id DESC LIMIT 60
         ) history
         WHERE history.negatives=0 HAVING count(*) >= 2
       ) recent
       WHERE s.account_id=$1
       ORDER BY recent.uses[1] DESC, s.id LIMIT 100`,
      [who(req)],
    );
    res.json(rows);
  });
  app.get(root, async (req, res) => {
    const { rows } = await pool.query<Skill>(
      `SELECT s.*, (SELECT count(*)::int FROM skill_uses u JOIN messages m ON m.id=u.message
        WHERE u.skill=s.id AND u.revision=s.revision AND m.rating=true) AS confirmed,
        ARRAY(SELECT m.created_at FROM skill_uses u JOIN messages m ON m.id=u.message
        WHERE u.skill=s.id AND m.rating=true ORDER BY m.id DESC LIMIT 12) AS occasions FROM learned_skills s WHERE account_id=$1 ORDER BY saved_at DESC`,
      [who(req)],
    );
    res.json(rows.map(editor));
  });
  app.post(root + "/suggest/:message", async (req, res) => {
    const message = Number(req.params.message);
    if (!validMessage(message) || !["auto", "review"].includes(req.body?.action)) {
      res.sendStatus(400);
      return;
    }
    const offer = await propose(pool, who(req), message, german(req), req.body.action === "review", model);
    if (offer === "oversize") {
      res.sendStatus(413);
      return;
    }
    if (offer?.previous && req.body.action==="auto" &&
        await commitDraft(pool,who(req),message,offer.proof,"",true)) {
      res.json({offer:null,updated:true});
      return;
    }
    res.json({ offer: offer ?? null });
  });
  app.post(root + "/save", async (req, res) => {
    const a = who(req),
      msg = Number(req.body?.message),
      note = req.body?.note ?? "",
      proof = req.body?.proof;
    if (
      !validMessage(msg) ||
      req.body?.action !== "save-private" ||
      !uuid(proof) ||
      (note !== "" && !clean(note, 600))
    ) {
      res.sendStatus(400);
      return;
    }
    const saved = await commitDraft(pool, a, msg, proof, note, false);
    if (!saved) {
      res.sendStatus(409);
      return;
    }
    res.json(editor(saved));
  });
  app.get(root + "/catalog", async (req, res) => {
    const { rows } = await pool.query<Skill>(
      `SELECT shared_title,shared_items,token FROM learned_skills s WHERE scope='public'
        AND ${visible}
        AND ($1::text='' OR strpos(lower(shared_title || ' ' || array_to_string(shared_items,' ')),lower($1))>0)
        ORDER BY saved_at DESC,id LIMIT 100`, [typeof req.query.q==="string"?req.query.q.trim().slice(0,100):"",who(req)],
    );
    res.json(rows.map(cardFor));
  });
  app.get(root + "/copy/:token", async (req, res) => {
    const card = await exposed(pool, tokenOf(req), who(req));
    if (!card) {
      res.sendStatus(404);
      return;
    }
    res.json(card);
  });
  app.post(root + "/copy/:token", async (req, res) => {
    const token = tokenOf(req);
    if (!uuid(token) || req.body?.action !== "import-private") {
      res.sendStatus(400);
      return;
    }
    // Deliberately never replace a recipient's existing workflow by importing a template.
    const { rows } = await pool.query<Skill>(
      `INSERT INTO learned_skills(id,account_id,title,items,keywords,shared_title,shared_items,imported)
      SELECT $1,$2,shared_title,shared_items,ARRAY[shared_title],shared_title,shared_items,true FROM learned_skills s
      WHERE token=$3 AND ${visible} AND account_id<>$2
      ON CONFLICT DO NOTHING RETURNING *`,
      [randomUUID(), who(req), token],
    );
    if (!rows.length) {
      res.sendStatus(409);
      return;
    }
    res.json(editor(rows[0]));
  });
  app.post(root + "/visibility/:id", async (req, res) => {
    const id = String(req.params.id),
      scope = req.body?.scope,
      old = req.body?.previous;
    if (
      !uuid(id) ||
      !["link", "public", "private"].includes(scope) ||
      !(old === "" || uuid(old)) ||
      req.body?.action !== "confirm-" + scope
    ) {
      res.sendStatus(400);
      return;
    }
    const { rows } = await pool.query<Skill>(
      `UPDATE learned_skills SET scope=$3,token=$4 WHERE id=$1 AND account_id=$2
      AND token IS NOT DISTINCT FROM $5::uuid
      AND ($3='private' OR (NOT EXISTS(SELECT FROM skill_suspensions WHERE creator=$2) AND NOT EXISTS(SELECT FROM desk_offers WHERE source=$1 AND paid) AND NOT EXISTS(SELECT FROM desk_installs i JOIN desk_offers o ON o.id=i.offer WHERE i.copy=$1 AND o.paid))) RETURNING *`,
      [id, who(req), scope, scope === "private" ? null : randomUUID(), old || null],
    );
    if (!rows.length) {
      res.sendStatus(409);
      return;
    }
    res.json(editor(rows[0]));
  });
  app.post(root + "/automatic/:id", async (req, res) => {
    const id = String(req.params.id),
      action = req.body?.action;
    if (!uuid(id) || (action !== "allow-suggestions" && action !== "manual-only")) {
      res.sendStatus(400);
      return;
    }
    const result = await pool.query(
      "UPDATE learned_skills SET automatic=$3 WHERE id=$1 AND account_id=$2 AND imported",
      [id, who(req), action === "allow-suggestions"],
    );
    res.sendStatus(result.rowCount ? 204 : 404);
  });
  app.delete(root + "/:id", async (req, res) => {
    const id = String(req.params.id);
    if (!uuid(id)) {
      res.sendStatus(400);
      return;
    }
    const result = await pool.query("DELETE FROM learned_skills WHERE id=$1 AND account_id=$2", [id, who(req)]);
    res.sendStatus(result.rowCount ? 204 : 404);
  });
}

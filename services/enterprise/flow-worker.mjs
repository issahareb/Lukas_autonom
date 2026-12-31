// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { runLimits, fitsDaily } from "./run-limits.mjs";
import { reviewEvidence } from "./review-evidence.mjs";
import { randomUUID } from "node:crypto";
import { allowed } from "./sources.mjs";
import {
  category,
  learned,
  checkDraft,
  pickReviewer,
  remember,
  reviewSchema,
} from "./dist/enterprise-runtime.mjs";

const schema =
  reviewSchema +
  `
CREATE TABLE IF NOT EXISTS enterprise_flow_jobs(
 id uuid PRIMARY KEY, user_id text NOT NULL REFERENCES enterprise_users ON DELETE CASCADE,
 version bigint NOT NULL, members text[] NOT NULL, task text NOT NULL, step int NOT NULL DEFAULT 0,
 replies jsonb NOT NULL DEFAULT '[]', evidence jsonb NOT NULL DEFAULT '[]',
 state text NOT NULL DEFAULT 'pending', claim uuid, started timestamptz,
 reviewer text, reason text, created_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS enterprise_one_flow ON enterprise_flow_jobs(user_id) WHERE state IN ('pending','busy');
CREATE INDEX IF NOT EXISTS enterprise_flow_queue ON enterprise_flow_jobs(state,created_at);`;
const scope = (j) => JSON.stringify([j.user_id, j.version, ...j.members]);
const channel = (j) => "flow-" + j.id + ":" + j.members.join(",");
const active = (j) => j.state === "pending" || j.state === "busy";
export async function workflows({
  limits = runLimits(),
  q,
  transaction,
  run,
  reserve,
  getUser,
  models,
  plugins,
  policy,
  pool,
  prefs,
  choices,
}) {
  await q(schema);
  async function access(j) {
    const user = await getUser(j.user_id);
    if (
      !user ||
      j.version !== (await policy()) ||
      !j.members.every((a) => allowed(user, a))
    )
      throw Error("Freigaben geändert");
    return user;
  }
  const reviewers = models.filter((x) => x.startsWith("openai:gpt-6"));
  async function remaining(user, members, replies = []) {
    const [settings, available] = await Promise.all([prefs(user.id), choices(user.id)]);
    // Check every remaining member before queuing or spending another turn.
    if (members.some(agent => settings[agent] !== "auto" && !available.includes(settings[agent])))
      return null;
    const used = [
      ...members.map((id) => settings[id]?.replace(/^own:/, "")),
      ...replies.map((r) => r.provider + ":" + r.model),
    ];
    return reviewers.filter((m) => !used.includes(m));
  }
  async function start(user, members, task) {
    if (typeof task !== "string" || !task.trim() || task.length > 2000)
      throw Error("Auftrag prüfen");
    const id = randomUUID(),
      version = await policy();
    const links = await plugins.view(user);
    if (
      !members.every(
        (a) => allowed(user, a) && (!links[a] || links[a].configured),
      )
    )
      throw Error("Verbindung fehlt");
    const reviewModels = await remaining(user, members);
    if (!reviewModels) return { error: "Modell nicht mehr verfügbar. Bitte Modellwahl prüfen." };
    if (!reviewModels.length)
      return {
        error:
          "Für die unabhängige Prüfung muss ein enthaltenes Modell frei bleiben. Bitte ändere die Modellwahl eines Agenten.",
      };
    const needed = members.length + 1;
    const {
      rows: [size],
    } = await q(
      "SELECT count(*)::int AS total,count(*) FILTER(WHERE user_id=$1)::int AS own FROM enterprise_runs WHERE created_at>=current_date",
      [user.id],
    );
    if (!fitsDaily(limits, size, needed))
      return {
        error:
          "Für die Agenten und die unabhängige Prüfung reicht das Tagesbudget nicht.",
      };
    const created = await q(
      "INSERT INTO enterprise_flow_jobs(id,user_id,version,members,task) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING",
      [id, user.id, version, members, task],
    );
    if (!created.rowCount)
      return {
        error:
          "Ein Ablauf arbeitet bereits. Im Cockpit kannst Du den Stand abrufen.",
      };
    await q("SELECT pg_notify('enterprise_flow_ready','wake')");
    void wake();
    return { id, state: "pending" };
  }
  async function status(user, id) {
    const {
      rows: [j],
    } = await q(
      `SELECT * FROM enterprise_flow_jobs WHERE user_id=$1 AND version=(SELECT version FROM enterprise_policy WHERE id=1) AND ($2::uuid IS NULL OR id=$2) AND created_at>now()-interval '24 hours' ORDER BY created_at DESC LIMIT 1`,
      [user.id, id ?? null],
    );
    if (!j) return null;
    await access(j);
    const base = {
      id: j.id,
      state: j.state,
      step: j.step,
      total: j.members.length,
    };
    if (active(j)) return base;
    if (j.state !== "approved")
      return {
        ...base,
        error:
          j.state === "blocked"
            ? "Die unabhängige Prüfung hat das Ergebnis nicht bestätigt."
            : "Unterbrochen oder nicht überprüfbar. Bitte den Verlauf vor einem neuen Auftrag prüfen.",
      };
    return {
      ...base,
      reviewer: j.reviewer,
      replies: j.replies,
      answer: j.replies
        .map((r) => r.agent + " · " + r.model + "\n" + r.answer)
        .join("\n\n"),
    };
  }
  async function tick() {
    const claim = randomUUID();
    const {
      rows: [j],
    } = await q(
      `UPDATE enterprise_flow_jobs SET state='busy',started=now(),claim=$1
 WHERE id=(SELECT id FROM enterprise_flow_jobs WHERE state='pending' ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`,
      [claim],
    );
    if (!j) return false;
    let runId;
    try {
      const user = await access(j);
      const kind = category(j.task);
      if (j.step < j.members.length) {
        const routine = await learned(q, scope(j), kind);
        const free = await remaining(user, j.members.slice(j.step), j.replies);
        if (!free?.length) throw Error("Reviewer unavailable");
        const result = await run(
          user,
          j.members[j.step],
          j.task,
          "auto",
          channel(j),
          j.members,
          j.version,
          j.step === 0,
          {
            except: free.length === 1 ? free[0] : undefined,
            routine,
            save: async (c, r, evidence) => {
              const saved = await c.query(
                `UPDATE enterprise_flow_jobs SET state='pending',step=step+1,replies=replies||$3::jsonb,evidence=evidence||$4::jsonb,claim=null WHERE id=$1 AND claim=$2 AND state='busy'`,
                [j.id, claim, JSON.stringify([r]), JSON.stringify(evidence)],
              );
              if (!saved.rowCount) throw Error("Claim expired");
            },
          },
        );
        if (result.error) throw Error("Agent failed");
        return true;
      }
      const authors = j.replies.map((r) => r.provider + ":" + r.model);
      const permitted = authors.some((a) => a.startsWith("local:"))
        ? []
        : reviewers;
      const reviewer = await pickReviewer(
        q,
        scope(j),
        kind,
        permitted,
        authors,
      );
      const draft = j.replies.map((r) => r.answer).join("\n");
      if (draft.length > 12000) throw Error("Review too large");
      const evidence = reviewEvidence(j.evidence);
      runId = await reserve(user, "supervisor", channel(j));
      await access(j);
      const r = await checkDraft({
        reviewer,
        task: j.task,
        draft,
        evidence,
        record: async (usage) => {
          await q("UPDATE enterprise_runs SET model=$2,usage=$3 WHERE id=$1", [
            runId,
            reviewer,
            usage,
          ]);
        },
      });
      await access(j);
      await transaction(async (c) => {
        const v = (
          await c.query(
            "SELECT version FROM enterprise_policy WHERE id=1 FOR SHARE",
          )
        ).rows[0].version;
        if (v !== j.version) throw Error("Policy changed");
        const done = await c.query(
          "UPDATE enterprise_flow_jobs SET state=$3,claim=null,task='',evidence='[]',reviewer=$4,reason=$5,replies=CASE WHEN $3='approved' THEN replies ELSE '[]' END WHERE id=$1 AND claim=$2 AND state='busy'",
          [j.id, claim, r.pass ? "approved" : "blocked", reviewer, r.reason],
        );
        if (!done.rowCount) throw Error("Claim lost");
        await remember(c.query.bind(c), scope(j), j.id, kind, r);
        await c.query(
          "UPDATE enterprise_runs SET status=$2,finished_at=now() WHERE id=$1",
          [runId, r.pass ? "completed" : "blocked"],
        );
        await c.query(
          "DELETE FROM enterprise_history WHERE user_id=$1 AND channel=$2",
          [j.user_id, channel(j)],
        );
      });
    } catch {
      if (runId)
        await q(
          "UPDATE enterprise_runs SET status='failed',finished_at=now() WHERE id=$1",
          [runId],
        );
      await q(
        "UPDATE enterprise_flow_jobs SET state='uncertain',task='',replies='[]',evidence='[]' WHERE id=$1 AND claim=$2 AND state='busy'",
        [j.id, claim],
      );
      await q(
        "DELETE FROM enterprise_history WHERE user_id=$1 AND channel=$2",
        [j.user_id, channel(j)],
      );
    }
    return true;
  }
  let working = false,
    again = false;
  async function wake() {
    if (working) {
      again = true;
      return;
    }
    working = true;
    try {
      do {
        again = false;
        while (await tick()) {}
      } while (again);
    } catch {
      console.warn("Workflow queue unavailable");
    } finally {
      working = false;
    }
  }
  let connection;
  function listen() {
    pool
      .connect()
      .then(async (c) => {
        connection = c;
        c.once("error", () => {
          if (connection === c) {
            connection = null;
            c.release(true);
          }
        });
        c.on("notification", () => void wake());
        await c.query("LISTEN enterprise_flow_ready");
      })
      .catch(() => console.warn("Workflow polling active"));
    setInterval(() => void wake(), 5000).unref();
    const clean = async () => {
      await q(
        "UPDATE enterprise_flow_jobs SET state='uncertain',task='',replies='[]',evidence='[]' WHERE state='busy' AND started<now()-interval '5 minutes'",
      );
      await q(
        "DELETE FROM enterprise_flow_jobs WHERE created_at<now()-interval '24 hours' OR version<>(SELECT version FROM enterprise_policy WHERE id=1)",
      );
      await q(
        "DELETE FROM enterprise_history h WHERE left(channel,5)='flow-' AND NOT EXISTS(SELECT FROM enterprise_flow_jobs j WHERE j.user_id=h.user_id AND j.state IN ('pending','busy') AND left(h.channel,41)='flow-'||j.id::text)",
      );
    };
    setInterval(() => clean().catch(() => {}), 60000).unref();
    void wake();
  }
  return {
    start,
    status,
    listen,
    close() {
      connection?.release(true);
      connection = null;
    },
  };
}

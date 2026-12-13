import {
  reviewSchema,
  checkDraft,
  learned,
  category,
  remember,
  pickReviewer,
} from "./dist/enterprise-runtime.mjs";
import { checkCapacity } from "./maintenance.mjs";

export const enabled = process.env.ENTERPRISE_SUPERVISION === "true";
export const schema =
  reviewSchema +
  `
CREATE TABLE IF NOT EXISTS enterprise_checkpoints(
 job uuid PRIMARY KEY REFERENCES enterprise_jobs ON DELETE CASCADE,
 run_id text NOT NULL REFERENCES enterprise_runs ON DELETE CASCADE,
 draft jsonb NOT NULL,
 phase text NOT NULL DEFAULT 'ready' CHECK(phase IN ('ready','reviewing','approved','blocked','sending')),
 created_at timestamptz NOT NULL DEFAULT now());`;
const scope = (j) => JSON.stringify([j.user_id, j.version, j.agent]);
export const required = (j) =>
  !!(
    j.criterion ||
    j.priority >= 2 ||
    j.agent === "orchestrator" ||
    /analys|vergleich|berechn|risik|strategie|mehrstufig|prüfe/i.test(j.query)
  );
export const hint = (q, j) =>
  enabled && required(j) ? learned(q, scope(j), category(j.query)) : "";

export async function checkpoint(c, j, id, result) {
  if (
    !(
      await c.query(
        "SELECT FROM enterprise_jobs WHERE id=$1 AND run_id=$2 AND state='running' AND attempts=$3 AND lease>now() AND (deadline IS NULL OR deadline>now()) FOR UPDATE",
        [j.id, id, j.attempts],
      )
    ).rowCount
  )
    throw Error("Lease expired");
  await c.query(
    "INSERT INTO enterprise_checkpoints(job,run_id,draft) VALUES($1,$2,$3)",
    [
      j.id,
      id,
      JSON.stringify({
        id,
        answer: result.answer,
        tokens: result.tokens,
        rounds: result.rounds,
        model: result.provider + ":" + result.model,
      }),
    ],
  );
}
export async function transition(q, j, from, to) {
  const r = await q(
    `UPDATE enterprise_checkpoints c SET phase=$4 FROM enterprise_jobs j,enterprise_users u
 WHERE c.job=j.id AND c.run_id=j.run_id AND j.id=$1 AND j.attempts=$2 AND c.phase=$3 AND j.state='running'
 AND j.lease>now() AND (j.deadline IS NULL OR j.deadline>now()) AND u.id=j.user_id AND u.active
 AND u.expires_at>now() AND u.policy_version=j.version AND j.agent=ANY(u.agents)
 AND NOT (SELECT paused FROM enterprise_control) RETURNING c.job`,
    [j.id, j.attempts, from, to],
  );
  if (!r.rowCount) throw Error("Task no longer active");
}
export async function supervise(
  { q, transaction, models, limits, workspace },
  j,
  r,
) {
  const kind = category(j.query);
  const authors = (
    await q(
      "SELECT DISTINCT operation FROM enterprise_steps WHERE run_id=$1 AND status='received'",
      [r.id],
    )
  ).rows.map((x) => x.operation);
  if (!authors.length || !r.tokens || r.rounds >= limits.maxModelRounds)
    throw Error("Review budget unavailable");
  const profile = (
    await q("SELECT models,rounds FROM enterprise_agents WHERE id=$1", [
      j.agent,
    ])
  ).rows[0];
  const permitted = (process.env.ENTERPRISE_REVIEW_MODELS || "")
    .split(",")
    .map((x) => x.trim())
    .filter(
      (x) =>
        models.includes(x) &&
        (!profile || profile.models.includes(x)) &&
        (!models[0].startsWith("local:") || x.startsWith("local:")) &&
        (!authors.some((a) => a.startsWith("local:")) ||
          x.startsWith("local:")),
    );
  if (profile && r.rounds >= profile.rounds) throw Error("Agent budget");
  const reviewer = await pickReviewer(q, scope(j), kind, permitted, authors);
  const evidence = JSON.stringify(
    (
      await q(
        "SELECT source,revision FROM enterprise_run_sources WHERE run_id=$1 ORDER BY source LIMIT 20",
        [r.id],
      )
    ).rows,
  );
  const used = r.tokens.rein + r.tokens.raus;
  if (
    !Number.isSafeInteger(used) ||
    used + Buffer.byteLength(j.query + r.answer + evidence) + 1600 >
      limits.tokensPerRun
  )
    throw Error("Token budget");
  await checkCapacity(q, j.agent);
  if (!(await workspace())) throw Error("Workspace expired");
  await transition(q, j, "ready", "reviewing");
  const review = await checkDraft({
    task: j.query,
    draft: r.answer,
    reviewer,
    evidence: "Quellenverweise, keine Volltexte: " + evidence,
    record: async (usage) => {
      await q(
        "INSERT INTO enterprise_steps(run_id,agent,operation,status,usage) VALUES($1,$2,$3,'received',$4)",
        [r.id, j.agent, reviewer, usage],
      );
    },
  });
  await transaction(async (c) => {
    const query = c.query.bind(c);
    await transition(
      query,
      j,
      "reviewing",
      review.pass ? "approved" : "blocked",
    );
    await remember(query, scope(j), j.id, kind, review);
  });
  return review.pass;
}

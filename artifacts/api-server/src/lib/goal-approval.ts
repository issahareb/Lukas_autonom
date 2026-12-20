// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import type { PlannedGoal } from "@workspace/lukas-core/usage/goal-budget";

type GoalRow = {
  goal_id: number;
  valid: boolean;
  depends_on: number[];
  contract_id: string;
  updated_at: string;
  evidence: string | null;
  project: string;
  description: string;
  title: string;
  acceptance: string;
  progress: string;
};

// Use UNION rather than UNION ALL so even a corrupt cycle has bounded
// expansion. A proof must hold for the entire ancestry in one snapshot.
export async function inspectGoal(plan: PlannedGoal, transaction?: Pick<PoolClient,"query">) {
  const pool = transaction ?? (await import("@workspace/db")).pool;
  const { rows } = await pool.query<GoalRow>(
    `WITH RECURSIVE
    parent AS (
      SELECT p.id AS project FROM lukas_plan_goals g
      JOIN lukas_plan_projects p ON p.id=g.project_id JOIN lukas_spend_accounts a ON a.id=p.account_id
      WHERE g.goal_id=$1 AND g.id=$2::uuid AND p.account_id=$3 AND a.active AND p.active
        AND LEAST(a.expires_at,p.expires_at)>clock_timestamp()
        AND p.reserved_microusd<=p.limit_microusd AND a.reserved_microusd<=a.limit_microusd
    ), needed(goal_id) AS (
      SELECT $1::integer FROM parent
      UNION
      SELECT dep FROM needed n
        JOIN lukas_plan_goals c ON c.goal_id=n.goal_id AND c.project_id=(SELECT project FROM parent)
        CROSS JOIN LATERAL unnest(c.depends_on) AS dep
    )
    SELECT n.goal_id,c.id::text AS contract_id,c.depends_on,c.project_id::text AS project,
      g.updated_at::text AS updated_at,g.title,g.description,g.progress,c.acceptance,
      c.accepted_evidence AS evidence, c.active AND
        (c.approved_title,c.approved_description,c.acceptance)=(g.title,g.description,g.erledigt_wenn)
        AND CASE WHEN n.goal_id=$1 THEN
          g.status='active' AND c.accepted_evidence IS NULL AND c.reserved_microusd<=c.limit_microusd
        ELSE g.status='completed' AND length(btrim(g.nachweis))>=10 AND c.accepted_evidence=g.nachweis END AS valid
    FROM needed n LEFT JOIN lukas_plan_goals c ON c.goal_id=n.goal_id AND c.project_id=(SELECT project FROM parent)
    LEFT JOIN lukas_goals g ON g.id=n.goal_id ORDER BY n.goal_id LIMIT 257`,
    [plan.goalId, plan.contractId, plan.account],
  );
  if (!rows.length || rows.length > 256 || rows.some((r) => r.valid !== true))
    return;
  const byId = new Map(rows.map((row) => [row.goal_id, row]));
  const visiting = new Set<number>(),
    done = new Set<number>();
  const valid = (id: number): boolean => {
    if (visiting.has(id)) return false;
    if (done.has(id)) return true;
    const row = byId.get(id);
    if (!row || !Array.isArray(row.depends_on)) return false;
    visiting.add(id);
    if (!row.depends_on.every(valid)) return false;
    visiting.delete(id);
    done.add(id);
    return true;
  };
  if (!valid(plan.goalId)) return;
  const root = byId.get(plan.goalId)!;
  // Do not leak descriptions, evidence or prompts into traces.
  const revision = createHash("sha256")
    .update(JSON.stringify(rows))
    .digest("hex");
  return { root, revision, ancestors: rows.length - 1 };
}

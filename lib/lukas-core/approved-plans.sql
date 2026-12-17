-- SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
-- SPDX-License-Identifier: AGPL-3.0-only
-- Optional operator-owned schema. Requires application migrations and spend.sql.
-- Provision with a trusted database owner. Do not grant the agent access to
-- approval, project or tariff configuration. No plans or funding are seeded.
BEGIN;

CREATE TABLE lukas_plan_projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id text NOT NULL REFERENCES lukas_spend_accounts(id),
  limit_microusd bigint NOT NULL CHECK (limit_microusd > 0),
  reserved_microusd bigint NOT NULL DEFAULT 0 CHECK (reserved_microusd BETWEEN 0 AND limit_microusd),
  expires_at timestamptz NOT NULL,
  active boolean NOT NULL DEFAULT false
);

CREATE TABLE lukas_plan_goals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES lukas_plan_projects(id),
  goal_id integer NOT NULL UNIQUE REFERENCES lukas_goals(id),
  approved_title text NOT NULL CHECK (btrim(approved_title) <> ''),
  approved_description text NOT NULL,
  acceptance text NOT NULL CHECK (btrim(acceptance) <> ''),
  benefit smallint NOT NULL CHECK (benefit BETWEEN 1 AND 5),
  urgency smallint NOT NULL CHECK (urgency BETWEEN 1 AND 5),
  depends_on integer[] NOT NULL DEFAULT '{}',
  estimate_microusd bigint NOT NULL CHECK (estimate_microusd > 0),
  limit_microusd bigint NOT NULL CHECK (limit_microusd > 0),
  reserved_microusd bigint NOT NULL DEFAULT 0 CHECK (reserved_microusd BETWEEN 0 AND limit_microusd),
  active boolean NOT NULL DEFAULT false,
  accepted_evidence text,
  last_attempt_at timestamptz,
  CHECK (cardinality(depends_on) <= 64 AND array_position(depends_on,NULL) IS NULL),
  CHECK (NOT (goal_id = ANY(depends_on)))
);

ALTER TABLE lukas_spend_attempts
  ADD COLUMN goal_contract_id uuid REFERENCES lukas_plan_goals(id);
CREATE INDEX lukas_goal_attempts_idx ON lukas_spend_attempts(goal_contract_id)
  WHERE goal_contract_id IS NOT NULL;

-- Only an operator may confirm the exact evidence. A task cannot unlock a
-- dependent just by changing its own status. Missing and cyclic prerequisites
-- remain blocked while any preceding goal has no accepted completion.
CREATE VIEW lukas_plan_candidates AS
SELECT c.id AS contract_id, p.account_id, g.id AS goal_id, g.title,
       g.description, g.progress, c.acceptance, c.last_attempt_at,
       c.estimate_microusd, c.benefit, c.urgency,
       c.benefit*2 + c.urgency*3
         - 10.0*c.estimate_microusd/greatest(1,least(
             c.limit_microusd-c.reserved_microusd,p.limit_microusd-p.reserved_microusd,
             a.limit_microusd-a.reserved_microusd)) AS score
FROM lukas_plan_goals c
JOIN lukas_goals g ON g.id=c.goal_id
JOIN lukas_plan_projects p ON p.id=c.project_id
JOIN lukas_spend_accounts a ON a.id=p.account_id
WHERE c.active AND p.active AND a.active
  AND least(p.expires_at,a.expires_at)>clock_timestamp()
  AND g.status='active' AND c.accepted_evidence IS NULL
  AND (c.approved_title,c.approved_description,c.acceptance)=(g.title,g.description,g.erledigt_wenn)
  AND c.estimate_microusd<=least(c.limit_microusd-c.reserved_microusd,
      p.limit_microusd-p.reserved_microusd,a.limit_microusd-a.reserved_microusd)
  AND NOT EXISTS (
    SELECT 1 FROM unnest(c.depends_on) AS dependency(goal_id)
    WHERE NOT EXISTS (
      SELECT 1 FROM lukas_plan_goals d JOIN lukas_goals prior ON prior.id=d.goal_id
      WHERE d.goal_id=dependency.goal_id AND d.project_id=c.project_id AND d.active
        AND prior.status='completed' AND length(btrim(prior.nachweis))>=10
        AND d.accepted_evidence=prior.nachweis
        AND (d.approved_title,d.approved_description,d.acceptance)=
            (prior.title,prior.description,prior.erledigt_wenn)
    )
  );

-- Invoked by the same SQL statement that records each model attempt.
-- A failure rolls back the task, project, account and attempt together.
-- The active task may be reporting a just-completed step, so its status can
-- change before the final inference. An administrator can stop it at any
-- time by deactivating either budget.
CREATE FUNCTION lukas_charge_plan(contract uuid, account text, amount bigint)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY INVOKER AS $$
DECLARE project uuid;
BEGIN
  IF amount IS NULL OR amount <= 0 THEN
    RAISE EXCEPTION 'Invalid planned amount';
  END IF;
  UPDATE lukas_plan_projects p SET reserved_microusd=p.reserved_microusd+amount
  FROM lukas_plan_goals c
  WHERE c.id=contract AND p.id=c.project_id AND p.account_id=account AND p.active
    AND p.expires_at>clock_timestamp() AND p.limit_microusd-p.reserved_microusd>=amount
  RETURNING p.id INTO project;
  IF NOT FOUND THEN RAISE EXCEPTION 'Project budget not available'; END IF;

  UPDATE lukas_plan_goals c
    SET reserved_microusd=c.reserved_microusd+amount, last_attempt_at=clock_timestamp()
  FROM lukas_goals g
  WHERE c.id=contract AND c.project_id=project AND c.active AND c.accepted_evidence IS NULL
    AND c.goal_id=g.id AND (c.approved_title,c.approved_description,c.acceptance)=
        (g.title,g.description,g.erledigt_wenn)
    AND c.limit_microusd-c.reserved_microusd>=amount;
  IF NOT FOUND THEN RAISE EXCEPTION 'Task budget or approval not available'; END IF;
  RETURN contract;
END;
$$;
COMMIT;

BEGIN;
ALTER TABLE enterprise_users ADD entra_id uuid UNIQUE;
ALTER TABLE enterprise_sessions ADD identity_source text NOT NULL DEFAULT 'code';
CREATE TABLE enterprise_login (state text PRIMARY KEY, expires timestamptz NOT NULL);
CREATE TABLE enterprise_agents (
  id text PRIMARY KEY, instruction text NOT NULL, models text[] NOT NULL,
  rounds integer NOT NULL CHECK(rounds>0), automation boolean NOT NULL,
  skill text NOT NULL, skill_name text NOT NULL
);
ALTER TABLE enterprise_jobs ADD repeat_minutes int CHECK(repeat_minutes>=15);
UPDATE enterprise_workspace SET revision=2;
COMMIT;

BEGIN;
ALTER TABLE enterprise_users ADD trial_48h boolean NOT NULL DEFAULT false;
ALTER TABLE enterprise_users ADD CHECK (NOT trial_48h OR role='employee');
CREATE TABLE enterprise_control (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 backup_seen timestamptz, paused boolean NOT NULL DEFAULT false, version bigint NOT NULL DEFAULT 0
);
INSERT INTO enterprise_control DEFAULT VALUES;
CREATE TABLE enterprise_caps (agent text PRIMARY KEY, tokens bigint NOT NULL CHECK(tokens>0));
CREATE TABLE enterprise_changes (
 id uuid PRIMARY KEY, owner_id text NOT NULL REFERENCES enterprise_users, session_digest text NOT NULL,
 version bigint NOT NULL, payload jsonb NOT NULL, expires timestamptz NOT NULL,
 task text CHECK(task IN ('queued','expired','started','done','uncertain','failed')), applied timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE enterprise_snapshots (
 id uuid PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(), bytes bigint NOT NULL,
 digest text UNIQUE NOT NULL, verified_at timestamptz, restored_at timestamptz
);
CREATE INDEX enterprise_measurement_dates ON enterprise_steps(created_at, agent) WHERE status='received';
CREATE TABLE enterprise_profile_versions (
 id bigserial PRIMARY KEY, agent text NOT NULL, profile jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO enterprise_profile_versions(agent,profile) SELECT id,to_jsonb(a) FROM enterprise_agents a;
UPDATE enterprise_workspace SET revision=5;
COMMIT;

BEGIN;
-- Each workspace has its own physical DB. Revocations are fenced per principal.
ALTER TABLE enterprise_users ADD policy_version bigint NOT NULL DEFAULT 1;
UPDATE enterprise_users SET policy_version=(SELECT version FROM enterprise_policy WHERE id=1);
ALTER TABLE enterprise_docs ADD agents text[];
ALTER TABLE enterprise_jobs ADD attempts int NOT NULL DEFAULT 0, ADD last_error text, ADD started_at timestamptz;
CREATE INDEX enterprise_job_owner ON enterprise_jobs(user_id,created_at DESC);
CREATE INDEX enterprise_history_scope ON enterprise_history(user_id,agent,channel,id DESC);
CREATE TABLE enterprise_files (
 id uuid PRIMARY KEY, user_id text NOT NULL REFERENCES enterprise_users ON DELETE CASCADE,
 path text NOT NULL, content text NOT NULL CHECK(octet_length(content)<=524288),
 revision integer NOT NULL DEFAULT 1, updated_at timestamptz NOT NULL DEFAULT now(),
 agents text[] NOT NULL DEFAULT '{}', UNIQUE(user_id,path)
);
CREATE TABLE enterprise_run_sources (
 run_id text NOT NULL REFERENCES enterprise_runs ON DELETE CASCADE,
 source text NOT NULL, revision text NOT NULL, agent text NOT NULL,
 PRIMARY KEY(run_id,source,revision,agent)
);
CREATE TABLE enterprise_requests (
 user_id text NOT NULL REFERENCES enterprise_users ON DELETE CASCADE,
 key uuid NOT NULL, payload text NOT NULL, job_id uuid NOT NULL REFERENCES enterprise_jobs ON DELETE CASCADE,
 PRIMARY KEY(user_id,key)
);
CREATE TABLE enterprise_drafts (
 user_id text NOT NULL REFERENCES enterprise_users ON DELETE CASCADE,
 request_id uuid NOT NULL, status text NOT NULL DEFAULT 'uncertain',uid bigint,
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(user_id,request_id)
);
CREATE TABLE enterprise_forms (
 user_id text NOT NULL REFERENCES enterprise_users ON DELETE CASCADE, grant_id text NOT NULL,
 digest text NOT NULL, status text NOT NULL DEFAULT 'uncertain',http_status integer,
 artifact uuid REFERENCES enterprise_artifacts ON DELETE SET NULL,created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,grant_id)
);
UPDATE enterprise_workspace SET revision=4;
COMMIT;

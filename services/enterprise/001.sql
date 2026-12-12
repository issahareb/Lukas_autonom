BEGIN;
CREATE TABLE IF NOT EXISTS enterprise_users (id text PRIMARY KEY, name text NOT NULL, role text NOT NULL CHECK(role IN ('owner','admin','employee')), token_hash text NOT NULL UNIQUE, active boolean NOT NULL DEFAULT true, agents text[] NOT NULL, slack_id text UNIQUE, expires_at timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS enterprise_docs (id text PRIMARY KEY,title text NOT NULL,source text NOT NULL UNIQUE,roles text[] NOT NULL,user_ids text[] NOT NULL DEFAULT '{}',created_at timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS enterprise_chunks (id bigserial PRIMARY KEY,doc_id text REFERENCES enterprise_docs(id) ON DELETE CASCADE,body text NOT NULL);
CREATE TABLE IF NOT EXISTS enterprise_runs (id text PRIMARY KEY,user_id text REFERENCES enterprise_users(id),agent text NOT NULL,channel text NOT NULL,status text NOT NULL,model text,usage jsonb,created_at timestamptz DEFAULT now(),finished_at timestamptz);
CREATE TABLE IF NOT EXISTS enterprise_events (id bigserial PRIMARY KEY,user_id text,agent text,event text NOT NULL,created_at timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS enterprise_slack_receipts (signature text PRIMARY KEY,created_at timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS enterprise_history (id bigserial PRIMARY KEY,user_id text REFERENCES enterprise_users(id),agent text NOT NULL,channel text NOT NULL,role text NOT NULL,body text NOT NULL,created_at timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS enterprise_policy (id integer PRIMARY KEY,version bigint NOT NULL);
INSERT INTO enterprise_policy VALUES(1,1) ON CONFLICT DO NOTHING;
ALTER TABLE enterprise_users ADD email text UNIQUE, ADD activated_at timestamptz, ADD issued_at timestamptz NOT NULL DEFAULT now(), ADD delivery text NOT NULL DEFAULT 'created', ADD provider_receipt text;
CREATE TABLE enterprise_sessions(digest text PRIMARY KEY, user_id text NOT NULL REFERENCES enterprise_users ON DELETE CASCADE, expires timestamptz NOT NULL);
ALTER TABLE enterprise_docs ADD content text NOT NULL, ADD digest text NOT NULL, ADD version integer NOT NULL DEFAULT 1;
CREATE INDEX enterprise_search ON enterprise_chunks USING gin(to_tsvector('simple',body));
CREATE TABLE enterprise_steps(
 id bigserial PRIMARY KEY, run_id text NOT NULL REFERENCES enterprise_runs ON DELETE CASCADE,
 agent text NOT NULL, operation text NOT NULL, status text NOT NULL, usage jsonb, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE enterprise_jobs(
 id uuid PRIMARY KEY, user_id text NOT NULL REFERENCES enterprise_users ON DELETE CASCADE,
 agent text NOT NULL, query text NOT NULL, channel text NOT NULL, version bigint NOT NULL, model text NOT NULL,
 due timestamptz NOT NULL, deadline timestamptz, priority int NOT NULL,
 dependency uuid REFERENCES enterprise_jobs, state text NOT NULL, lease timestamptz,
 result text, callback text, run_id text REFERENCES enterprise_runs ON DELETE SET NULL, created_at timestamptz DEFAULT now()
);
CREATE INDEX enterprise_pending ON enterprise_jobs(state, due);
CREATE TABLE enterprise_artifacts(id uuid PRIMARY KEY,user_id text NOT NULL REFERENCES enterprise_users ON DELETE CASCADE,run_id text REFERENCES enterprise_runs ON DELETE CASCADE,version bigint NOT NULL, kind text NOT NULL, body text NOT NULL);
UPDATE enterprise_workspace SET revision=1;
COMMIT;

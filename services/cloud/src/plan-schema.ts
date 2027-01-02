// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

// The switch is never set by schema installation. One database decision is
// visible to every replica. An empty pilot list grants access to nobody.
export const planSchema = `
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS plan_stopped_at timestamptz;
CREATE TABLE IF NOT EXISTS plan_rollout (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  enabled boolean NOT NULL DEFAULT false, everyone boolean NOT NULL DEFAULT false,
  pilot uuid[] NOT NULL DEFAULT '{}');
INSERT INTO plan_rollout DEFAULT VALUES ON CONFLICT DO NOTHING;

-- This queue carries identifiers, consent, counters and fencing information.
-- An initiating session is referenced by its existing non-bearer digest only.
CREATE TABLE IF NOT EXISTS plan_runs (
  account_id uuid NOT NULL, conversation_id int NOT NULL, turn uuid NOT NULL,
  question int NOT NULL UNIQUE, session_digest text NOT NULL,
  consent_at timestamptz NOT NULL DEFAULT clock_timestamp(), expires_at timestamptz NOT NULL,
  revision int NOT NULL DEFAULT 1 CHECK(revision > 0),
  state text NOT NULL CHECK(state IN ('queued','running','waiting','completed','stopped','failed','uncertain')),
  lease uuid, lease_until timestamptz, dispatched boolean NOT NULL DEFAULT false,
  decision_id uuid, decision_until timestamptz, approved boolean,
  calls int NOT NULL DEFAULT 0, helpers int NOT NULL DEFAULT 0, tools int NOT NULL DEFAULT 0,
  PRIMARY KEY(account_id, turn),
  FOREIGN KEY(conversation_id, account_id) REFERENCES conversations(id,account_id) ON DELETE CASCADE,
  FOREIGN KEY(question, conversation_id) REFERENCES messages(id,conversation_id) ON DELETE CASCADE,
  CHECK ((state='running') = (lease IS NOT NULL AND lease_until IS NOT NULL)),
  CHECK (NOT dispatched OR state='running'),
  CHECK (state<>'waiting' OR (decision_id IS NOT NULL AND decision_until IS NOT NULL AND approved IS NULL)));
CREATE UNIQUE INDEX IF NOT EXISTS plan_active_chat ON plan_runs(conversation_id)
  WHERE state IN ('queued','running','waiting');
CREATE INDEX IF NOT EXISTS plan_ready ON plan_runs(consent_at) WHERE state IN ('queued','running','waiting');
CREATE INDEX IF NOT EXISTS plan_latest ON plan_runs(account_id,conversation_id,question DESC);
-- An explicit Stop can overtake a POST whose acknowledgment was lost.
CREATE TABLE IF NOT EXISTS plan_stops (
  account_id uuid NOT NULL, conversation_id int NOT NULL, turn uuid NOT NULL,
  session_digest text NOT NULL, stopped_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(account_id, conversation_id, turn, session_digest),
  FOREIGN KEY(conversation_id, account_id) REFERENCES conversations(id,account_id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS plan_work (
  question int PRIMARY KEY REFERENCES plan_runs(question) ON DELETE CASCADE,
  sealed bytea NOT NULL);

CREATE OR REPLACE FUNCTION release_plan_work() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.state IN ('completed','stopped','failed','uncertain') THEN
    DELETE FROM cloud.plan_work WHERE question=NEW.question;
    NEW.lease=NULL; NEW.lease_until=NULL; NEW.dispatched=false;
    NEW.decision_id=NULL; NEW.decision_until=NULL; NEW.approved=NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER plan_release BEFORE UPDATE OF state ON plan_runs
  FOR EACH ROW EXECUTE FUNCTION release_plan_work();

-- Re-enabling a switch, unlocking a chat or signing back in must never
-- resurrect an old consent. Revocation and removal of work share a transaction.
CREATE OR REPLACE FUNCTION stop_plan_work() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME='plan_rollout' THEN
    UPDATE cloud.plan_runs SET state='stopped' WHERE state IN ('queued','running','waiting')
      AND NOT (NEW.enabled AND (NEW.everyone OR account_id=ANY(NEW.pilot)));
  ELSIF TG_TABLE_NAME='accounts' THEN
    IF NEW.stopped_at IS NOT NULL OR NEW.ai_scope IS DISTINCT FROM OLD.ai_scope OR NEW.ai_allowed_at IS NULL THEN
      UPDATE cloud.plan_runs SET state='stopped' WHERE account_id=NEW.id AND state IN ('queued','running','waiting');
    END IF;
  ELSIF TG_TABLE_NAME='sessions' THEN
    UPDATE cloud.plan_runs SET state='stopped' WHERE account_id=OLD.account_id AND session_digest=OLD.digest
      AND state IN ('queued','running','waiting');
  ELSIF NEW.lock_hash IS NOT NULL THEN
    UPDATE cloud.plan_runs SET state='stopped' WHERE conversation_id=NEW.id AND state IN ('queued','running','waiting');
  END IF;
  RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER plan_disable AFTER UPDATE ON plan_rollout FOR EACH ROW EXECUTE FUNCTION stop_plan_work();
CREATE OR REPLACE TRIGGER plan_revoke AFTER UPDATE OF ai_scope,ai_allowed_at,stopped_at ON accounts
  FOR EACH ROW EXECUTE FUNCTION stop_plan_work();
CREATE OR REPLACE TRIGGER plan_logout AFTER DELETE ON sessions FOR EACH ROW EXECUTE FUNCTION stop_plan_work();
CREATE OR REPLACE TRIGGER plan_disconnect AFTER UPDATE OF plan_stopped_at ON sessions FOR EACH ROW EXECUTE FUNCTION stop_plan_work();
CREATE OR REPLACE TRIGGER plan_lock AFTER UPDATE OF lock_hash ON conversations FOR EACH ROW EXECUTE FUNCTION stop_plan_work();
`;

export const activePlan = "state IN ('queued','running','waiting')";
export const planGate = "(g.enabled AND (g.everyone OR r.account_id=ANY(g.pilot)))";

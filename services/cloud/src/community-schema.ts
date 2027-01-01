// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Installed under openDb's existing migration lock, after the base schema.
export const communitySchema = `
CREATE TABLE IF NOT EXISTS measurement_start (
 id boolean PRIMARY KEY DEFAULT true CHECK(id), since timestamptz NOT NULL DEFAULT now());
INSERT INTO measurement_start DEFAULT VALUES ON CONFLICT DO NOTHING;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS interactive boolean NOT NULL DEFAULT false;
ALTER TABLE learned_skills
 ADD COLUMN IF NOT EXISTS evolve boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS revision int NOT NULL DEFAULT 1,
 ADD COLUMN IF NOT EXISTS approved boolean NOT NULL DEFAULT false;
ALTER TABLE skill_uses ADD COLUMN IF NOT EXISTS revision int NOT NULL DEFAULT 1;
-- Observations only. Revision changes and account deletion cannot carry a grant.
CREATE TABLE IF NOT EXISTS skill_bindings (
 skill uuid NOT NULL REFERENCES learned_skills ON UPDATE CASCADE ON DELETE CASCADE,
 revision int NOT NULL, capability text NOT NULL CHECK(length(capability) BETWEEN 1 AND 110),
 PRIMARY KEY(skill, revision, capability));
CREATE TABLE IF NOT EXISTS skill_history (
 skill uuid NOT NULL REFERENCES learned_skills ON UPDATE CASCADE ON DELETE CASCADE,
 revision int NOT NULL, snapshot jsonb NOT NULL, saved_at timestamptz NOT NULL,
 PRIMARY KEY(skill,revision));
-- #261 rotates the skill ID on replacement. History follows it, old public URLs never do.
CREATE OR REPLACE FUNCTION archive_workflow() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.id<>OLD.id THEN
    NEW.revision := OLD.revision+1;
    NEW.approved := false;
    INSERT INTO skill_history(skill,revision,snapshot,saved_at) VALUES
      (OLD.id,OLD.revision,jsonb_build_object('items',OLD.items,'trace',OLD.trace,'keywords',OLD.keywords,
       'note',OLD.note,'shared_title',OLD.shared_title,'shared_items',OLD.shared_items),OLD.saved_at);
    DELETE FROM skill_history WHERE skill=OLD.id AND revision<NEW.revision-20;
 END IF;
 IF NEW.token IS DISTINCT FROM OLD.token THEN
    NEW.approved := false;
    NEW.evolve := false;
 END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER archive_workflow BEFORE UPDATE OF id,token ON learned_skills
 FOR EACH ROW EXECUTE FUNCTION archive_workflow();

CREATE TABLE IF NOT EXISTS skill_reports(
 token uuid NOT NULL, reporter uuid REFERENCES accounts ON DELETE CASCADE, reason text NOT NULL,
 reported_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(token,reporter));
CREATE TABLE IF NOT EXISTS skill_blocks(
 viewer uuid REFERENCES accounts ON DELETE CASCADE, creator uuid REFERENCES accounts ON DELETE CASCADE,
 PRIMARY KEY(viewer,creator), CHECK (viewer<>creator));
CREATE TABLE IF NOT EXISTS skill_suspensions(
 creator uuid PRIMARY KEY REFERENCES accounts ON DELETE CASCADE, suspended_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS referral_codes(
 owner_id uuid PRIMARY KEY REFERENCES accounts ON DELETE CASCADE,
 code uuid UNIQUE NOT NULL, expires_at timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS recommendations(
 newcomer uuid PRIMARY KEY REFERENCES accounts ON DELETE CASCADE,
 inviter uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
 accepted_at timestamptz NOT NULL DEFAULT now(), CHECK (newcomer<>inviter));
CREATE INDEX IF NOT EXISTS recommended_by ON recommendations(inviter);
-- Dates come only from the verified original StoreKit purchase. A restore is not a conversion.
ALTER TABLE purchases ADD COLUMN IF NOT EXISTS first_paid_at timestamptz;
CREATE INDEX IF NOT EXISTS charge_portfolio ON charges(at) INCLUDE (micros) WHERE paid;
CREATE INDEX IF NOT EXISTS accounts_started ON accounts(created_at);
CREATE OR REPLACE VIEW active_recommendations AS
 SELECT r.inviter,r.newcomer,min(p.first_paid_at) earned
 FROM recommendations r JOIN purchases p ON p.account_id=r.newcomer
 WHERE p.environment='Production' AND p.revoked_at IS NULL AND p.expires_at>now()
   AND p.first_paid_at>=r.accepted_at AND p.first_paid_at<r.accepted_at+interval '30 days'
   AND p.first_paid_at<=now() AND p.first_paid_at>now()-interval '30 days'
 GROUP BY r.inviter,r.newcomer;
`;

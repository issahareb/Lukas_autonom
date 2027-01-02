// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { phoneSchema } from "./phone-requests";
import { vaultSchema } from "./vault-storage";
import pg from "pg";
import { chatSchema } from "./chat-recovery";
import { actionSchema } from "./action-book";
import { workspaceSchema } from "./workspace/schema";
import { memorySchema } from "./memory-schema";
import { fundingSchema } from "./pool-funding";
import { poolSchema } from "./pool-schema";
import { communitySchema } from "./community-schema";
import { computerCap } from "./computer-budget";
import { pooling } from "./portfolio";

export type Db = Pick<pg.Pool, "query">;

/*
 * One schema of its own, so that the service can share a database server with the personal Lukas
 * without ever touching its tables. Everything a person has hangs on their account and goes with it.
 * What stays after a deletion carries no person: the cost of a call and Apple's purchase number, so
 * that a running subscription can be restored.
 */
const SCHEMA = `
CREATE SCHEMA IF NOT EXISTS cloud;
CREATE TABLE IF NOT EXISTS accounts (
  id uuid PRIMARY KEY, name text NOT NULL DEFAULT '', email text NOT NULL DEFAULT '',
  stopped_at timestamptz, stop_reason text NOT NULL DEFAULT '',
  session_start timestamptz, week_start timestamptz, created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS profile jsonb NOT NULL DEFAULT '{}', ADD COLUMN IF NOT EXISTS met_at timestamptz, ADD COLUMN IF NOT EXISTS guest_left int;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS ai_scope text, ADD COLUMN IF NOT EXISTS ai_allowed_at timestamptz;
-- Idempotency receipts contain no photo, mask, prompt or provider response.
CREATE TABLE IF NOT EXISTS image_edit_receipts (
  account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  request_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  running boolean NOT NULL DEFAULT true, PRIMARY KEY(account_id,request_id));
CREATE INDEX IF NOT EXISTS image_receipt_age ON image_edit_receipts(created_at);
CREATE TABLE IF NOT EXISTS identities (
  provider text NOT NULL CHECK (provider IN ('apple','google','x','email')), subject text NOT NULL,
  account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, subject));
ALTER TABLE identities DROP CONSTRAINT IF EXISTS identities_provider_check, ADD CONSTRAINT identities_provider_check CHECK (provider IN ('apple','google','x','email'));
CREATE INDEX IF NOT EXISTS identities_account ON identities(account_id);
CREATE TABLE IF NOT EXISTS sessions (
  digest text PRIMARY KEY, account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  seen_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL);
CREATE INDEX IF NOT EXISTS sessions_account ON sessions(account_id);
-- No chat text, programs, account tokens or results. A session ending also ends its leases.
CREATE TABLE IF NOT EXISTS computer_delegations (
  turn_id uuid PRIMARY KEY,
  conversation_id integer NOT NULL CHECK (conversation_id > 0),
  link_id uuid NOT NULL,
  session_digest text NOT NULL REFERENCES sessions(digest) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  proof text UNIQUE NOT NULL, claimed boolean NOT NULL DEFAULT false,
  expires_at timestamptz NOT NULL);
CREATE INDEX IF NOT EXISTS computer_delegations_session ON computer_delegations(session_digest, link_id);
-- Keys of AI providers that people brought along, encrypted with LUKAS_CLOUD_SECRET (keys.ts).
CREATE TABLE IF NOT EXISTS home_mailboxes (
  account_id uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  revision uuid NOT NULL UNIQUE,
  provider text NOT NULL,
  sealed text,
  state_hash text,
  proof_hash text,
  session_hash text,
  expires_at timestamptz,
  CHECK ((sealed IS NULL) = (expires_at IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS own_keys (
  id uuid PRIMARY KEY, account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE, provider text NOT NULL CHECK (provider IN ('openai','anthropic')),
  sealed text NOT NULL, hint text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (account_id, provider));
CREATE TABLE IF NOT EXISTS computer_projects (
  account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  name text NOT NULL, origin jsonb, selection uuid, autonomy_link uuid, autonomy_session text REFERENCES sessions(digest) ON DELETE SET NULL, PRIMARY KEY(account_id,name));
CREATE UNIQUE INDEX IF NOT EXISTS one_selected_project ON computer_projects(account_id) WHERE selection IS NOT NULL;
ALTER TABLE computer_delegations ADD COLUMN IF NOT EXISTS selection uuid;
CREATE TABLE IF NOT EXISTS project_runs (
  account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE, id uuid NOT NULL, project text NOT NULL,
  kind text NOT NULL, phase text NOT NULL, created timestamptz NOT NULL DEFAULT now(),
  output text NOT NULL DEFAULT '', input text NOT NULL DEFAULT '', code int, proposal jsonb, turn_id uuid, truncated boolean NOT NULL DEFAULT false,
  PRIMARY KEY(account_id,id));
ALTER TABLE project_runs ADD COLUMN IF NOT EXISTS heartbeat timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS selection uuid, ADD COLUMN IF NOT EXISTS owner_session text,
  ADD COLUMN IF NOT EXISTS task uuid, ADD COLUMN IF NOT EXISTS holder uuid,
  ADD COLUMN IF NOT EXISTS machine text, ADD COLUMN IF NOT EXISTS shell text,
  ADD COLUMN IF NOT EXISTS work_lease uuid, ADD COLUMN IF NOT EXISTS bill bigint,
  ADD COLUMN IF NOT EXISTS exhausted boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS units bigint NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS lane text;
ALTER TABLE project_runs ADD COLUMN IF NOT EXISTS attempt_nonce uuid NOT NULL DEFAULT gen_random_uuid(),
 ADD COLUMN IF NOT EXISTS input_digest text, ADD COLUMN IF NOT EXISTS target_digest text,
 ADD COLUMN IF NOT EXISTS bridge_digest text, ADD COLUMN IF NOT EXISTS bridge_nonce uuid,
 ADD COLUMN IF NOT EXISTS effect_key text, ADD COLUMN IF NOT EXISTS evidence jsonb,
 ADD COLUMN IF NOT EXISTS observation text, ADD COLUMN IF NOT EXISTS dispatched boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS project_effect_hold ON project_runs(account_id,effect_key)
 WHERE effect_key IS NOT NULL AND phase IN ('waiting','authorized','active','stopping','unknown') AND observation IS NULL;
CREATE INDEX IF NOT EXISTS project_recover ON project_runs(heartbeat) WHERE phase='active';
CREATE TABLE IF NOT EXISTS project_tasks (
  id uuid PRIMARY KEY,account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  project text NOT NULL,lane text NOT NULL, instruction text NOT NULL,
  session_digest text REFERENCES sessions(digest) ON DELETE SET NULL,
  selection uuid NOT NULL, state text NOT NULL DEFAULT 'queued', checkpoint text NOT NULL DEFAULT '',
  result text NOT NULL DEFAULT '', pending jsonb, last_id uuid, step integer NOT NULL DEFAULT 0,
  worker uuid, claim_until timestamptz, next_at timestamptz NOT NULL DEFAULT now(),
  created timestamptz NOT NULL DEFAULT now(), changed timestamptz NOT NULL DEFAULT now(),
  computer_units bigint NOT NULL DEFAULT 0,model_units bigint NOT NULL DEFAULT 0, last_model text,
  UNIQUE(account_id,id));
CREATE INDEX IF NOT EXISTS project_tasks_due ON project_tasks(next_at,state);
CREATE TABLE IF NOT EXISTS project_events (
  account_id uuid NOT NULL,task uuid NOT NULL,step int NOT NULL, fingerprint text NOT NULL, detail text NOT NULL,
  created timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(task,step),
  FOREIGN KEY(account_id,task) REFERENCES project_tasks(account_id,id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS project_settings (
  account_id uuid NOT NULL, project text NOT NULL, hosts text[] NOT NULL DEFAULT '{}',
  setup text NOT NULL DEFAULT '', PRIMARY KEY(account_id,project),
  FOREIGN KEY(account_id,project) REFERENCES computer_projects(account_id,name) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS project_github (
  account_id uuid PRIMARY KEY REFERENCES accounts ON DELETE CASCADE,
  sealed text,pending text,code text,until_at timestamptz,poll_after timestamptz);
CREATE TABLE IF NOT EXISTS project_backups (
  account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE, id uuid PRIMARY KEY,
  name text NOT NULL, origin jsonb, created timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS project_history ON project_runs(account_id,created DESC);
CREATE TABLE IF NOT EXISTS ide_runs (
  account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE, request_id uuid NOT NULL,
  until_at timestamptz NOT NULL DEFAULT now()+interval '3 minutes', cancelled boolean NOT NULL DEFAULT false,
  PRIMARY KEY(account_id,request_id));
ALTER TABLE ide_runs ADD COLUMN IF NOT EXISTS lane text;
ALTER TABLE ide_runs ADD COLUMN IF NOT EXISTS executing boolean NOT NULL DEFAULT false;
-- Phones that want notifications (push.ts). follow_id: the conversation whose answer somebody waits for with a closed app.
CREATE TABLE IF NOT EXISTS devices (
  token text PRIMARY KEY, digest text NOT NULL UNIQUE, language text NOT NULL, account_id uuid REFERENCES accounts ON DELETE CASCADE,
  follow_id int, follow_after int NOT NULL DEFAULT 0, follow_since timestamptz, sent int NOT NULL DEFAULT 0, sent_since timestamptz NOT NULL DEFAULT now(), seen_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS devices_account ON devices(account_id);
CREATE INDEX IF NOT EXISTS devices_follow ON devices(follow_id) WHERE follow_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS nonces (digest text PRIMARY KEY, expires_at timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS codes (
  email text PRIMARY KEY, digest text NOT NULL, attempts int NOT NULL DEFAULT 0, sent int NOT NULL DEFAULT 1,
  first_at timestamptz NOT NULL DEFAULT now(), sent_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS tickets (
  digest text PRIMARY KEY, provider text NOT NULL, subject text NOT NULL, email text NOT NULL, name text NOT NULL, expires_at timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS conversations (
  id serial PRIMARY KEY, account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  title text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
-- The newest message somebody has looked at. NULL: from before this was kept, never shown as unread.
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS seen_message_id int;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS pinned boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS archived boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS lock_hash text;
CREATE TABLE IF NOT EXISTS project_books (
  id serial PRIMARY KEY, account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  title text NOT NULL, instructions text NOT NULL DEFAULT '', sources text NOT NULL DEFAULT '',
  history jsonb NOT NULL DEFAULT '[]', revision int NOT NULL DEFAULT 1);
CREATE INDEX IF NOT EXISTS project_books_owner ON project_books(account_id,id);
CREATE INDEX IF NOT EXISTS conversations_shelf ON conversations(account_id,archived,pinned,id DESC) WHERE lock_hash IS NULL;
CREATE INDEX IF NOT EXISTS conversations_account ON conversations(account_id, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS conversations_owner ON conversations(id, account_id);
CREATE TABLE IF NOT EXISTS messages (
  id serial PRIMARY KEY, conversation_id int NOT NULL REFERENCES conversations ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('user','assistant')), content text NOT NULL, steps jsonb NOT NULL DEFAULT '[]',
  tip text, rating boolean, note text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE messages ADD COLUMN IF NOT EXISTS modell jsonb;
CREATE INDEX IF NOT EXISTS messages_conversation ON messages(conversation_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS messages_place ON messages(id, conversation_id);
CREATE TABLE IF NOT EXISTS files (
  id serial PRIMARY KEY, conversation_id int NOT NULL REFERENCES conversations ON DELETE CASCADE,
  message_id int REFERENCES messages ON DELETE CASCADE, filename text NOT NULL, mime_type text NOT NULL,
  size_bytes int NOT NULL, data bytea NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS files_conversation ON files(conversation_id);
ALTER TABLE files ADD COLUMN IF NOT EXISTS pdf_layout text;
CREATE TABLE IF NOT EXISTS learned_skills (
  id uuid PRIMARY KEY, account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  title text NOT NULL, keywords text[] NOT NULL, items text[] NOT NULL, trace text[] NOT NULL DEFAULT '{}',
  shared_title text NOT NULL, shared_items text[] NOT NULL, imported boolean NOT NULL DEFAULT false,
  source int REFERENCES messages ON DELETE SET NULL, note text NOT NULL DEFAULT '' CHECK (length(note)<=600),
  saved_at timestamptz NOT NULL DEFAULT now(),
  scope text NOT NULL DEFAULT 'private' CHECK (scope IN ('private','link','public')), token uuid UNIQUE,
  CHECK ((scope='private')=(token IS NULL)), UNIQUE(account_id,source));
ALTER TABLE learned_skills ADD COLUMN IF NOT EXISTS automatic boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS learned_title ON learned_skills(account_id,lower(title));
CREATE INDEX IF NOT EXISTS learned_gallery ON learned_skills(saved_at DESC) WHERE scope='public';
CREATE TABLE IF NOT EXISTS skill_uses (
  message int PRIMARY KEY REFERENCES messages ON DELETE CASCADE,
  skill uuid NOT NULL REFERENCES learned_skills ON DELETE CASCADE ON UPDATE CASCADE);
CREATE INDEX IF NOT EXISTS skill_uses_by_skill ON skill_uses(skill);
CREATE TABLE IF NOT EXISTS learning_drafts (
  account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  message int NOT NULL REFERENCES messages ON DELETE CASCADE,
  proof uuid UNIQUE NOT NULL, fingerprint text NOT NULL, draft jsonb, expires_at timestamptz NOT NULL,
  PRIMARY KEY(account_id,message));
CREATE TABLE IF NOT EXISTS facts (
  id bigserial PRIMARY KEY, account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  text text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS facts_account ON facts(account_id);
${memorySchema}
CREATE TABLE IF NOT EXISTS charges (
  id bigserial PRIMARY KEY, account_id uuid REFERENCES accounts ON DELETE SET NULL, at timestamptz NOT NULL DEFAULT now(),
  plan text NOT NULL, model text NOT NULL, micros bigint NOT NULL, paid boolean NOT NULL, input int NOT NULL, cached int NOT NULL, output int NOT NULL);
-- Media remains in the socket worker. Only counters and a random billing correlation ID cross workers.
CREATE TABLE IF NOT EXISTS video_limits (
  account_id uuid PRIMARY KEY REFERENCES accounts ON DELETE CASCADE,
  stream uuid NOT NULL, expires_at timestamptz NOT NULL,
  frame_start timestamptz NOT NULL DEFAULT now(), frames int NOT NULL DEFAULT 0,
  ask_start timestamptz NOT NULL DEFAULT now(), asks int NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS video_usage (
  id uuid PRIMARY KEY, account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  source text NOT NULL CHECK (source IN ('camera','screen')),
  started_at timestamptz NOT NULL DEFAULT now(), ended_at timestamptz,
  duration_ms bigint NOT NULL DEFAULT 0, frames bigint NOT NULL DEFAULT 0,
  jpeg_bytes bigint NOT NULL DEFAULT 0, questions int NOT NULL DEFAULT 0, details int NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS video_usage_start ON video_usage(started_at);
ALTER TABLE charges ADD COLUMN IF NOT EXISTS video_id uuid, ADD COLUMN IF NOT EXISTS estimated boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS charges_video ON charges(video_id) WHERE video_id IS NOT NULL;
ALTER TABLE charges ADD COLUMN IF NOT EXISTS background boolean NOT NULL DEFAULT false;
ALTER TABLE charges ADD COLUMN IF NOT EXISTS held boolean NOT NULL DEFAULT false;
-- One month of a paid plan. It outlives the account, so that a restored subscription goes on with it.
CREATE TABLE IF NOT EXISTS quotas (
  id bigserial PRIMARY KEY, account_id uuid REFERENCES accounts ON DELETE SET NULL, plan text NOT NULL, purchase text, share numeric NOT NULL,
  starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL, before_id bigint REFERENCES quotas, warned int NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS quotas_account ON quotas(account_id, ends_at);
CREATE INDEX IF NOT EXISTS quotas_purchase ON quotas(purchase, ends_at);
ALTER TABLE charges ADD COLUMN IF NOT EXISTS pot text NOT NULL DEFAULT 'instant', ADD COLUMN IF NOT EXISTS quota_id bigint REFERENCES quotas, ADD COLUMN IF NOT EXISTS expected bigint;
-- "May the strong model take it?" The answer can reach another instance than the one that asks.
CREATE TABLE IF NOT EXISTS cards (
  id uuid PRIMARY KEY, conversation_id int NOT NULL REFERENCES conversations ON DELETE CASCADE, card jsonb NOT NULL,
  allowed boolean, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS cards_conversation ON cards(conversation_id);
CREATE INDEX IF NOT EXISTS charges_quota ON charges(quota_id);
-- No account data. Never reopen the pre-launch window after the last buyer leaves.
CREATE TABLE IF NOT EXISTS pool_activation (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  activated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS charges_paid_month ON charges(at) WHERE paid;
CREATE INDEX IF NOT EXISTS charges_account ON charges(account_id, at);
CREATE INDEX IF NOT EXISTS charges_free ON charges(at) WHERE plan='free' AND paid;
CREATE TABLE IF NOT EXISTS purchases (
  original_id text PRIMARY KEY, account_id uuid REFERENCES accounts ON DELETE SET NULL, product text NOT NULL, plan text NOT NULL,
  environment text NOT NULL, expires_at timestamptz NOT NULL, revoked_at timestamptz, renews boolean, signed_at timestamptz NOT NULL);
CREATE INDEX IF NOT EXISTS purchases_account ON purchases(account_id);
ALTER TABLE quotas ADD COLUMN IF NOT EXISTS is_temporary boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS temporary_plans (
  id uuid PRIMARY KEY, account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  issued_by uuid NOT NULL REFERENCES accounts ON DELETE CASCADE, revoked_by uuid REFERENCES accounts ON DELETE SET NULL,
  email text NOT NULL, plan text NOT NULL CHECK (plan IN ('pro','max')),
  created_at timestamptz NOT NULL, ends_at timestamptz NOT NULL, revoked_at timestamptz,
  CHECK (account_id <> issued_by), CHECK (ends_at > created_at AND ends_at <= created_at + interval '720 hours'));
CREATE INDEX IF NOT EXISTS temporary_plans_account ON temporary_plans(account_id,ends_at) WHERE revoked_at IS NULL;
CREATE TABLE IF NOT EXISTS invites (
  id serial PRIMARY KEY, digest text NOT NULL UNIQUE, note text NOT NULL, plan text NOT NULL, days int NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL, revoked_at timestamptz,
  redeemed_at timestamptz, ends_at timestamptz, account_id uuid REFERENCES accounts ON DELETE SET NULL);
-- What it can cost at most, all together.
ALTER TABLE invites ADD COLUMN IF NOT EXISTS micros bigint;
CREATE INDEX IF NOT EXISTS invites_account ON invites(account_id);
CREATE TABLE IF NOT EXISTS jobs (
  id serial PRIMARY KEY, account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  title text NOT NULL, instruction text NOT NULL, conversation_id int REFERENCES conversations ON DELETE SET NULL,
  at text NOT NULL, days int[] NOT NULL, zone text NOT NULL, language text NOT NULL, next_at timestamptz, last_at timestamptz,
  state text NOT NULL DEFAULT '', unread int NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS jobs_account ON jobs(account_id);
CREATE INDEX IF NOT EXISTS jobs_due ON jobs(next_at) WHERE next_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS jobs_conversation ON jobs(conversation_id);
-- next_at is when it starts, due_at the appointment it belongs to. They differ while something is tried again.
-- A job from before has no appointment yet. It rests until its owner switches it on again.
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS due_at timestamptz;
UPDATE jobs SET due_at=next_at, next_at=NULL, state='paused' WHERE due_at IS NULL AND next_at IS NOT NULL;
CREATE TABLE IF NOT EXISTS runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), job_id int NOT NULL REFERENCES jobs ON DELETE CASCADE, due_at timestamptz NOT NULL,
  worker uuid, held_until timestamptz, tries int NOT NULL, state text NOT NULL DEFAULT '', ended_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (job_id, due_at));
CREATE INDEX IF NOT EXISTS runs_held ON runs(held_until) WHERE held_until IS NOT NULL;
-- A job can only point to a conversation of the same account, a file only to a message of the same conversation.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='jobs_own_conversation' AND conrelid='jobs'::regclass) THEN
    UPDATE jobs j SET conversation_id=NULL WHERE conversation_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM conversations c WHERE c.id=j.conversation_id AND c.account_id=j.account_id);
    ALTER TABLE jobs DROP CONSTRAINT IF EXISTS jobs_conversation_id_fkey, ADD CONSTRAINT jobs_own_conversation
      FOREIGN KEY (conversation_id, account_id) REFERENCES conversations(id, account_id) ON UPDATE CASCADE ON DELETE SET NULL (conversation_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='files_own_message' AND conrelid='files'::regclass) THEN
    DELETE FROM files f WHERE message_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.id=f.message_id AND m.conversation_id=f.conversation_id);
    ALTER TABLE files DROP CONSTRAINT IF EXISTS files_message_id_fkey, ADD CONSTRAINT files_own_message
      FOREIGN KEY (message_id, conversation_id) REFERENCES messages(id, conversation_id) ON DELETE CASCADE;
  END IF;
END $$;
-- Who wants news, with the proof: the words of the question and both moments. One line per account, gone with it.
CREATE TABLE IF NOT EXISTS news_consents (
  account_id uuid PRIMARY KEY REFERENCES accounts ON DELETE CASCADE, email text NOT NULL, language text NOT NULL, answer text NOT NULL,
  state text NOT NULL CHECK (state IN ('off','waiting','on')), wording text NOT NULL, asked int NOT NULL, asked_at timestamptz NOT NULL DEFAULT now(),
  confirm_digest text, confirm_until timestamptz, confirmed_at timestamptz, ended_at timestamptz, off_token text NOT NULL UNIQUE);
CREATE INDEX IF NOT EXISTS news_consents_confirm ON news_consents(confirm_digest);
CREATE TABLE IF NOT EXISTS news_mails (
  id serial PRIMARY KEY, subject text NOT NULL, text text NOT NULL, subject_en text NOT NULL, text_en text NOT NULL,
  state text NOT NULL DEFAULT 'draft', tested boolean NOT NULL DEFAULT false, next_at timestamptz, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS news_sent (
  mail_id int NOT NULL REFERENCES news_mails ON DELETE CASCADE, account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  at timestamptz NOT NULL DEFAULT now(), refused boolean NOT NULL DEFAULT false, PRIMARY KEY (mail_id, account_id));
ALTER TABLE news_sent ADD COLUMN IF NOT EXISTS stage text NOT NULL DEFAULT 'legacy',
 ADD COLUMN IF NOT EXISTS execution_id uuid NOT NULL DEFAULT gen_random_uuid(),
 ADD COLUMN IF NOT EXISTS nonce uuid NOT NULL DEFAULT gen_random_uuid(),
 ADD COLUMN IF NOT EXISTS evidence jsonb, ADD COLUMN IF NOT EXISTS observation text;
CREATE UNIQUE INDEX IF NOT EXISTS news_execution ON news_sent(execution_id);
CREATE INDEX IF NOT EXISTS news_sent_account ON news_sent(account_id);
CREATE TABLE IF NOT EXISTS computers (
  account_id uuid PRIMARY KEY REFERENCES accounts ON DELETE CASCADE, name text NOT NULL UNIQUE, machine text, saved boolean NOT NULL DEFAULT false,
  idle_at timestamptz NOT NULL, closing_until timestamptz, up float8 NOT NULL DEFAULT 0, cpu float8 NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now());
-- Per-command leases cover concurrent work, including work on another service instance.
CREATE TABLE IF NOT EXISTS computer_work (
  id uuid PRIMARY KEY, account_id uuid NOT NULL REFERENCES computers(account_id) ON DELETE CASCADE,
  machine text NOT NULL, expires_at timestamptz NOT NULL);
CREATE INDEX IF NOT EXISTS computer_work_active ON computer_work(account_id, machine, expires_at);
CREATE TABLE IF NOT EXISTS computer_waste (id serial PRIMARY KEY, name text NOT NULL, machine text, next_at timestamptz NOT NULL DEFAULT now());
-- The disk of a computer lies at another company. Whatever way an account goes, it is noted here until it is deleted there too.
-- Keep only the meter and its exact reservation through a wipe or cascading
-- account deletion. Never look up the account's replacement VM during cleanup.
ALTER TABLE computer_waste ADD COLUMN IF NOT EXISTS generation uuid,
  ADD COLUMN IF NOT EXISTS idle_hold bigint, ADD COLUMN IF NOT EXISTS up float8,
  ADD COLUMN IF NOT EXISTS cpu float8, ADD COLUMN IF NOT EXISTS metered_at timestamptz,
  ADD COLUMN IF NOT EXISTS final_up float8, ADD COLUMN IF NOT EXISTS final_cpu float8,
  ADD COLUMN IF NOT EXISTS final_gb float8, ADD COLUMN IF NOT EXISTS sampled_at timestamptz;
CREATE OR REPLACE FUNCTION computer_gone() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  INSERT INTO cloud.computer_waste(name,machine,generation,idle_hold,up,cpu,metered_at)
    VALUES(OLD.name,OLD.machine,OLD.meter_generation,OLD.idle_hold,OLD.up,OLD.cpu,OLD.metered_at);
  RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER computer_gone AFTER DELETE ON computers FOR EACH ROW EXECUTE FUNCTION computer_gone();
`;

export async function openDb(connectionString: string): Promise<pg.Pool> {
  const pool = new pg.Pool({ connectionString, max: 10, options: "-c search_path=cloud" });
  // An idle connection that breaks must not end the process.
  pool.on("error", () => undefined);
  try {
    await inTransaction(pool, async (client) => {
      // Two starting instances must not create the same table at once.
      await client.query("SELECT pg_advisory_xact_lock(726513901)");
      await client.query(SCHEMA);
      await client.query(actionSchema);
      await client.query(chatSchema);
      await client.query(vaultSchema);
      await client.query(phoneSchema);
      pooling();
      computerCap();
      await client.query(communitySchema);
      await client.query(workspaceSchema);
      await client.query(poolSchema);
      await client.query(fundingSchema);
    });
  } catch (error) {
    await pool.end();
    throw error;
  }
  return pool;
}

export async function inTransaction<T>(pool: pg.Pool, work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally { client.release(); }
}

/** What nobody needs any more. Runs once an hour. */
export async function sweep(db: Db): Promise<void> {
  await db.query("DELETE FROM video_limits WHERE expires_at<now()-interval '1 hour'");
  await db.query("DELETE FROM video_usage WHERE started_at<now()-interval '30 days' AND NOT EXISTS (SELECT 1 FROM video_limits WHERE account_id=video_usage.account_id AND stream=video_usage.id AND expires_at>now())");
  await db.query("DELETE FROM project_runs r WHERE heartbeat<now()-interval '30 days' AND (phase IN ('failed','done') OR phase='unknown' AND observation IS NOT NULL) AND NOT EXISTS (SELECT FROM project_tasks t WHERE t.last_id=r.id AND t.state NOT IN ('done','stopped'))");
  await db.query("DELETE FROM ide_runs WHERE until_at<now()-interval '24 hours'");
  for (const table of ["nonces", "codes", "tickets", "computer_delegations", "sessions"]) await db.query(`DELETE FROM ${table} WHERE expires_at<now()-interval '1 hour'`);
  // The app comes by whenever it starts. A phone that stays away for so long no longer has it.
  await db.query("DELETE FROM devices WHERE seen_at<now()-interval '90 days'");
  await db.query("UPDATE devices SET follow_id=NULL WHERE follow_since<now()-interval '1 hour'");
  await db.query("DELETE FROM invites WHERE coalesce(revoked_at,ends_at,expires_at)<now()-interval '90 days'");
  await db.query("DELETE FROM referral_codes WHERE expires_at<now()");
  await db.query("DELETE FROM recommendations WHERE accepted_at<now()-interval '61 days'");
  await db.query("DELETE FROM skill_reports r WHERE NOT EXISTS (SELECT FROM learned_skills WHERE token=r.token)");
  await db.query("DELETE FROM image_edit_receipts WHERE created_at<now()-interval '1 day'");
  await db.query("DELETE FROM learning_drafts WHERE expires_at<=now()");
  await db.query(`DELETE FROM cards WHERE created_at<now()-interval '1 day' OR
    (card->>'grund' IN ('form-submit','form-fill','form-live','skill-transfer','chat-action','skill-install')
      AND created_at<now()-interval '5 minutes')`);
  await (await import("./project-evidence")).reconcileProjects(db);
  await db.query(`UPDATE chat_actions SET state=CASE state WHEN 'waiting' THEN 'skipped' ELSE 'uncertain' END,
    changed_at=now() WHERE state IN ('waiting','running') AND changed_at<now()-interval '15 minutes' AND NOT EXISTS(SELECT FROM project_runs r WHERE r.account_id=chat_actions.account_id AND r.id=chat_actions.execution_id AND r.phase IN ('active','waiting','authorized','stopping'))`);
  await db.query(`DELETE FROM chat_actions WHERE state IN ('skipped','done','reviewed')
    AND changed_at<now()-interval '90 days'`);
  // The service went down during a call. What it was expected to cost stays, the room beside it comes back.
  if (!pooling()?.enforce) await db.query("UPDATE charges SET micros=least(micros,coalesce(expected,micros)), estimated=video_id IS NOT NULL, held=false WHERE held AND NOT operator_computer AND at<now()-interval '1 hour'");
  await db.query("DELETE FROM runs WHERE ended_at<now()-interval '90 days'");
  // Done, seen, and nothing more to come.
  await db.query("DELETE FROM jobs WHERE next_at IS NULL AND state NOT IN ('asleep','paused') AND unread=0 AND coalesce(last_at,created_at)<now()-interval '30 days'");
  // Without a sign-in and without a session there is no way back to an account.
  await db.query(`DELETE FROM accounts a WHERE created_at<now()-interval '1 day'
    AND NOT EXISTS (SELECT 1 FROM identities WHERE account_id=a.id) AND NOT EXISTS (SELECT 1 FROM sessions WHERE account_id=a.id)`);
  await db.query("DELETE FROM files WHERE message_id IS NULL AND created_at<now()-interval '1 day'");
}

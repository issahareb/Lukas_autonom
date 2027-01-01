-- SPDX-License-Identifier: AGPL-3.0-only
-- Only the isolated candidate writer loads this file. No application startup migration.
CREATE TABLE IF NOT EXISTS cloud.personal_moves (
  account_id uuid PRIMARY KEY REFERENCES cloud.accounts ON DELETE CASCADE,
  source_id uuid NOT NULL UNIQUE,
  plan_mac text NOT NULL,
  after_mac text
);
CREATE TABLE IF NOT EXISTS cloud.personal_move_items (
  account_id uuid NOT NULL REFERENCES cloud.personal_moves ON DELETE CASCADE,
  ordinal bigint NOT NULL,
  kind text NOT NULL,
  original text,
  detail jsonb NOT NULL,
  room int REFERENCES cloud.conversations ON DELETE CASCADE,
  msg int REFERENCES cloud.messages ON DELETE CASCADE,
  file_id int REFERENCES cloud.files ON DELETE CASCADE,
  skill uuid REFERENCES cloud.learned_skills ON UPDATE CASCADE ON DELETE CASCADE,
  fact bigint REFERENCES cloud.facts ON DELETE CASCADE,
  book int REFERENCES cloud.project_books ON DELETE CASCADE,
  PRIMARY KEY(account_id,ordinal)
);
CREATE INDEX IF NOT EXISTS personal_move_lookup ON cloud.personal_move_items(account_id,kind,original);
REVOKE ALL ON cloud.personal_moves, cloud.personal_move_items FROM PUBLIC;
CREATE TEMP TABLE incoming (
  ordinal bigserial PRIMARY KEY, kind text NOT NULL, doc jsonb NOT NULL,
  old_id text GENERATED ALWAYS AS (doc->>'id') STORED,
  room int, msg int, file_id int, skill uuid, fact bigint, book int
) ON COMMIT DROP;
CREATE INDEX ON incoming(kind,old_id);
CREATE TEMP TABLE recipient (owner_id uuid PRIMARY KEY) ON COMMIT DROP;

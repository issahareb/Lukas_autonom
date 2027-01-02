// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

// Keep derived data on the fact. Deletes, account transfers and restores require no second store.
// Older databases can contain duplicates. Preserve their ids; only enforce uniqueness on new writes.
export const memorySchema = `
-- The sequence is global. With many large archives int4 can be exhausted even by small accounts.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='facts'::regclass
             AND attname='id' AND atttypid='integer'::regtype) THEN
    ALTER TABLE facts ALTER COLUMN id TYPE bigint;
    ALTER SEQUENCE facts_id_seq AS bigint;
  END IF;
END $$;
ALTER TABLE facts ADD COLUMN IF NOT EXISTS managed boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS style_keys text[],
  ADD COLUMN IF NOT EXISTS context_space text,
  ADD COLUMN IF NOT EXISTS goal_refs integer[],
  ADD COLUMN IF NOT EXISTS memory_bits bit(384);
CREATE INDEX IF NOT EXISTS facts_recent ON facts(account_id,id DESC);
CREATE INDEX IF NOT EXISTS facts_space ON facts(account_id,context_space,id DESC);
CREATE INDEX IF NOT EXISTS facts_goal_refs ON facts USING gin(goal_refs);
CREATE INDEX IF NOT EXISTS facts_space_pending ON facts(id) WHERE context_space IS NULL;
-- Full documents can exceed a btree key. Use a fixed-size key for concurrent deduplication.
CREATE INDEX IF NOT EXISTS facts_digest_lookup ON facts(account_id,md5(lower(text)));
CREATE UNIQUE INDEX IF NOT EXISTS facts_digest_once ON facts(account_id,md5(lower(text))) WHERE managed;
DROP INDEX IF EXISTS cloud.facts_lookup, cloud.facts_once;
CREATE INDEX IF NOT EXISTS facts_words ON facts USING gin(to_tsvector('simple'::regconfig,text));
CREATE INDEX IF NOT EXISTS facts_preferences ON facts(account_id,id DESC) WHERE cardinality(style_keys)>0;
CREATE INDEX IF NOT EXISTS facts_style_pending ON facts(id) WHERE style_keys IS NULL;
CREATE INDEX IF NOT EXISTS facts_vector_pending ON facts(id) WHERE memory_bits IS NULL;
CREATE INDEX IF NOT EXISTS facts_owner_pending ON facts(account_id,id) WHERE memory_bits IS NULL;
-- The worker never holds a database connection while encoding. No account data is stored here.
CREATE TABLE IF NOT EXISTS memory_encoder_lease (
  singleton boolean PRIMARY KEY CHECK (singleton), token uuid NOT NULL, expires_at timestamptz NOT NULL);

-- Locality-sensitive hashing. Include the owner so unrelated tenants do not share large posting
-- lists. A hash collision only adds a candidate: every read also checks owner and Hamming distance.
CREATE OR REPLACE FUNCTION memory_bands(owner_id uuid, signature bit varying) RETURNS int[]
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT array_agg(hashtext(owner_id::text || ':' || band::text || ':' ||
    substring(signature FROM 1 + 12 * band FOR 12)::text) ORDER BY band)
  FROM generate_series(0,31) AS part(band)
$$;
CREATE INDEX IF NOT EXISTS facts_semantic ON facts USING gin(memory_bands(account_id,memory_bits))
  WHERE memory_bits IS NOT NULL;

CREATE OR REPLACE FUNCTION invalidate_memory() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.text IS DISTINCT FROM NEW.text THEN
    NEW.memory_bits := NULL;
    NEW.style_keys := NULL;
    NEW.context_space := NULL;
    NEW.goal_refs := NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER facts_changed BEFORE UPDATE OF text ON facts
  FOR EACH ROW EXECUTE FUNCTION invalidate_memory();
`;

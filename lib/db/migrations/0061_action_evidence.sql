-- Single owner per Personal database. Old rows keep their exact interlocks.
ALTER TABLE lukas_aktionen
  ADD COLUMN IF NOT EXISTS execution_id uuid,
  ADD COLUMN IF NOT EXISTS attempt_nonce uuid,
  ADD COLUMN IF NOT EXISTS effect_key text,
  ADD COLUMN IF NOT EXISTS target_digest text,
  ADD COLUMN IF NOT EXISTS input_digest text,
  ADD COLUMN IF NOT EXISTS evidence jsonb,
  ADD COLUMN IF NOT EXISTS observation text CHECK(observation IN ('done','absent')),
  ADD COLUMN IF NOT EXISTS callback_id text;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS lukas_execution_identity ON lukas_aktionen(execution_id);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS lukas_execution_pending ON lukas_aktionen(effect_key)
  WHERE status IN ('reserviert','unklar') AND effect_key IS NOT NULL;
--> statement-breakpoint
ALTER TABLE lukas_telefon_anrufe ADD COLUMN IF NOT EXISTS execution_id uuid;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS lukas_phone_execution ON lukas_telefon_anrufe(execution_id);
--> statement-breakpoint
ALTER TABLE lukas_versand ADD COLUMN IF NOT EXISTS envelope_proof jsonb;

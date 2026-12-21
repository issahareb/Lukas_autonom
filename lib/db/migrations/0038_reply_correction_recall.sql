-- Keep past ratings and their original timestamps. Only a note's eligibility
-- for future personal prompts changes when the operator adjusts its scope.
ALTER TABLE "lukas_erfahrungen"
  ADD COLUMN IF NOT EXISTS "recall_mode" text NOT NULL DEFAULT 'recent'
    CHECK ("recall_mode" IN ('recent', 'topic', 'paused')),
  ADD COLUMN IF NOT EXISTS "recall_revision" integer NOT NULL DEFAULT 0
    CHECK ("recall_revision" >= 0);

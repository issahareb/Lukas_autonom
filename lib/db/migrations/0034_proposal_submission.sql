ALTER TABLE "lukas_code_proposals"
  ADD COLUMN IF NOT EXISTS "base_branch" text,
  ADD COLUMN IF NOT EXISTS "submission" jsonb;

-- Link future submissions to the exact ledger reservation. Historical attempts
-- may share a number and text. Never reconstruct a link from those fields.
ALTER TABLE "lukas_sms"
  ADD COLUMN IF NOT EXISTS "action_id" integer REFERENCES "lukas_aktionen"("id") ON DELETE SET NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "lukas_sms_action_idx" ON "lukas_sms" ("action_id");

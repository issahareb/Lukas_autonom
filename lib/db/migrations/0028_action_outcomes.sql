ALTER TABLE "lukas_action_intents" ADD COLUMN IF NOT EXISTS "contract_hash" text;
--> statement-breakpoint
ALTER TABLE "lukas_action_attempts"
  ADD COLUMN IF NOT EXISTS "outcome" text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS "sent_at" timestamp with time zone,
  ADD COLUMN IF NOT EXISTS "proof_ref" text,
  ADD COLUMN IF NOT EXISTS "lookups" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "fence" uuid,
  ADD COLUMN IF NOT EXISTS "lease_until" timestamp with time zone,
  ADD COLUMN IF NOT EXISTS "checked_at" timestamp with time zone;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "lukas_action_retries" (
  "approval_id" integer PRIMARY KEY REFERENCES "lukas_approvals"("id"),
  "intent_id" uuid NOT NULL REFERENCES "lukas_action_intents"("id"),
  "previous_id" uuid NOT NULL REFERENCES "lukas_action_attempts"("id")
);
--> statement-breakpoint
ALTER TABLE "lukas_versand" ADD COLUMN IF NOT EXISTS "action_id" integer;

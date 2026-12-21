ALTER TABLE "lukas_sms"
  ADD COLUMN IF NOT EXISTS "delivery_state" text CHECK ("delivery_state" IN ('pending','delivered','failed','unconfirmed','conflict')),
  ADD COLUMN IF NOT EXISTS "delivery_code" integer CHECK ("delivery_code" IN (200,201,300,301)),
  ADD COLUMN IF NOT EXISTS "delivery_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "delivery_checked_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "delivery_notice_id" integer;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lukas_sms_provider_idx" ON "lukas_sms" ("anbieter_id");

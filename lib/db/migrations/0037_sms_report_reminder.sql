-- Only new, accepted messages can opt into a missing-report notice. Leave
-- all existing rows untouched, including messages with no recorded outcome.
ALTER TABLE "lukas_sms"
  ADD COLUMN IF NOT EXISTS "delivery_reminder_minutes" integer
  CHECK ("delivery_reminder_minutes" BETWEEN 5 AND 10080);

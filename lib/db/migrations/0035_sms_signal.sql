ALTER TABLE "lukas_sms"
  ADD COLUMN IF NOT EXISTS "delivery_signal" text
  CHECK ("delivery_signal" ~ '^[0-9a-f]{64}$');

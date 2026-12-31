-- Which model Lukas used for a question, shown at the message itself.
ALTER TABLE "lukas_messages" ADD COLUMN IF NOT EXISTS "modell" jsonb;

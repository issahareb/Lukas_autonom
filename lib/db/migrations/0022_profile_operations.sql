-- Betriebseinstellungen aus dem Dashboard (Herzschlag, Ruhetakt, Premium-Eskalation). Idempotent wie 0019-0021.
ALTER TABLE "lukas_profil" ADD COLUMN IF NOT EXISTS "betrieb" jsonb;

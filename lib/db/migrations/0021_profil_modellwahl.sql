-- Modellwahl aus dem Dashboard (Anbieter:Modell je Aufgabe). Idempotent wie 0019/0020.
ALTER TABLE "lukas_profil" ADD COLUMN IF NOT EXISTS "modellwahl" jsonb;

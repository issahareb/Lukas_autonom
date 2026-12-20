-- Skills lernen: Herkunft, Quelle, Warnungen, Bilanz. Idempotent (IF NOT EXISTS) wie 0017.
ALTER TABLE "lukas_skills" ADD COLUMN IF NOT EXISTS "herkunft" text DEFAULT 'manuell' NOT NULL;--> statement-breakpoint
ALTER TABLE "lukas_skills" ADD COLUMN IF NOT EXISTS "quelle" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "lukas_skills" ADD COLUMN IF NOT EXISTS "warnungen" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "lukas_skills" ADD COLUMN IF NOT EXISTS "erfolge" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "lukas_skills" ADD COLUMN IF NOT EXISTS "fehlschlaege" integer DEFAULT 0 NOT NULL;
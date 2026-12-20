-- Idempotent (IF NOT EXISTS): eine per push gebaute Datenbank hat Teile davon schon.
CREATE TABLE IF NOT EXISTS "lukas_dauerauftraege" (
	"id" serial PRIMARY KEY NOT NULL,
	"titel" text NOT NULL,
	"auftrag" text NOT NULL,
	"plan" jsonb NOT NULL,
	"zeitzone" text DEFAULT 'Europe/Berlin' NOT NULL,
	"aktiv" boolean DEFAULT true NOT NULL,
	"naechster_lauf" timestamp with time zone NOT NULL,
	"letzter_lauf" timestamp with time zone,
	"letzter_status" text DEFAULT '' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "lukas_lauf_schritte" (
	"id" serial PRIMARY KEY NOT NULL,
	"episode" integer NOT NULL,
	"schritt" integer NOT NULL,
	"werkzeug" text NOT NULL,
	"ok" boolean NOT NULL,
	"kurz" text DEFAULT '' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "lukas_skills" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"beschreibung" text NOT NULL,
	"anleitung" text NOT NULL,
	"status" text DEFAULT 'entwurf' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"nutzungen" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "lukas_goals" ADD COLUMN IF NOT EXISTS "erledigt_wenn" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "lukas_goals" ADD COLUMN IF NOT EXISTS "nachweis" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "lukas_memories" ADD COLUMN IF NOT EXISTS "gueltig_bis" timestamp;--> statement-breakpoint
ALTER TABLE "lukas_memories" ADD COLUMN IF NOT EXISTS "ersetzt_durch" integer;--> statement-breakpoint
ALTER TABLE "lukas_meldungen" ADD COLUMN IF NOT EXISTS "alarmiert_at" timestamp;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lukas_dauerauftraege_faellig_idx" ON "lukas_dauerauftraege" USING btree ("aktiv","naechster_lauf");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lukas_lauf_schritte_episode_idx" ON "lukas_lauf_schritte" USING btree ("episode");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lukas_skills_name_idx" ON "lukas_skills" USING btree ("name");--> statement-breakpoint
-- Volltext mit deutschem Wortstamm fuer die hybride Gedaechtnissuche.
-- KANN NICHT SCHEITERN: fehlt die Berechtigung, laeuft die Suche ohne Index weiter.
DO $$
BEGIN
  CREATE INDEX IF NOT EXISTS lukas_memories_volltext_idx ON lukas_memories USING gin (to_tsvector('german', content));
  CREATE INDEX IF NOT EXISTS lukas_claims_volltext_idx ON lukas_claims USING gin (to_tsvector('german', subject || ' ' || predicate || ' ' || value));
EXCEPTION WHEN others THEN
  RAISE NOTICE 'Volltextindex nicht angelegt (%), Suche laeuft ohne', SQLERRM;
END $$;

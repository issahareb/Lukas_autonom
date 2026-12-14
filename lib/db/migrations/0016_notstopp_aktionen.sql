-- Idempotent: eine per push gebaute Datenbank hat diese Tabellen schon, waehrend die
-- Basislinie vor 0015 endet (deren Index-Block laesst sich nicht als vollzogen erkennen).
CREATE TABLE IF NOT EXISTS "lukas_aktionen" (
	"id" serial PRIMARY KEY NOT NULL,
	"werkzeug" text NOT NULL,
	"fingerabdruck" text NOT NULL,
	"status" text DEFAULT 'reserviert' NOT NULL,
	"ergebnis" text DEFAULT '' NOT NULL,
	"unterhaltung" integer,
	"prozess" text DEFAULT '' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "lukas_notstopp" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"aktiv" boolean DEFAULT false NOT NULL,
	"grund" text DEFAULT '' NOT NULL,
	"geaendert_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lukas_aktionen_fp_idx" ON "lukas_aktionen" USING btree ("werkzeug","fingerabdruck");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lukas_aktionen_status_idx" ON "lukas_aktionen" USING btree ("status");
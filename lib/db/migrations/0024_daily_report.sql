-- Tagesbericht und Faktenpruefung fuer Kundengespraeche. Idempotent wie 0019-0023.
CREATE TABLE IF NOT EXISTS "lukas_faktenpruefung" (
	"id" serial PRIMARY KEY NOT NULL,
	"kanal" text NOT NULL,
	"satz" text NOT NULL,
	"fehlend" text NOT NULL,
	"ersetzt" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "lukas_kanal_antworten" (
	"tag" date NOT NULL,
	"kanal" text NOT NULL,
	"antworten" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "lukas_kanal_antworten_tag_kanal_pk" PRIMARY KEY("tag","kanal")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "lukas_tagesberichte" (
	"tag" date PRIMARY KEY NOT NULL,
	"text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lukas_faktenpruefung_datum_idx" ON "lukas_faktenpruefung" USING btree ("created_at");